import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { get, insert, run, all } from '../db/connection.js';
import {
  hashPassword, verifyPassword, createSession, revokeSession, revokeAllSessions,
  authenticate, audit, isValidGhanaPhone, normalisePhone, extractToken, sha256,
} from '../lib/security.js';
import { fail, ok } from '../lib/http.js';

const registerSchema = z.object({
  role: z.enum(['student', 'manager']).default('student'),
  full_name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9).max(20),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  student_index: z.string().trim().max(40).optional(),
});

export async function authRoutes(app: FastifyInstance) {
  // FR-001 Customer registration (minimum approved details: name, phone, email)
  app.post('/api/auth/register', async (req, reply) => {
    const body = registerSchema.parse(req.body);
    const phone = normalisePhone(body.phone);
    if (!isValidGhanaPhone(phone)) {
      return fail(reply, 422, 'INVALID_PHONE', 'Enter a valid Ghanaian phone number, e.g. 024 123 4567.');
    }
    if (await get('SELECT id FROM users WHERE phone = ?', phone)) {
      return fail(reply, 409, 'PHONE_TAKEN', 'An account with this phone number already exists. Sign in instead.');
    }
    const email = body.email ? body.email.toLowerCase() : null;
    if (email && await get('SELECT id FROM users WHERE email = ?', email)) {
      return fail(reply, 409, 'EMAIL_TAKEN', 'An account with this email already exists.');
    }
    const userId = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, student_index)
       VALUES (?, ?, ?, ?, ?, ?)`,
      body.role, body.full_name, phone, email, hashPassword(body.password), body.student_index || null,
    );
    await run(`INSERT INTO consents (user_id, kind, version) VALUES (?, 'privacy_and_terms', '1.0')`, userId);
    // Identity bridge: when Supabase Auth is configured, provision the same
    // identity there so the mobile app can also sign in through Supabase.
    try {
      const { provisionSupabaseUser } = await import('../lib/supabase-auth.js');
      const authUserId = await provisionSupabaseUser({ email, phone, password: body.password });
      if (authUserId) await run('UPDATE users SET auth_user_id = ? WHERE id = ?', authUserId, userId);
    } catch { /* identity bridge is optional */ }
    await audit({ actorId: userId, actorRole: body.role, action: 'user.register', entityType: 'user', entityId: userId, summary: `${body.role} registered`, ip: req.ip });

    const token = await createSession(userId, req.headers['x-device-id'] as string | undefined, req.ip);
    return ok(reply, {
      token,
      user: { id: userId, role: body.role, full_name: body.full_name, phone, email },
    }, 201);
  });

  // FR-002 Login and logout
  app.post('/api/auth/login', async (req, reply) => {
    const body = z.object({ identifier: z.string().trim().min(3), password: z.string().min(1) }).parse(req.body);
    const ident = body.identifier.includes('@') ? body.identifier.toLowerCase() : normalisePhone(body.identifier);
    const user = await get<any>('SELECT * FROM users WHERE phone = ? OR email = ?', ident, ident);

    if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      return fail(reply, 429, 'ACCOUNT_LOCKED', 'Too many attempts. Please try again later.');
    }
    const okPw = user ? verifyPassword(body.password, user.password_hash) : false;
    await insert('INSERT INTO login_attempts (identifier, user_id, success, ip) VALUES (?, ?, ?, ?)', ident, user?.id ?? null, okPw ? 1 : 0, req.ip);
    if (!user || !okPw) {
      if (user) {
        const fails = (user.failed_login_count || 0) + 1;
        const locked = fails >= 8 ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
        await run('UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?', fails, locked, user.id);
      }
      return fail(reply, 401, 'INVALID_CREDENTIALS', 'Phone/email or password is incorrect.');
    }
    if (user.status === 'suspended') {
      return fail(reply, 403, 'ACCOUNT_SUSPENDED', user.suspension_reason || 'This account has been suspended. Contact PENDA support.');
    }
    await run('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?', user.id);

    const token = await createSession(user.id, req.headers['x-device-id'] as string | undefined, req.ip);
    if (user.is_break_glass === 1) {
      await audit({ actorId: user.id, actorRole: user.role, action: 'security.break_glass_used', entityType: 'user', entityId: user.id, summary: 'Break-glass chief administrator account used', ip: req.ip });
    }
    if (user.role === 'chief_admin' || user.is_chief === 1) {
      await audit({ actorId: user.id, actorRole: user.role, action: 'auth.chief_sign_in', entityType: 'user', entityId: user.id, summary: 'Chief administrator signed in', ip: req.ip });
    }

    return ok(reply, {
      token,
      user: {
        id: user.id, role: user.role, full_name: user.full_name, phone: user.phone, email: user.email,
        status: user.status, is_chief: user.is_chief, two_factor_enabled: user.two_factor_enabled,
        permissions: JSON.parse(user.permissions || '[]'), student_status: user.student_status,
      },
      requires_two_factor: user.two_factor_enabled === 1,
    });
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = extractToken(req);
    if (token) await revokeSession(token);
    return ok(reply, { ok: true });
  });

  app.get('/api/auth/me', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const full = await get<any>('SELECT id, role, full_name, phone, email, status, student_status, student_index, two_factor_enabled, is_chief, permissions FROM users WHERE id = ?', user.id);
    return ok(reply, {
      user: { ...full, permissions: JSON.parse(full.permissions || '[]') },
      unread_notifications: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id))?.n ?? 0,
    });
  });

  // FR-003 Password recovery (secure reset token)
  app.post('/api/auth/password/forgot', async (req, reply) => {
    const { identifier } = z.object({ identifier: z.string().min(3) }).parse(req.body);
    const ident = identifier.includes('@') ? identifier.toLowerCase() : normalisePhone(identifier);
    const user = await get<any>('SELECT id, full_name FROM users WHERE phone = ? OR email = ?', ident, ident);
    if (user) {
      const token = await createSession(user.id, 'reset', req.ip);
      const debug = process.env.PENDA_EXPOSE_RESET_TOKEN === 'true' ? { reset_token: token } : {};
      await audit({ actorId: user.id, actorRole: null, action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id, summary: 'Password reset requested' });
      return ok(reply, { ok: true, message: 'If an account exists for those details, a reset code has been sent.', ...debug });
    }
    return ok(reply, { ok: true, message: 'If an account exists for those details, a reset code has been sent.' });
  });

  app.post('/api/auth/password/reset', async (req, reply) => {
    const body = z.object({ token: z.string().min(10), new_password: z.string().min(8) }).parse(req.body);
    const tokenHash = sha256(body.token);
    const session = await get<any>('SELECT * FROM sessions WHERE token_hash = ? AND revoked_at IS NULL', tokenHash);
    if (!session || new Date(session.expires_at).getTime() < Date.now()) {
      return fail(reply, 400, 'INVALID_TOKEN', 'This reset link is invalid or has expired.');
    }
    await run('UPDATE users SET password_hash = ?, updated_at = datetime(\'now\') WHERE id = ?', hashPassword(body.new_password), session.user_id);
    await revokeAllSessions(session.user_id);
    await audit({ actorId: session.user_id, action: 'auth.password_reset_completed', entityType: 'user', entityId: session.user_id, summary: 'Password reset completed' });
    return ok(reply, { ok: true, message: 'Your password has been changed. Please sign in.' });
  });

  // FR-005A Student verification (document/manual review; never "official UCC")
  app.post('/api/auth/student-verification', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const body = z.object({
      student_index: z.string().trim().min(4).max(40),
      document_ref: z.string().trim().min(2).max(200).optional(),
    }).parse(req.body);
    await run('UPDATE users SET student_index = ? WHERE id = ?', body.student_index, user.id);
    await run('UPDATE users SET student_status = \'pending\' WHERE id = ?', user.id);
    await insert(
      `INSERT INTO verification_requests (user_id, type, status, payload, id_document_ref)
       VALUES (?, 'student_status', 'pending', ?, ?)`,
      user.id, JSON.stringify({ student_index: body.student_index, method: 'document_review' }), body.document_ref ?? null,
    );
    await audit({ actorId: user.id, actorRole: 'student', action: 'student.verification_submitted', entityType: 'user', entityId: user.id, summary: 'Student status verification submitted (document/manual review)' });
    return ok(reply, { ok: true, status: 'pending', label: 'Document / manual review' }, 201);
  });

  app.post('/api/auth/consent', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const { kind, version } = z.object({ kind: z.string().min(2), version: z.string().min(1) }).parse(req.body);
    await run('INSERT INTO consents (user_id, kind, version) VALUES (?, ?, ?)', user.id, kind, version);
    return ok(reply, { ok: true }, 201);
  });
}
