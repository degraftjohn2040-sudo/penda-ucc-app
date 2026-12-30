import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, insert, run, tx } from '../db/connection.js';
import { authenticate, audit, requirePermission, hashPassword, revokeAllSessions, maskValue } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';
import { listSettings, updateSetting, settingsHistory, getNumber } from '../lib/settings.js';
import { availabilityForHostel, expireStaleHolds } from '../lib/inventory.js';
import { STAFF_PERMISSIONS } from '../db/connection.js';

export async function adminRoutes(app: FastifyInstance) {
  // ===================================================================
  // FR-045/046/047 — administrator dashboard + moderation
  // ===================================================================
  app.get('/api/admin/overview', async (req, reply) => {
    await expireStaleHolds();
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    return ok(reply, {
      approved_listings: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM hostels WHERE status = 'live'`))?.n ?? 0,
      pending_checks: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM verification_requests WHERE status = 'pending'`))?.n ?? 0,
      pending_listings: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM hostels WHERE status = 'pending_review'`))?.n ?? 0,
      open_cases: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM disputes WHERE status NOT IN ('resolved','closed')`))?.n ?? 0,
      open_reports: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM reports WHERE status IN ('open','under_review')`))?.n ?? 0,
      account_changes: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM payment_account_change_requests WHERE status = 'pending'`))?.n ?? 0,
      pending_accounts: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM payment_accounts WHERE status = 'pending'`))?.n ?? 0,
      service_fees_collected: (await get<{ s: number }>(`SELECT COALESCE(SUM(amount), 0) AS s FROM service_fee_payments WHERE status = 'paid'`))?.s ?? 0,
      total_students: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'student'`))?.n ?? 0,
      total_managers: (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'manager'`))?.n ?? 0,
      recent_audit: await all<any>(`SELECT a.*, u.full_name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 10`),
    });
  });

  // Verification queue (FR-012/013/014/062/063/064/119/140)
  app.get('/api/admin/verification', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'verification_review')) return;
    const rows = await all<any>(
      `SELECT v.id, v.type, v.status, v.submitted_at, v.reviewed_at, v.reason, v.is_relist,
              u.id AS user_id, u.full_name, u.phone, u.email, u.role
       FROM verification_requests v JOIN users u ON u.id = v.user_id
       ORDER BY CASE v.status WHEN 'pending' THEN 0 ELSE 1 END, v.id DESC LIMIT 200`);
    // FR-064: ID images and ID numbers are never shown in staff lists.
    return ok(reply, {
      requests: rows.map(r => ({ ...r, id_number: undefined, id_document_ref: undefined })),
      note: 'ID images and ID numbers are withheld from lists and stay with authorised verification personnel.',
    });
  });

  app.get('/api/admin/verification/:id', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'verification_review')) return;
    const id = Number((req.params as any).id);
    const row = await get<any>(`SELECT v.*, u.full_name, u.phone, u.email, u.role FROM verification_requests v JOIN users u ON u.id = v.user_id WHERE v.id = ?`, id);
    if (!row) return fail(reply, 404, 'NOT_FOUND', 'Verification request not found.');
    await audit({ actorId: user.id, actorRole: user.role, action: 'verification.viewed', entityType: 'verification', entityId: id, summary: `Viewed verification request ${id}` });
    return ok(reply, { request: row });
  });

  app.post('/api/admin/verification/:id/decision', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'verification_review')) return;
    const id = Number((req.params as any).id);
    const body = z.object({ decision: z.enum(['approved', 'rejected', 'needs_info']), reason: z.string().trim().min(3).max(600), face_match_score: z.coerce.number().min(0).max(1).optional() }).parse(req.body);
    const v = await get<any>('SELECT * FROM verification_requests WHERE id = ?', id);
    if (!v) return fail(reply, 404, 'NOT_FOUND', 'Verification request not found.');
    if (v.status !== 'pending') return fail(reply, 409, 'ALREADY_REVIEWED', 'This request has already been reviewed.');

    await tx(async () => {
      await run(`UPDATE verification_requests SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'), reason = ?, face_match_score = COALESCE(?, face_match_score) WHERE id = ?`,
        body.decision, user.id, body.reason, body.face_match_score ?? null, id);
      if (v.type === 'manager_identity' || v.type === 'authority_to_manage') {
        if (body.decision === 'approved') {
          await run(`UPDATE users SET updated_at = datetime('now') WHERE id = ?`, v.user_id);
          await run(`UPDATE hostels SET verification_status = 'verified', verified_at = COALESCE(verified_at, datetime('now')) WHERE manager_id = ?`, v.user_id);
        } else if (body.decision === 'rejected') {
          await run(`UPDATE hostels SET verification_status = 'rejected' WHERE manager_id = ?`, v.user_id);
        }
      }
      if (v.type === 'student_status') {
        await run(`UPDATE users SET student_status = ?, student_verified = ?, student_verified_method = ? WHERE id = ?`,
          body.decision === 'approved' ? 'verified' : body.decision === 'rejected' ? 'rejected' : 'pending',
          body.decision === 'approved' ? 1 : 0, 'document_review', v.user_id);
      }
      await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, ?, ?, ?)`,
        v.user_id, body.decision === 'approved' ? 'success' : 'info',
        body.decision === 'approved' ? 'Verification approved' : body.decision === 'rejected' ? 'Verification declined' : 'More information needed',
        body.decision === 'approved' ? 'Your verification has been approved.' : body.reason);
    });
    await audit({ actorId: user.id, actorRole: user.role, action: 'verification.decided', entityType: 'verification', entityId: id, summary: `${body.decision}: ${body.reason}`, detail: { decision: body.decision } });
    return ok(reply, { ok: true, status: body.decision });
  });

  // Listing moderation (FR-046)
  app.get('/api/admin/listings', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'listing_moderation')) return;
    const rows = await all<any>(
      `SELECT h.*, u.full_name AS manager_name, u.phone AS manager_phone
       FROM hostels h JOIN users u ON u.id = h.manager_id ORDER BY
         CASE h.status WHEN 'pending_review' THEN 0 ELSE 1 END, h.id DESC`);
    const listings = [];
    for (const h of rows) listings.push({ ...h, availability: await availabilityForHostel(h.id) });
    return ok(reply, { listings });
  });

  app.post('/api/admin/listings/:id/moderate', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'listing_moderation')) return;
    const id = Number((req.params as any).id);
    const body = z.object({ decision: z.enum(['approve', 'reject', 'pause', 'reinstate']), reason: z.string().trim().min(3).max(600) }).parse(req.body);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ?', id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    let next = hostel.status;
    const validityDays = getNumber('listing_validity_days', 90);
    if (body.decision === 'approve') {
      // FR-012/013: require verified manager identity + authority before going live
      const manager = await get<any>('SELECT id, status FROM users WHERE id = ?', hostel.manager_id);
      if (!hostel.has_authority) return fail(reply, 409, 'AUTHORITY_MISSING', 'The manager has not declared authority to manage this property.');
      // A manager with an approved identity/authority verification may have new listings approved;
      // otherwise the listing itself must already be verified.
      const managerVerified = !!await get<any>(
        `SELECT id FROM verification_requests WHERE user_id = ? AND type IN ('manager_identity','authority_to_manage')
         AND status = 'approved' LIMIT 1`, hostel.manager_id);
      if (hostel.verification_status !== 'verified' && !managerVerified) {
        return fail(reply, 409, 'VERIFICATION_REQUIRED', 'A verified identity/authority check is required before a listing goes live.');
      }
      if (!manager) return fail(reply, 404, 'NOT_FOUND', 'Manager not found.');
      await run(`UPDATE hostels SET verification_status = 'verified', verified_at = COALESCE(verified_at, datetime('now')) WHERE id = ?`, id);
      next = 'live';
      await run(`UPDATE hostels SET status = 'live', published_at = COALESCE(published_at, datetime('now')), validity_expires_at = datetime('now', '+${validityDays} days'), last_confirmed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, id);
    } else if (body.decision === 'reject') {
      next = 'rejected';
      await run(`UPDATE hostels SET status = 'rejected', rejection_reason = ?, updated_at = datetime('now') WHERE id = ?`, body.reason, id);
    } else if (body.decision === 'pause') {
      next = 'paused';
      await run(`UPDATE hostels SET status = 'paused', updated_at = datetime('now') WHERE id = ?`, id);
    } else if (body.decision === 'reinstate') {
      next = 'live';
      await run(`UPDATE hostels SET status = 'live', updated_at = datetime('now') WHERE id = ?`, id);
    }
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, ?, ?, ?, ?)`,
      hostel.manager_id, body.decision === 'reject' ? 'warning' : 'info',
      `Listing ${body.decision === 'approve' ? 'approved' : body.decision === 'reject' ? 'rejected' : body.decision === 'pause' ? 'paused' : 'reinstated'}`,
      `${hostel.name}: ${body.reason}`, `/manager/listings/${id}`);
    await audit({ actorId: user.id, actorRole: user.role, action: 'listing.moderated', entityType: 'hostel', entityId: id, summary: `${body.decision}: ${body.reason}` });
    return ok(reply, { ok: true, status: next });
  });

  // Payment account verification + dual control (FR-143/144/145/120)
  app.get('/api/admin/payment-accounts', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'payment_account_review')) return;
    const accounts = (await all<any>(
      `SELECT p.id, p.manager_id, p.provider_type, p.account_name, p.account_number, p.bank_name, p.branch,
              p.status, p.verified_at, p.rejection_reason, p.created_at, u.full_name AS manager_name, u.phone AS manager_phone
       FROM payment_accounts p JOIN users u ON u.id = p.manager_id WHERE p.is_current = 1 ORDER BY
         CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.id DESC`))
      .map(a => ({ ...a, account_number_masked: maskValue(a.account_number) }));
    const changes = await all<any>(
      `SELECT c.*, u.full_name AS manager_name FROM payment_account_change_requests c JOIN users u ON u.id = c.manager_id
       WHERE c.status = 'pending' ORDER BY c.id DESC`);
    return ok(reply, { accounts, change_requests: changes });
  });

  app.post('/api/admin/payment-accounts/:id/review', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'payment_account_review')) return;
    const id = Number((req.params as any).id);
    const body = z.object({ decision: z.enum(['verified', 'rejected']), reason: z.string().trim().min(3).max(600) }).parse(req.body);
    const account = await get<any>('SELECT * FROM payment_accounts WHERE id = ?', id);
    if (!account) return fail(reply, 404, 'NOT_FOUND', 'Payment account not found.');
    // FR-145: a staff member cannot verify or change their own payment account.
    if (account.manager_id === user.id) return fail(reply, 403, 'SELF_REVIEW', 'You cannot verify your own payment account.');
    await run(`UPDATE payment_accounts SET status = ?, verified_by = ?, verified_at = CASE WHEN ? = 'verified' THEN datetime('now') ELSE verified_at END,
           rejection_reason = CASE WHEN ? = 'rejected' THEN ? ELSE NULL END, updated_at = datetime('now') WHERE id = ?`,
      body.decision, user.id, body.decision, body.decision, body.reason, id);
    await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, ?, ?, ?)`,
      account.manager_id, body.decision === 'verified' ? 'success' : 'warning',
      body.decision === 'verified' ? 'Payment account verified' : 'Payment account not approved',
      body.decision === 'verified' ? 'Your payment account is now verified and will be shown to students only inside PENDA.' : body.reason);
    await audit({ actorId: user.id, actorRole: user.role, action: 'payment_account.reviewed', entityType: 'payment_account', entityId: id, summary: `${body.decision}: ${body.reason}` });
    return ok(reply, { ok: true, status: body.decision });
  });

  // FR-120 dual-control approval of account changes
  app.post('/api/admin/payment-account-changes/:id/approve', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'payment_account_review')) return;
    const id = Number((req.params as any).id);
    const change = await get<any>('SELECT * FROM payment_account_change_requests WHERE id = ?', id);
    if (!change) return fail(reply, 404, 'NOT_FOUND', 'Change request not found.');
    if (change.status !== 'pending') return fail(reply, 409, 'ALREADY_DECIDED', 'This change request has already been decided.');
    if (change.manager_id === user.id) return fail(reply, 403, 'SELF_APPROVAL', 'You cannot approve your own payment account change.');
    if (change.first_approver_id === user.id) return fail(reply, 409, 'DUPLICATE_APPROVER', 'A different administrator must give the second approval.');

    let approvedEnough = false;
    await tx(async () => {
      if (!change.first_approver_id) {
        await run(`UPDATE payment_account_change_requests SET first_approver_id = ?, first_approved_at = datetime('now'), approvals_count = 1 WHERE id = ?`, user.id, id);
      } else {
        await run(`UPDATE payment_account_change_requests SET approvals_count = approvals_count + 1 WHERE id = ?`, id);
        approvedEnough = true;
      }
      if (approvedEnough) {
        const proposed = JSON.parse(change.proposed_payload);
        await run(`UPDATE payment_accounts SET status = 'superseded', is_current = 0 WHERE id = ?`, change.payment_account_id);
        const newId = await insert(
          `INSERT INTO payment_accounts (manager_id, provider_type, account_name, account_number, bank_name, branch, status, verified_by, verified_at)
           VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, datetime('now'))`,
          change.manager_id, proposed.provider_type, proposed.account_name, proposed.account_number,
          proposed.bank_name || '', proposed.branch || '', user.id);
        await run(`UPDATE payment_account_change_requests SET status = 'approved', decided_by = ?, decided_at = datetime('now') WHERE id = ?`, user.id, id);
        await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'success', ?, ?)`,
          change.manager_id, 'Payment account updated', 'Your new payment account passed dual approval and is now active. Unverified accounts are never shown to students.');
        await audit({ actorId: user.id, actorRole: user.role, action: 'payment_account.change_approved', entityType: 'payment_account', entityId: newId, summary: 'Dual-control approval completed' });
      }
    });
    await audit({ actorId: user.id, actorRole: user.role, action: 'payment_account.change_approval_recorded', entityType: 'payment_account_change', entityId: id, summary: approvedEnough ? 'Second approval given' : 'First approval given' });
    return ok(reply, { ok: true, approvals_count: approvedEnough ? change.required_approvals : 1, required_approvals: change.required_approvals, activated: approvedEnough });
  });

  app.post('/api/admin/payment-account-changes/:id/reject', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin', 'verification_officer']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'payment_account_review')) return;
    const id = Number((req.params as any).id);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(600) }).parse(req.body);
    const change = await get<any>('SELECT * FROM payment_account_change_requests WHERE id = ?', id);
    if (!change) return fail(reply, 404, 'NOT_FOUND', 'Change request not found.');
    await run(`UPDATE payment_account_change_requests SET status = 'rejected', decided_by = ?, decided_at = datetime('now'), decision_note = ? WHERE id = ?`, user.id, reason, id);
    await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'warning', ?, ?)`, change.manager_id, 'Payment account change rejected', reason);
    await audit({ actorId: user.id, actorRole: user.role, action: 'payment_account.change_rejected', entityType: 'payment_account_change', entityId: id, summary: reason });
    return ok(reply, { ok: true, status: 'rejected' });
  });

  // Users list (FR-047)
  app.get('/api/admin/users', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'user_management')) return;
    const q = req.query as any;
    let rows = await all<any>(
      `SELECT id, role, full_name, phone, email, status, student_status, two_factor_enabled, created_at, last_sign_in_at
       FROM users ORDER BY id DESC LIMIT 500`);
    if (q.role) rows = rows.filter(r => r.role === q.role);
    if (q.search) {
      const s = String(q.search).toLowerCase();
      rows = rows.filter(r => (r.full_name || '').toLowerCase().includes(s) || (r.phone || '').includes(s) || (r.email || '').toLowerCase().includes(s));
    }
    return ok(reply, { users: rows });
  });

  app.post('/api/admin/users/:id/status', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'user_management')) return;
    const id = Number((req.params as any).id);
    const { status, reason } = z.object({ status: z.enum(['active', 'sleeping', 'suspended']), reason: z.string().trim().min(3).max(600) }).parse(req.body);
    const target = await get<any>('SELECT * FROM users WHERE id = ?', id);
    if (!target) return fail(reply, 404, 'NOT_FOUND', 'User not found.');
    if (target.role === 'chief_admin' || target.is_chief === 1) {
      // FR-179: only the chief administrator manages staff accounts.
      if (!(user.role === 'chief_admin' || user.is_chief === 1)) return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator can change a chief administrator account.');
    }
    if (target.role !== 'student' && target.role !== 'manager' && !(user.role === 'chief_admin' || user.is_chief === 1)) {
      return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator can change staff accounts.');
    }
    await run(`UPDATE users SET status = ?, suspension_reason = CASE WHEN ? = 'suspended' THEN ? ELSE NULL END, updated_at = datetime('now') WHERE id = ?`, status, status, reason, id);
    if (status === 'suspended') {
      await revokeAllSessions(id);
      await run(`UPDATE hostels SET status = 'paused' WHERE manager_id = ? AND status = 'live'`, id);
    }
    await audit({ actorId: user.id, actorRole: user.role, action: 'user.status_changed', entityType: 'user', entityId: id, summary: `${target.full_name} set to ${status}: ${reason}` });
    return ok(reply, { ok: true, status });
  });

  // Reports (FR-043/183 impersonation)
  app.get('/api/admin/reports', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'reports')) return;
    return ok(reply, {
      reports: await all<any>(`SELECT r.*, u.full_name AS reporter_name, h.name AS hostel_name FROM reports r LEFT JOIN users u ON u.id = r.reporter_id LEFT JOIN hostels h ON h.id = r.hostel_id ORDER BY r.id DESC LIMIT 200`),
      disputes: await all<any>(`SELECT d.*, u.full_name AS opened_by_name, b.reference AS booking_reference FROM disputes d LEFT JOIN users u ON u.id = d.opened_by LEFT JOIN bookings b ON b.id = d.booking_id ORDER BY d.id DESC LIMIT 200`),
      impersonation: await all<any>(`SELECT * FROM impersonation_reports ORDER BY id DESC LIMIT 200`),
    });
  });

  app.post('/api/admin/impersonation', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'impersonation')) return;
    const body = z.object({ kind: z.enum(['cloned_listing', 'fake_page', 'fake_app', 'fake_support', 'manager_impersonation']), reference: z.string().trim().min(3).max(300), description: z.string().max(1000).default('') }).parse(req.body);
    const id = await insert(`INSERT INTO impersonation_reports (kind, reference, description, reported_by) VALUES (?, ?, ?, ?)`, body.kind, body.reference, body.description, user.id);
    await audit({ actorId: user.id, actorRole: user.role, action: 'impersonation.recorded', entityType: 'impersonation', entityId: id, summary: `${body.kind}: ${body.reference}` });
    return ok(reply, { ok: true, id, status: 'reported' }, 201);
  });

  app.post('/api/admin/impersonation/:id/takedown', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'impersonation')) return;
    const id = Number((req.params as any).id);
    const { status, note } = z.object({ status: z.enum(['takedown_requested', 'removed', 'rejected']), note: z.string().max(600).default('') }).parse(req.body);
    await run(`UPDATE impersonation_reports SET status = ?, outcome_note = ?, updated_at = datetime('now') WHERE id = ?`, status, note, id);
    await audit({ actorId: user.id, actorRole: user.role, action: 'impersonation.updated', entityType: 'impersonation', entityId: id, summary: `Status ${status}: ${note}` });
    return ok(reply, { ok: true, status });
  });

  // Audit log (FR-048)
  app.get('/api/admin/audit', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    const q = req.query as any;
    let rows = await all<any>(
      `SELECT a.*, u.full_name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 300`);
    if (q.action) rows = rows.filter(r => r.action.startsWith(String(q.action)));
    if (q.entity_type) rows = rows.filter(r => r.entity_type === q.entity_type);
    return ok(reply, { entries: rows });
  });

  // ===================================================================
  // FR-164 Settings (administrator-configurable; change history)
  // ===================================================================
  app.get('/api/admin/settings', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    return ok(reply, { settings: await listSettings(), history: await settingsHistory(), staff_permissions: STAFF_PERMISSIONS });
  });

  app.put('/api/admin/settings', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'settings')) return;
    const body = z.object({ updates: z.array(z.object({ key: z.string().min(1), value: z.string() })).min(1), reason: z.string().max(400).optional() }).parse(req.body);
    for (const u of body.updates) await updateSetting(u.key, u.value, user.id, body.reason);
    await audit({ actorId: user.id, actorRole: user.role, action: 'settings.updated', entityType: 'settings', summary: `Updated ${body.updates.length} setting(s)`, detail: { updates: body.updates } });
    return ok(reply, { ok: true, settings: await listSettings(), history: await settingsHistory() });
  });

  // ===================================================================
  // FR-178/179 Chief administrator: staff & managers list, add/remove,
  // feature access, chief role transfer, break-glass
  // ===================================================================
  app.get('/api/chief/staff', async (req, reply) => {
    const user = await authenticate(req, reply, ['chief_admin']);
    if (!user) return;
    if (!(user.role === 'chief_admin' || user.is_chief === 1)) return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator may view this list.');
    const staff = await all<any>(
      `SELECT u.id, u.role, u.full_name, u.phone, u.email, u.status, u.two_factor_enabled, u.last_sign_in_at, u.created_at,
              u.is_chief, u.is_break_glass, u.permissions, a.full_name AS added_by_name
       FROM users u LEFT JOIN users a ON a.id = u.added_by
       WHERE u.role IN ('admin','verification_officer','chief_admin') ORDER BY u.id ASC`);
    const managers = await all<any>(
      `SELECT u.id, u.full_name, u.phone, u.email, u.status, u.two_factor_enabled, u.created_at, u.last_sign_in_at,
              u.student_status,
              (SELECT COUNT(*) FROM hostels h WHERE h.manager_id = u.id) AS hostel_count,
              (SELECT p.status FROM payment_accounts p WHERE p.manager_id = u.id AND p.is_current = 1 LIMIT 1) AS payment_account_status,
              (SELECT p.account_number FROM payment_accounts p WHERE p.manager_id = u.id AND p.is_current = 1 LIMIT 1) AS payment_account_number,
              (SELECT MAX(v.reviewed_at) FROM verification_requests v WHERE v.user_id = u.id AND v.status = 'approved') AS last_verified_at
       FROM users u WHERE u.role = 'manager' ORDER BY u.id DESC LIMIT 500`);
    return ok(reply, {
      staff: staff.map(s => ({ ...s, permissions: JSON.parse(s.permissions || '[]'), is_chief: s.is_chief === 1, is_break_glass: s.is_break_glass === 1 })),
      managers: managers.map(m => ({ ...m, payment_account_masked: m.payment_account_number ? maskValue(m.payment_account_number) : null, payment_account_number: undefined })),
      permission_catalogue: STAFF_PERMISSIONS,
      security_alerts: await all<any>(`SELECT * FROM audit_log WHERE action LIKE 'security.%' ORDER BY id DESC LIMIT 20`),
    });
  });

  app.post('/api/chief/staff', async (req, reply) => {
    const user = await authenticate(req, reply, ['chief_admin']);
    if (!user) return;
    if (!(user.role === 'chief_admin' || user.is_chief === 1)) return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator may add staff.');
    const body = z.object({
      full_name: z.string().trim().min(2).max(120),
      phone: z.string().trim().min(9).max(20),
      email: z.string().trim().email().optional().or(z.literal('')),
      role: z.enum(['admin', 'verification_officer']),
      permissions: z.array(z.string()).default([]),
      reason: z.string().max(400).optional(),
      temporary_password: z.string().min(8),
    }).parse(req.body);
    const phone = body.phone.replace(/[\s-]/g, '').replace(/^\+233/, '0');
    if (await get('SELECT id FROM users WHERE phone = ?', phone)) return fail(reply, 409, 'PHONE_TAKEN', 'A user with this phone number already exists.');
    const validKeys = new Set(STAFF_PERMISSIONS.map(p => p[0]));
    const perms = body.permissions.filter(p => validKeys.has(p));
    const id = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, added_by, permissions, status, two_factor_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0)`,
      body.role, body.full_name, phone, body.email ? body.email.toLowerCase() : null,
      hashPassword(body.temporary_password), user.id, JSON.stringify(perms));
    // FR-179: the person must set up two-factor sign-in before first use.
    await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'warning', ?, ?)`,
      id, 'Two-factor sign-in required', 'The chief administrator added your staff account. Set up two-factor sign-in before your first use.');
    await audit({ actorId: user.id, actorRole: user.role, action: 'staff.added', entityType: 'user', entityId: id, summary: `Added ${body.role} ${body.full_name}`, detail: { permissions: perms, reason: body.reason } });
    return ok(reply, { ok: true, id, permissions: perms }, 201);
  });

  app.post('/api/chief/staff/:id/access', async (req, reply) => {
    const user = await authenticate(req, reply, ['chief_admin']);
    if (!user) return;
    if (!(user.role === 'chief_admin' || user.is_chief === 1)) return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator may change access.');
    const id = Number((req.params as any).id);
    const body = z.object({ permissions: z.array(z.string()), reason: z.string().trim().min(3).max(400) }).parse(req.body);
    const target = await get<any>(`SELECT * FROM users WHERE id = ? AND role IN ('admin','verification_officer','chief_admin')`, id);
    if (!target) return fail(reply, 404, 'NOT_FOUND', 'Staff account not found.');
    const validKeys = new Set(STAFF_PERMISSIONS.map(p => p[0]));
    const perms = body.permissions.filter(p => validKeys.has(p));
    await run(`UPDATE users SET permissions = ?, updated_at = datetime('now') WHERE id = ?`, JSON.stringify(perms), id);
    await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'info', ?, ?)`, id, 'Your feature access changed', `Your access was updated by the chief administrator. Reason: ${body.reason}`);
    await audit({ actorId: user.id, actorRole: user.role, action: 'staff.access_changed', entityType: 'user', entityId: id, summary: `Access changed: ${body.reason}`, detail: { permissions: perms } });
    return ok(reply, { ok: true, permissions: perms });
  });

  app.post('/api/chief/staff/:id/remove', async (req, reply) => {
    const user = await authenticate(req, reply, ['chief_admin']);
    if (!user) return;
    if (!(user.role === 'chief_admin' || user.is_chief === 1)) return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator may remove staff.');
    const id = Number((req.params as any).id);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(400) }).parse(req.body);
    if (id === user.id) return fail(reply, 409, 'SELF_REMOVE', 'You cannot remove your own chief administrator account.');
    const target = await get<any>(`SELECT * FROM users WHERE id = ? AND role IN ('admin','verification_officer','chief_admin')`, id);
    if (!target) return fail(reply, 404, 'NOT_FOUND', 'Staff account not found.');
    // FR-179: there must always be at least one chief administrator.
    const chiefCount = (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'chief_admin' AND status = 'active' AND id != ?`, id))?.n ?? 0;
    if ((target.role === 'chief_admin' || target.is_chief === 1) && chiefCount < 1) {
      return fail(reply, 409, 'LAST_CHIEF', 'At least one chief administrator must always exist.');
    }
    await run(`UPDATE users SET status = 'suspended', suspension_reason = ?, permissions = '[]', updated_at = datetime('now') WHERE id = ?`, `Removed by chief administrator: ${reason}`, id);
    await revokeAllSessions(id);
    await audit({ actorId: user.id, actorRole: user.role, action: 'staff.removed', entityType: 'user', entityId: id, summary: `Removed ${target.full_name}: ${reason}. Sessions ended; audit history kept.` });
    return ok(reply, { ok: true, status: 'suspended', sessions_revoked: true });
  });

  app.post('/api/chief/staff/:id/transfer-chief', async (req, reply) => {
    const user = await authenticate(req, reply, ['chief_admin']);
    if (!user) return;
    if (!(user.role === 'chief_admin' || user.is_chief === 1)) return fail(reply, 403, 'CHIEF_ONLY', 'Only the chief administrator may transfer the chief role.');
    const id = Number((req.params as any).id);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(400) }).parse(req.body);
    const target = await get<any>(`SELECT * FROM users WHERE id = ? AND role IN ('admin','verification_officer','chief_admin')`, id);
    if (!target) return fail(reply, 404, 'NOT_FOUND', 'Target staff account not found.');
    await tx(async () => {
      await run(`UPDATE users SET role = 'chief_admin', is_chief = 1, permissions = '[]', updated_at = datetime('now') WHERE id = ?`, id);
      await run(`UPDATE users SET role = 'admin', is_chief = 0, updated_at = datetime('now') WHERE id = ?`, user.id);
    });
    await audit({ actorId: user.id, actorRole: user.role, action: 'chief.role_transferred', entityType: 'user', entityId: id, summary: `Chief role transferred: ${reason}` });
    return ok(reply, { ok: true, new_chief_id: id });
  });

  // ===================================================================
  // FR-041/042/044 support cases (disputes) + messaging
  // ===================================================================
  app.get('/api/admin/cases', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'case_handling')) return;
    return ok(reply, {
      cases: await all<any>(
        `SELECT d.*, b.reference AS booking_reference, u.full_name AS opened_by_name
         FROM disputes d LEFT JOIN bookings b ON b.id = d.booking_id LEFT JOIN users u ON u.id = d.opened_by
         ORDER BY CASE d.status WHEN 'open' THEN 0 ELSE 1 END, d.id DESC LIMIT 200`),
    });
  });

  app.post('/api/admin/cases/:id/update', async (req, reply) => {
    const user = await authenticate(req, reply, ['admin', 'chief_admin']);
    if (!user) return;
    if (!await requirePermission(user, reply, 'case_handling')) return;
    const id = Number((req.params as any).id);
    const body = z.object({ status: z.enum(['open', 'awaiting_student', 'awaiting_manager', 'escalated', 'resolved', 'closed']).optional(), resolution: z.string().max(2000).optional(), message: z.string().max(2000).optional() }).parse(req.body);
    const dispute = await get<any>('SELECT * FROM disputes WHERE id = ?', id);
    if (!dispute) return fail(reply, 404, 'NOT_FOUND', 'Case not found.');
    await tx(async () => {
      if (body.status) await run(`UPDATE disputes SET status = ?, updated_at = datetime('now'), resolved_at = CASE WHEN ? IN ('resolved','closed') THEN datetime('now') ELSE resolved_at END WHERE id = ?`, body.status, body.status, id);
      if (body.resolution) await run(`UPDATE disputes SET resolution = ?, updated_at = datetime('now') WHERE id = ?`, body.resolution, id);
      if (body.message) await insert(`INSERT INTO dispute_messages (dispute_id, sender_id, body) VALUES (?, ?, ?)`, id, user.id, body.message);
    });
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'info', ?, ?, ?)`,
      dispute.opened_by, `Case ${dispute.reference} updated`, body.resolution || body.message || `Status: ${body.status}`, `/student/disputes/${id}`);
    await audit({ actorId: user.id, actorRole: user.role, action: 'case.updated', entityType: 'dispute', entityId: id, summary: body.status ? `Case status ${body.status}` : 'Case updated' });
    return ok(reply, { ok: true });
  });
}
