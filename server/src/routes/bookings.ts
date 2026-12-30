import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, insert, run, tx } from '../db/connection.js';
import { authenticate, audit } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';
import { getNumber, getSetting } from '../lib/settings.js';
import {
  ALLOWED_TRANSITIONS, holdBedForBooking, refreshBedStatus, newReference, newCheckInCode, expireStaleHolds,
} from '../lib/inventory.js';
import type { BookingStatus } from '../lib/inventory.js';
import { findActiveEntitlement } from './listings.js';

const createBookingSchema = z.object({
  hostel_id: z.coerce.number().int().positive(),
  bed_id: z.coerce.number().int().positive(),
  booking_type: z.enum(['booking', 'reservation']),
  occupant: z.object({
    is_self: z.boolean().default(true),
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(30).optional().default(''),
    email: z.string().trim().email().optional().or(z.literal('')).default(''),
    index: z.string().trim().max(40).optional().default(''),
    relation: z.string().trim().max(60).optional().default(''),
    is_minor: z.boolean().default(false),
  }),
  terms_accepted: z.literal(true),
  arrival_date: z.string().optional(),
  arrival_time: z.string().optional(),
  arrival_notes: z.string().max(400).optional(),
});

async function bookingDetail(id: number) {
  return get<any>(
    `SELECT b.*, h.name AS hostel_name, h.community, h.slug AS hostel_slug, h.manager_id,
            r.label AS room_label, rt.name AS room_type_name, rt.price_basis, rt.price_amount AS list_price,
            rt.deposit_amount AS list_deposit,
            bd.code AS bed_code, bd.label AS bed_label, bd.bed_type
     FROM bookings b
     JOIN hostels h ON h.id = b.hostel_id
     JOIN rooms r ON r.id = b.room_id
     JOIN room_types rt ON rt.id = b.room_type_id
     JOIN beds bd ON bd.id = b.bed_id
     WHERE b.id = ?`, id);
}

/** Ensure the current user may act on a booking (owner, manager of hostel, or admin). */
function canViewBooking(userRole: string, userId: number, booking: any): boolean {
  if (booking.booker_user_id === userId) return true;
  if (userRole === 'manager' && booking.manager_id === userId) return true;
  if (userRole === 'admin' || userRole === 'chief_admin' || userRole === 'verification_officer') return true;
  return false;
}

export async function bookingRoutes(app: FastifyInstance) {
  // FR-090/134/177 — create a booking or reservation for a specific bed.
  app.post('/api/bookings', async (req, reply) => {
    await expireStaleHolds();
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const body = createBookingSchema.parse(req.body);

    const hostel = await get<any>(`SELECT * FROM hostels WHERE id = ? AND status = 'live'`, body.hostel_id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'This listing is not available.');
    if (hostel.manager_id === user.id) return fail(reply, 403, 'SELF_BOOKING', 'You cannot book your own listing.');

    // FR-177: the Book button requires a paid, current unlock.
    if (!await findActiveEntitlement(user.id, body.hostel_id)) {
      return fail(reply, 402, 'UNLOCK_REQUIRED', 'Pay the PENDA service fee to unlock this listing before you can reserve or book a bed.');
    }

    const bed = await get<any>('SELECT * FROM beds WHERE id = ? AND hostel_id = ?', body.bed_id, body.hostel_id);
    if (!bed) return fail(reply, 404, 'BED_NOT_FOUND', 'That bed does not belong to this listing.');
    if (bed.status !== 'available') return fail(reply, 409, 'BED_UNAVAILABLE', 'That bed has just been taken. Please choose another bed.');

    // D-26 hold limits
    const holdLimit = getNumber('hold_limit_active', 3);
    const activeHolds = (await get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM bookings b JOIN hostels h ON h.id = b.hostel_id
       WHERE b.booker_user_id = ? AND b.status IN ('Pending Booking','Pending Reservation','Receipt Submitted')`,
      user.id))?.n ?? 0;
    if (activeHolds >= holdLimit) {
      return fail(reply, 429, 'HOLD_LIMIT_REACHED', `You already have ${holdLimit} active holds. Complete or cancel one before choosing another bed.`);
    }

    const room = await get<any>('SELECT * FROM rooms WHERE id = ?', bed.room_id);
    const roomType = await get<any>('SELECT * FROM room_types WHERE id = ?', room.room_type_id);
    const windowHours = getNumber('default_payment_window_hours', 48);
    const termsVersion = getSetting('terms_version', '1.0');

    let result: any;
    try {
      result = await tx(async () => {
        const hold = await holdBedForBooking(bed.id, windowHours);
        const reference = newReference(body.booking_type === 'reservation' ? 'RES' : 'BKG');
        const status: BookingStatus = body.booking_type === 'reservation' ? 'Pending Reservation' : 'Pending Booking';
        const id = await insert(
          `INSERT INTO bookings (
             reference, hostel_id, room_id, room_type_id, bed_id, booking_type, status,
             booker_user_id, occupant_is_self, occupant_name, occupant_phone, occupant_email,
             occupant_index, occupant_relation, occupant_is_minor, consent_confirmed,
             price_amount, deposit_amount, payment_deadline, hold_expires_at,
             terms_accepted_at, terms_version, arrival_date, arrival_time, arrival_notes
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?)`,
          reference, body.hostel_id, room.id, roomType.id, bed.id, body.booking_type, status,
          user.id, body.occupant.is_self ? 1 : 0, body.occupant.name, body.occupant.phone || '',
          body.occupant.email || '', body.occupant.index || '', body.occupant.relation || '',
          body.occupant.is_minor ? 1 : 0, body.occupant.is_self ? 1 : 0,
          Number(roomType.price_amount), Number(roomType.deposit_amount),
          hold.deadline, hold.holdExpiresAt, termsVersion,
          body.arrival_date || null, body.arrival_time || null, body.arrival_notes || null,
        );
        await insert(`INSERT INTO booking_events (booking_id, to_status, action, actor_id, actor_role, note) VALUES (?, ?, 'created', ?, 'student', ?)`,
          id, status, user.id, `${body.booking_type === 'reservation' ? 'Reservation' : 'Booking'} created; bed held until ${hold.holdExpiresAt}`);
        return { id, reference, status, hold };
      });
    } catch (err: any) {
      if (err?.code === 'BED_UNAVAILABLE') return fail(reply, 409, 'BED_UNAVAILABLE', 'That bed has just been taken. Please choose another bed.');
      throw err;
    }

    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'info', ?, ?, ?)`,
      hostel.manager_id, body.booking_type === 'reservation' ? 'New reservation request' : 'New booking request',
      `A student has held bed ${bed.code} (${room.label}). Review it in your Bookings register before the payment window closes.`,
      `/manager/bookings/${result.id}`);
    await audit({ actorId: user.id, actorRole: 'student', action: 'booking.created', entityType: 'booking', entityId: result.id,
      summary: `${body.booking_type} ${result.reference} for bed ${bed.code}` });

    return ok(reply, {
      ...(await bookingDetail(result.id)),
      payment_instructions: {
        amount: Number(roomType.price_amount), deposit: Number(roomType.deposit_amount),
        basis: roomType.price_basis, payment_deadline: result.hold.deadline,
        note: 'Pay the accommodation amount directly to the verified manager account shown in the listing. PENDA does not collect, hold or verify accommodation money.',
      },
    }, 201);
  });

  // FR-156/157 — list my bookings and reservations
  app.get('/api/bookings/mine', async (req, reply) => {
    await expireStaleHolds();
    const user = await authenticate(req, reply);
    if (!user) return;
    const rows = await all<any>(
      `SELECT b.id, b.reference, b.booking_type, b.status, b.created_at, b.payment_deadline, b.hold_expires_at,
              b.price_amount, b.deposit_amount, b.amount_paid_declared, b.balance_declared, b.receipt_status,
              b.occupant_name, b.occupant_is_self, b.is_renewal, b.check_in_code, b.checked_in_at,
              h.name AS hostel_name, h.slug AS hostel_slug, h.community,
              r.label AS room_label, rt.name AS room_type_name, bd.code AS bed_code, bd.label AS bed_label, bd.bed_type,
              (SELECT photo.filename FROM media photo WHERE photo.hostel_id = h.id AND photo.kind='photo' AND photo.is_primary=1 LIMIT 1) AS cover_photo
       FROM bookings b
       JOIN hostels h ON h.id = b.hostel_id
       JOIN rooms r ON r.id = b.room_id
       JOIN room_types rt ON rt.id = b.room_type_id
       JOIN beds bd ON bd.id = b.bed_id
       WHERE b.booker_user_id = ? AND b.status != 'Expired'
       ORDER BY b.created_at DESC`, user.id);
    return ok(reply, { bookings: rows });
  });

  app.get('/api/bookings/:id', async (req, reply) => {
    await expireStaleHolds();
    const user = await authenticate(req, reply);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || !canViewBooking(user.role, user.id, booking)) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    const events = await all<any>(
      `SELECT e.*, u.full_name AS actor_name FROM booking_events e LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.booking_id = ? ORDER BY e.id ASC`, booking.id);
    const showCode = ['Booking Confirmed', 'Reservation Confirmed', 'Checked In'].includes(booking.status);
    return ok(reply, {
      ...booking,
      check_in_code: showCode ? booking.check_in_code : null,
      events,
      allowed_transitions: ALLOWED_TRANSITIONS[booking.status as BookingStatus] || [],
    });
  });

  // FR-056/068 — student submits proof of payment / marks receipt submitted.
  app.post('/api/bookings/:id/receipt', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || booking.booker_user_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    const body = z.object({ amount_paid: z.coerce.number().nonnegative().optional(), note: z.string().max(400).optional(), receipt_ref: z.string().max(200).optional() }).parse(req.body);
    if (!['Pending Booking', 'Pending Reservation'].includes(booking.status)) {
      return fail(reply, 409, 'INVALID_STATE', `A receipt cannot be submitted while the booking is ${booking.status}.`);
    }
    await tx(async () => {
      await run(`UPDATE bookings SET status = 'Receipt Submitted', receipt_status = 'submitted', amount_paid_declared = ?, manager_notes = CASE WHEN ? != '' THEN ? ELSE manager_notes END, updated_at = datetime('now') WHERE id = ?`,
        body.amount_paid ?? 0, body.note || '', body.note || '', booking.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, actor_id, actor_role, note) VALUES (?, ?, 'Receipt Submitted', 'receipt_submitted', ?, 'student', ?)`,
        booking.id, booking.status, user.id, body.receipt_ref ? `Receipt ref: ${body.receipt_ref}` : 'Student marked payment made');
    });
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'info', ?, ?, ?)`,
      booking.manager_id, 'Receipt submitted', `A student submitted a receipt for booking ${booking.reference}. Please check your own account and confirm.`, `/manager/bookings/${booking.id}`);
    await audit({ actorId: user.id, actorRole: 'student', action: 'booking.receipt_submitted', entityType: 'booking', entityId: booking.id, summary: `Receipt submitted for ${booking.reference}` });
    return ok(reply, { ok: true, status: 'Receipt Submitted' });
  });

  // Manager: confirm / decline / update a booking (manager-declared amounts)
  app.post('/api/bookings/:id/confirm', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || booking.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    const body = z.object({ amount_paid: z.coerce.number().nonnegative().optional(), balance: z.coerce.number().nonnegative().optional(), balance_deadline: z.string().optional(), note: z.string().max(400).optional() }).parse(req.body);
    if (!['Pending Booking', 'Pending Reservation', 'Receipt Submitted'].includes(booking.status)) {
      return fail(reply, 409, 'INVALID_STATE', `This booking cannot be confirmed while it is ${booking.status}.`);
    }
    const nextStatus: BookingStatus = booking.booking_type === 'reservation' ? 'Reservation Confirmed' : 'Booking Confirmed';
    await tx(async () => {
      await run(`UPDATE bookings SET status = ?, amount_paid_declared = COALESCE(?, amount_paid_declared),
             balance_declared = COALESCE(?, balance_declared), balance_deadline = COALESCE(?, balance_deadline),
             receipt_status = 'reviewed', manager_notes = CASE WHEN ? != '' THEN ? ELSE manager_notes END,
             confirmed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
        nextStatus, body.amount_paid ?? null, body.balance ?? null, body.balance_deadline ?? null,
        body.note || '', body.note || '', booking.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, actor_id, actor_role, note) VALUES (?, ?, ?, 'manager_confirmed', ?, 'manager', ?)`,
        booking.id, booking.status, nextStatus, user.id, body.note || 'Manager confirmed the booking');
      await refreshBedStatus(booking.bed_id);
    });
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'success', ?, ?, ?)`,
      booking.booker_user_id, `${booking.booking_type === 'reservation' ? 'Reservation' : 'Booking'} confirmed`,
      `The manager confirmed ${booking.reference}. This is a manager declaration — PENDA has not verified any accommodation payment.`, `/student/bookings/${booking.id}`);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'booking.confirmed', entityType: 'booking', entityId: booking.id, summary: `Manager confirmed ${booking.reference}` });
    return ok(reply, { ok: true, status: nextStatus });
  });

  app.post('/api/bookings/:id/cancel', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || !canViewBooking(user.role, user.id, booking)) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    const body = z.object({ reason: z.string().max(400).optional() }).parse(req.body ?? {});
    if (['Completed', 'Cancelled', 'Expired'].includes(booking.status)) {
      return fail(reply, 409, 'INVALID_STATE', `This booking is already ${booking.status}.`);
    }
    await tx(async () => {
      await run(`UPDATE bookings SET status = 'Cancelled', cancelled_at = datetime('now'), cancelled_by = ?, cancellation_reason = ?, updated_at = datetime('now') WHERE id = ?`,
        user.id, body.reason || null, booking.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, actor_id, actor_role, note) VALUES (?, ?, 'Cancelled', 'cancelled', ?, ?, ?)`,
        booking.id, booking.status, user.id, user.role, body.reason || 'Cancelled');
      await refreshBedStatus(booking.bed_id);
    });
    const notifyUser = booking.manager_id === user.id ? booking.booker_user_id : booking.manager_id;
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'warning', ?, ?, ?)`,
      notifyUser, 'Booking cancelled', `${booking.reference} was cancelled. The bed is available again.`, null);
    await audit({ actorId: user.id, actorRole: user.role, action: 'booking.cancelled', entityType: 'booking', entityId: booking.id, summary: `Cancelled ${booking.reference}` });
    return ok(reply, { ok: true, status: 'Cancelled' });
  });

  // FR-075/172 check-in (manager)
  app.post('/api/bookings/:id/check-in', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || booking.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    if (!['Booking Confirmed', 'Reservation Confirmed'].includes(booking.status)) {
      return fail(reply, 409, 'INVALID_STATE', 'Only a confirmed booking can be checked in.');
    }
    const code = booking.check_in_code || newCheckInCode();
    await tx(async () => {
      await run(`UPDATE bookings SET status = 'Checked In', check_in_code = ?, checked_in_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, code, booking.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, actor_id, actor_role) VALUES (?, ?, 'Checked In', 'checked_in', ?, 'manager')`,
        booking.id, booking.status, user.id);
      await refreshBedStatus(booking.bed_id);
    });
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'success', ?, ?, ?)`,
      booking.booker_user_id, 'Checked in', `You are checked in. Your live check-in code is ${code}. You may now reserve this bed for next academic year from My bookings.`, `/student/bookings/${booking.id}`);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'booking.checked_in', entityType: 'booking', entityId: booking.id, summary: `Checked in ${booking.reference}` });
    return ok(reply, { ok: true, status: 'Checked In', check_in_code: code });
  });

  app.post('/api/bookings/:id/complete', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || booking.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    if (booking.status !== 'Checked In') return fail(reply, 409, 'INVALID_STATE', 'Only a checked-in booking can be completed.');
    await tx(async () => {
      await run(`UPDATE bookings SET status = 'Completed', completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, booking.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, actor_id, actor_role) VALUES (?, 'Checked In', 'Completed', 'completed', ?, 'manager')`, booking.id, user.id);
      await refreshBedStatus(booking.bed_id);
    });
    await audit({ actorId: user.id, actorRole: 'manager', action: 'booking.completed', entityType: 'booking', entityId: booking.id, summary: `Completed ${booking.reference}` });
    return ok(reply, { ok: true, status: 'Completed' });
  });

  // FR-176 Renewal: checked-in student reserves the same bed for next year.
  app.post('/api/bookings/:id/renew', async (req, reply) => {
    const user = await authenticate(req, reply, ['student']);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || booking.booker_user_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    if (booking.status !== 'Checked In') return fail(reply, 409, 'RENEWAL_NOT_ELIGIBLE', 'Only a checked-in stay can be renewed for next academic year.');
    const windowDays = getNumber('renewal_window_days', 30);
    const already = await get<any>(`SELECT id FROM bookings WHERE renewal_of = ? AND status NOT IN ('Cancelled','Expired')`, booking.id);
    if (already) return fail(reply, 409, 'ALREADY_RENEWED', 'You have already reserved this bed for next academic year.');
    const bed = await get<any>('SELECT * FROM beds WHERE id = ?', booking.bed_id);
    if (!bed || bed.status !== 'available') return fail(reply, 409, 'BED_UNAVAILABLE', 'This bed is no longer available for renewal.');

    const windowHours = getNumber('default_payment_window_hours', 48);
    const termsVersion = getSetting('terms_version', '1.0');
    const hold = await holdBedForBooking(bed.id, windowHours);
    const reference = newReference('REN');
    const id = await tx(async () => {
      const newId = await insert(
        `INSERT INTO bookings (reference, hostel_id, room_id, room_type_id, bed_id, booking_type, status,
           booker_user_id, occupant_is_self, occupant_name, occupant_phone, occupant_email, occupant_index,
           consent_confirmed, price_amount, deposit_amount, payment_deadline, hold_expires_at,
           terms_accepted_at, terms_version, renewal_of, is_renewal)
         VALUES (?, ?, ?, ?, ?, 'reservation', 'Pending Reservation', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, datetime('now'), ?, ?, 1)`,
        reference, booking.hostel_id, booking.room_id, booking.room_type_id, booking.bed_id,
        user.id, booking.occupant_is_self, booking.occupant_name, booking.occupant_phone, booking.occupant_email,
        booking.occupant_index, Number(booking.list_price), Number(booking.list_deposit),
        hold.deadline, hold.holdExpiresAt, termsVersion, booking.id);
      await insert(`INSERT INTO booking_events (booking_id, to_status, action, actor_id, actor_role, note) VALUES (?, 'Pending Reservation', 'renewal_created', ?, 'student', ?)`,
        newId, user.id, `Renewal of ${booking.reference}; renewal window ${windowDays} days`);
      return newId;
    });
    await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'info', ?, ?, ?)`,
      booking.manager_id, 'Renewal reservation', `A checked-in student reserved bed ${booking.bed_code} for next academic year.`, `/manager/bookings/${id}`);
    await audit({ actorId: user.id, actorRole: 'student', action: 'booking.renewed', entityType: 'booking', entityId: id, summary: `Renewal for ${booking.reference}` });
    return ok(reply, { ...(await bookingDetail(id)), ok: true }, 201);
  });

  // FR-040/041/044 disputes on a booking (in-app confirmed bookings only, FR-185)
  app.post('/api/bookings/:id/dispute', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const booking = await bookingDetail(Number((req.params as any).id));
    if (!booking || !canViewBooking(user.role, user.id, booking)) return fail(reply, 404, 'NOT_FOUND', 'Booking not found.');
    if (!['Booking Confirmed', 'Reservation Confirmed', 'Checked In', 'Receipt Submitted', 'Pending Booking', 'Pending Reservation', 'Completed'].includes(booking.status)) {
      return fail(reply, 409, 'DISPUTE_NOT_ELIGIBLE', 'Only bookings confirmed in PENDA can enter the dispute process (FR-185).');
    }
    const body = z.object({ category: z.string().max(60).default('other'), description: z.string().min(10).max(2000) }).parse(req.body);
    const ref = newReference('DSP');
    const disputeId = await tx(async () => {
      const id = await insert(`INSERT INTO disputes (reference, booking_id, opened_by, category, description) VALUES (?, ?, ?, ?, ?)`,
        ref, booking.id, user.id, body.category, body.description);
      await run(`UPDATE bookings SET status = 'Disputed', updated_at = datetime('now') WHERE id = ?`, booking.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, actor_id, actor_role, note) VALUES (?, ?, 'Disputed', 'dispute_opened', ?, ?, ?)`,
        booking.id, booking.status, user.id, user.role, `Dispute ${ref} opened`);
      await refreshBedStatus(booking.bed_id);
      return id;
    });
    await audit({ actorId: user.id, actorRole: user.role, action: 'dispute.opened', entityType: 'dispute', entityId: disputeId, summary: `Dispute ${ref} on ${booking.reference}` });
    return ok(reply, { ok: true, dispute_reference: ref, status: 'open' }, 201);
  });
}
