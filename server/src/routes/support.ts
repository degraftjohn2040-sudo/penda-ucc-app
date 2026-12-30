import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, insert, run } from '../db/connection.js';
import { authenticate, audit } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';

/** Filter contact details in pre-unlock messages (FR-113 masked messaging). */
function maskContactDetails(text: string): string {
  return text
    .replace(/(\+?233|0)\d{9}/g, '[phone hidden until you unlock]')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[email hidden until you unlock]')
    .replace(/\b(?:MTN|Vodafone|Telecel|AirtelTigo)[\s-]*MoMo[^\s]*/gi, '[mobile money details hidden]');
}

export async function supportRoutes(app: FastifyInstance) {
  // -------------------------------------------------------------------
  // Messaging (FR-073/074/075): in-app messages between student and manager.
  // Before unlock, contact details are masked (FR-113).
  // -------------------------------------------------------------------
  app.get('/api/messages', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const rows = await all<any>(
      `SELECT m.*, u.full_name AS sender_name, h.name AS hostel_name
       FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN hostels h ON h.id = m.hostel_id
       WHERE m.recipient_id = ? OR m.sender_id = ? ORDER BY m.id DESC LIMIT 100`, user.id, user.id);
    return ok(reply, { messages: rows });
  });

  app.post('/api/messages', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const body = z.object({ hostel_id: z.coerce.number().int().positive(), body: z.string().trim().min(1).max(2000), booking_id: z.coerce.number().int().positive().optional() }).parse(req.body);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ?', body.hostel_id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    let recipientId = hostel.manager_id;
    if (hostel.manager_id === user.id) {
      const bk = body.booking_id ? await get<any>('SELECT booker_user_id FROM bookings WHERE id = ?', body.booking_id) : null;
      recipientId = bk?.booker_user_id ?? 0;
    }
    if (!recipientId) return fail(reply, 422, 'RECIPIENT_REQUIRED', 'Choose a booking to reply to.');
    // Mask contact details for students who have not unlocked the listing.
    const unlocked = user.role === 'manager' || !!await get<any>(
      `SELECT id FROM unlock_entitlements WHERE user_id = ? AND hostel_id = ? AND revoked_at IS NULL AND expires_at > ?`,
      user.id, hostel.id, new Date().toISOString());
    let text = body.body;
    let masked = 0;
    if (!unlocked) { const cleaned = maskContactDetails(text); masked = cleaned !== text ? 1 : 0; text = cleaned; }
    const id = await insert(
      `INSERT INTO messages (hostel_id, booking_id, sender_id, recipient_id, body, masked) VALUES (?, ?, ?, ?, ?, ?)`,
      hostel.id, body.booking_id ?? null, user.id, recipientId, text, masked);
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'info', ?, ?, ?)`,
      recipientId, 'New message', text.slice(0, 120), `/messages`);
    return ok(reply, { ok: true, id, masked: masked === 1 }, 201);
  });

  // -------------------------------------------------------------------
  // Notifications
  // -------------------------------------------------------------------
  app.get('/api/notifications', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    return ok(reply, {
      notifications: await all<any>('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100', user.id),
      unread: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id))?.n ?? 0,
    });
  });

  app.post('/api/notifications/:id/read', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    await run(`UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ?`, Number((req.params as any).id), user.id);
    return ok(reply, { ok: true });
  });

  app.post('/api/notifications/read-all', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    await run(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`, user.id);
    return ok(reply, { ok: true });
  });

  // -------------------------------------------------------------------
  // Saved listings (FR-022) and comparison (FR-023) is client-side over search data
  // -------------------------------------------------------------------
  app.get('/api/saved', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    return ok(reply, {
      saved: await all<any>(
        `SELECT h.id, h.name, h.slug, h.community, h.accommodation_type,
                (SELECT MIN(rt.price_amount) FROM room_types rt WHERE rt.hostel_id = h.id) AS price_from,
                (SELECT filename FROM media m WHERE m.hostel_id = h.id AND m.kind = 'photo' AND m.is_primary = 1 LIMIT 1) AS cover_photo
         FROM saved_listings s JOIN hostels h ON h.id = s.hostel_id WHERE s.user_id = ? ORDER BY s.created_at DESC`, user.id),
    });
  });

  app.post('/api/saved/:hostelId', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const hostelId = Number((req.params as any).hostelId);
    const existing = await get<any>('SELECT 1 AS x FROM saved_listings WHERE user_id = ? AND hostel_id = ?', user.id, hostelId);
    if (existing) {
      await run('DELETE FROM saved_listings WHERE user_id = ? AND hostel_id = ?', user.id, hostelId);
      return ok(reply, { saved: false });
    }
    await run('INSERT INTO saved_listings (user_id, hostel_id) VALUES (?, ?)', user.id, hostelId);
    return ok(reply, { saved: true }, 201);
  });

  // -------------------------------------------------------------------
  // FR-037/038/040 reports & disputes (student)
  // -------------------------------------------------------------------
  app.post('/api/reports', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const body = z.object({
      hostel_id: z.coerce.number().int().positive().optional(),
      category: z.enum(['fake_listing', 'wrong_photos', 'impersonation', 'payment_account', 'safety', 'other']),
      description: z.string().trim().min(10).max(2000),
    }).parse(req.body);
    const id = await insert(`INSERT INTO reports (reporter_id, hostel_id, category, description) VALUES (?, ?, ?, ?)`,
      user.id, body.hostel_id ?? null, body.category, body.description);
    await audit({ actorId: user.id, actorRole: user.role, action: 'report.created', entityType: 'report', entityId: id, summary: `${body.category}` });
    return ok(reply, { ok: true, id, status: 'open' }, 201);
  });

  app.get('/api/disputes/mine', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    return ok(reply, {
      disputes: await all<any>(
        `SELECT d.*, b.reference AS booking_reference FROM disputes d LEFT JOIN bookings b ON b.id = d.booking_id WHERE d.opened_by = ? ORDER BY d.id DESC`, user.id),
    });
  });

  app.post('/api/disputes/:id/message', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const id = Number((req.params as any).id);
    const dispute = await get<any>('SELECT * FROM disputes WHERE id = ?', id);
    if (!dispute) return fail(reply, 404, 'NOT_FOUND', 'Case not found.');
    if (dispute.opened_by !== user.id && !['admin', 'chief_admin'].includes(user.role)) {
      return fail(reply, 403, 'FORBIDDEN', 'You cannot reply to this case.');
    }
    const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    await insert('INSERT INTO dispute_messages (dispute_id, sender_id, body) VALUES (?, ?, ?)', id, user.id, body);
    return ok(reply, { ok: true }, 201);
  });

  // -------------------------------------------------------------------
  // FR-038 reviews (published after moderation; linked to a stay)
  // -------------------------------------------------------------------
  app.post('/api/listings/:id/reviews', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const hostelId = Number((req.params as any).id);
    const body = z.object({ rating: z.coerce.number().int().min(1).max(5), title: z.string().max(120).default(''), body: z.string().trim().min(5).max(2000), booking_id: z.coerce.number().int().positive().optional() }).parse(req.body);
    const stay = body.booking_id
      ? await get<any>(`SELECT * FROM bookings WHERE id = ? AND booker_user_id = ? AND hostel_id = ?`, body.booking_id, user.id, hostelId)
      : await get<any>(`SELECT * FROM bookings WHERE booker_user_id = ? AND hostel_id = ? AND status IN ('Checked In','Completed') ORDER BY id DESC LIMIT 1`, user.id, hostelId);
    if (!stay) return fail(reply, 409, 'STAY_REQUIRED', 'Only students with a confirmed stay can leave a review.');
    const id = await insert(`INSERT INTO reviews (hostel_id, booking_id, student_id, rating, title, body) VALUES (?, ?, ?, ?, ?, ?)`,
      hostelId, stay.id, user.id, body.rating, body.title, body.body);
    await audit({ actorId: user.id, actorRole: 'student', action: 'review.submitted', entityType: 'review', entityId: id, summary: `Review for listing ${hostelId}` });
    return ok(reply, { ok: true, id, status: 'pending' }, 201);
  });

  app.get('/api/student/reviews', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    return ok(reply, {
      reviews: await all<any>(`SELECT r.*, h.name AS hostel_name FROM reviews r JOIN hostels h ON h.id = r.hostel_id WHERE r.student_id = ? ORDER BY r.id DESC`, user.id),
      eligible_bookings: await all<any>(
        `SELECT b.id, b.reference, h.name AS hostel_name FROM bookings b JOIN hostels h ON h.id = b.hostel_id
         WHERE b.booker_user_id = ? AND b.status IN ('Checked In','Completed') ORDER BY b.id DESC`, user.id),
    });
  });

  // Manager reply to review (FR-038)
  app.post('/api/manager/reviews/:id/reply', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const review = await get<any>('SELECT r.*, h.manager_id FROM reviews r JOIN hostels h ON h.id = r.hostel_id WHERE r.id = ?', id);
    if (!review || review.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Review not found.');
    const { reply: text } = z.object({ reply: z.string().trim().min(1).max(1000) }).parse(req.body);
    await run(`UPDATE reviews SET manager_reply = ?, manager_reply_at = datetime('now') WHERE id = ?`, text, id);
    return ok(reply, { ok: true });
  });

  // -------------------------------------------------------------------
  // FR-129 waitlist / notify-me + FR-111 caretaker lite mode
  // -------------------------------------------------------------------
  app.post('/api/waitlist', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const body = z.object({ hostel_id: z.coerce.number().int().positive(), room_type_id: z.coerce.number().int().positive().optional() }).parse(req.body);
    const id = await insert(`INSERT INTO waitlist (hostel_id, room_type_id, user_id) VALUES (?, ?, ?)`, body.hostel_id, body.room_type_id ?? null, user.id);
    return ok(reply, { ok: true, id, status: 'waiting' }, 201);
  });

  // FR-033 caretaker lite: phone-number based reminder (SMS stub)
  app.post('/api/caretaker/notify', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const { hostel_id, message } = z.object({ hostel_id: z.coerce.number().int().positive(), message: z.string().trim().min(1).max(300) }).parse(req.body);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', hostel_id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    if (!hostel.caretaker_phone) return fail(reply, 409, 'NO_CARETAKER', 'Add a caretaker phone number first.');
    // SMS provider abstraction: in the sandbox we log the reminder and return it.
    await insert(`INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'info', 'Caretaker reminder sent', ?)`, user.id, `To ${hostel.caretaker_phone}: ${message}`);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'caretaker.notified', entityType: 'hostel', entityId: hostel_id, summary: `Caretaker reminder queued to ${hostel.caretaker_phone}` });
    return ok(reply, { ok: true, channel: 'sms', to: hostel.caretaker_phone, note: 'SMS delivery is stubbed in this environment.' });
  });
}
