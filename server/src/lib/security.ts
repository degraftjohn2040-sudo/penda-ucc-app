import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { get, run, insert } from '../db/connection.js';

// ---------------------------------------------------------------------------
// Password hashing (scrypt, per-user salt)
// ---------------------------------------------------------------------------
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, hash] = stored.split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return false;
    const candidate = scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  } catch { return false; }
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
const SESSION_DAYS = 14;

export async function createSession(userId: number, deviceId?: string, ip?: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await insert('INSERT INTO sessions (token_hash, user_id, device_id, ip, expires_at) VALUES (?, ?, ?, ?, ?)',
    sha256(token), userId, deviceId ?? null, ip ?? null, expires);
  await run('UPDATE users SET last_sign_in_at = datetime(\'now\') WHERE id = ?', userId);
  return token;
}

export interface AuthUser {
  id: number; role: string; full_name: string; phone: string; email: string | null;
  status: string; is_chief: number; is_break_glass: number;
  permissions: string[]; two_factor_enabled: number; student_status: string;
}

export async function getSessionUser(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  let row = await get<any>(
    `SELECT u.*, s.expires_at, s.revoked_at FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`, sha256(token));
  if (!row) {
    // Not a PENDA session token — try it as a Supabase Auth access token.
    const supabase = await import('./supabase-auth.js');
    const su = await supabase.verifySupabaseToken(token);
    if (!su) return null;
    row = await supabase.resolvePendaUserFromSupabase(su);
    if (!row) return null;
    row.expires_at = new Date(Date.now() + 60_000).toISOString();
    row.revoked_at = null;
  }
  if (!row) return null;
  if (row.revoked_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  if (row.status === 'suspended') return null;
  let perms: string[] = [];
  try { perms = JSON.parse(row.permissions || '[]'); } catch {}
  return {
    id: row.id, role: row.role, full_name: row.full_name, phone: row.phone,
    email: row.email, status: row.status, is_chief: row.is_chief,
    is_break_glass: row.is_break_glass, permissions: perms,
    two_factor_enabled: row.two_factor_enabled, student_status: row.student_status,
  };
}

export async function revokeSession(token: string) {
  await run('UPDATE sessions SET revoked_at = datetime(\'now\') WHERE token_hash = ?', sha256(token));
}
export async function revokeAllSessions(userId: number) {
  await run('UPDATE sessions SET revoked_at = datetime(\'now\') WHERE user_id = ? AND revoked_at IS NULL', userId);
}

export function extractToken(req: FastifyRequest): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  const cookie = (req as any).cookies?.penda_session;
  return cookie || undefined;
}

// ---------------------------------------------------------------------------
// Fastify guards (async — sessions are read from the database)
// ---------------------------------------------------------------------------
export type Role = 'student' | 'manager' | 'admin' | 'verification_officer' | 'chief_admin';

export async function authenticate(req: FastifyRequest, reply: FastifyReply, roles?: Role[]): Promise<AuthUser | null> {
  const token = extractToken(req);
  const user = await getSessionUser(token);
  if (!user) {
    reply.code(401).send({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
    return null;
  }
  if (roles && roles.length && !roles.includes(user.role as Role)) {
    reply.code(403).send({ error: 'You do not have permission to perform this action', code: 'FORBIDDEN' });
    return null;
  }
  return user;
}

/** Whether a staff member holds a feature permission (FR-179). */
export function hasPermission(user: AuthUser, permission: string): boolean {
  if (user.role === 'chief_admin' || user.is_chief === 1) return true;
  return user.permissions.includes(permission);
}

export function requirePermission(user: AuthUser, reply: FastifyReply, permission: string): boolean {
  if (!hasPermission(user, permission)) {
    reply.code(403).send({
      error: `Your account does not have the "${permission.replace(/_/g, ' ')}" feature access.`,
      code: 'FEATURE_NOT_GRANTED',
    });
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Audit log (FR-048)
// ---------------------------------------------------------------------------
export async function audit(input: {
  actorId?: number | null; actorRole?: string | null; action: string;
  entityType?: string; entityId?: string | number; summary?: string;
  detail?: Record<string, unknown>; ip?: string;
}): Promise<void> {
  await insert(
    `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, summary, detail, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    input.actorId ?? null, input.actorRole ?? null, input.action,
    input.entityType ?? null, input.entityId != null ? String(input.entityId) : null,
    input.summary ?? '', JSON.stringify(input.detail ?? {}), input.ip ?? null,
  );
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------
export function isValidGhanaPhone(phone: string): boolean {
  const cleaned = phone.replace(/[\s-]/g, '');
  return /^(?:\+233|0)[235]\d{8}$/.test(cleaned);
}

export function normalisePhone(phone: string): string {
  return phone.replace(/[\s-]/g, '').replace(/^\+233/, '0');
}

/** Mask sensitive account/ID values; only last 4 visible. */
export function maskValue(value: string, visible = 4): string {
  if (!value) return '';
  if (value.length <= visible) return '•'.repeat(value.length);
  return '•'.repeat(Math.max(4, value.length - visible)) + value.slice(-visible);
}

/** Strip ID numbers, document references and contact leakage from public payloads. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/id_number|ghana_card|passport|id_document_ref/i.test(k)) { out[k] = '[redacted]'; continue; }
      out[k] = redact(v);
    }
    return out;
  }
  return value;
}

export function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try { return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
