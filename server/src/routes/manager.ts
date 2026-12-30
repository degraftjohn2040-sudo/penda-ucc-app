import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, insert, run, tx } from '../db/connection.js';
import { authenticate, audit } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';
import { getNumber } from '../lib/settings.js';
import { availabilityForHostel, refreshBedStatus, expireStaleHolds } from '../lib/inventory.js';

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.random().toString(36).slice(2, 6);
}

export async function managerRoutes(app: FastifyInstance) {
  // FR-065/105/170 — manager dashboard overview
  app.get('/api/manager/overview', async (req, reply) => {
    await expireStaleHolds();
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const hostels = await all<any>('SELECT * FROM hostels WHERE manager_id = ?', user.id);
    const listingsByStatus: Record<string, number> = {};
    let bedsFree = 0, reserved = 0, taken = 0, held = 0;
    const listings = [];
    for (const h of hostels) {
      listingsByStatus[h.status] = (listingsByStatus[h.status] || 0) + 1;
      const a = await availabilityForHostel(h.id);
      bedsFree += a.availableBeds; reserved += a.reservedBeds; held += a.heldBeds; taken += a.occupiedBeds;
      listings.push({ id: h.id, name: h.name, status: h.status, slug: h.slug, ...a });
    }
    const bookings = await all<any>(
      `SELECT b.*, h.name AS hostel_name, r.label AS room_label, bd.code AS bed_code
       FROM bookings b JOIN hostels h ON h.id = b.hostel_id
       JOIN rooms r ON r.id = b.room_id JOIN beds bd ON bd.id = b.bed_id
       WHERE h.manager_id = ? ORDER BY b.created_at DESC`, user.id);
    const pending = bookings.filter(b => ['Pending Booking', 'Pending Reservation', 'Receipt Submitted'].includes(b.status));
    const deadlinesSoon = bookings.filter(b => b.payment_deadline &&
      new Date(b.payment_deadline).getTime() > Date.now() &&
      new Date(b.payment_deadline).getTime() < Date.now() + 24 * 3600_000);
    const totalBalance = bookings.reduce((s, b) => s + Number(b.balance_declared || 0), 0);
    return ok(reply, {
      listings_by_status: listingsByStatus,
      beds_free: bedsFree, reserved, taken, held,
      new_requests: pending.length,
      awaiting_confirmation: pending.length,
      deadlines_soon: deadlinesSoon.length,
      total_balance_recorded: totalBalance,
      balance_disclaimer: 'Manager-declared amounts, not verified by PENDA.',
      listings,
    });
  });

  // FR-066/169 — manager listings
  app.get('/api/manager/listings', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const rows = await all<any>('SELECT * FROM hostels WHERE manager_id = ? ORDER BY id DESC', user.id);
    const listings = [];
    for (const h of rows) listings.push({ ...h, availability: await availabilityForHostel(h.id) });
    return ok(reply, { listings });
  });

  app.post('/api/manager/listings', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const body = z.object({
      name: z.string().trim().min(3).max(120),
      description: z.string().trim().max(3000).default(''),
      accommodation_type: z.enum(['standard_hostel', 'homestel']).default('standard_hostel'),
      community: z.string().trim().min(2).max(80),
      address: z.string().trim().max(300).default(''),
      digital_address: z.string().trim().max(80).default(''),
      latitude: z.coerce.number().min(-90).max(90).optional(),
      longitude: z.coerce.number().min(-180).max(180).optional(),
      rules: z.string().max(2000).default(''),
      caretaker_name: z.string().max(120).optional(),
      caretaker_phone: z.string().max(30).optional(),
      has_authority: z.boolean().default(false),
      authority_note: z.string().max(400).optional(),
    }).parse(req.body);
    const id = await insert(
      `INSERT INTO hostels (manager_id, name, slug, description, accommodation_type, community, address, digital_address,
         latitude, longitude, rules, caretaker_name, caretaker_phone, has_authority, authority_note, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
      user.id, body.name, slugify(body.name), body.description, body.accommodation_type, body.community,
      body.address, body.digital_address, body.latitude ?? null, body.longitude ?? null, body.rules,
      body.caretaker_name ?? null, body.caretaker_phone ?? null, body.has_authority ? 1 : 0, body.authority_note ?? null,
    );
    await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.created', entityType: 'hostel', entityId: id, summary: `Created listing ${body.name}` });
    return ok(reply, await get<any>('SELECT * FROM hostels WHERE id = ?', id), 201);
  });

  app.put('/api/manager/listings/:id', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    const body = z.object({
      name: z.string().trim().min(3).max(120).optional(),
      description: z.string().trim().max(3000).optional(),
      accommodation_type: z.enum(['standard_hostel', 'homestel']).optional(),
      community: z.string().trim().min(2).max(80).optional(),
      address: z.string().trim().max(300).optional(),
      digital_address: z.string().trim().max(80).optional(),
      latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
      longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
      rules: z.string().max(2000).optional(),
      caretaker_name: z.string().max(120).optional().nullable(),
      caretaker_phone: z.string().max(30).optional().nullable(),
      safety_checklist: z.any().optional(),
      facility_ids: z.array(z.coerce.number().int()).optional(),
    }).parse(req.body);
    const fields: string[] = []; const params: any[] = [];
    for (const key of ['name', 'description', 'accommodation_type', 'community', 'address', 'digital_address', 'latitude', 'longitude', 'rules', 'caretaker_name', 'caretaker_phone'] as const) {
      if (key in body && body[key] !== undefined) { fields.push(`${key} = ?`); params.push(body[key]); }
    }
    if (body.safety_checklist !== undefined) { fields.push('safety_checklist = ?'); params.push(JSON.stringify(body.safety_checklist)); }
    if (fields.length) {
      fields.push("updated_at = datetime('now')");
      await run(`UPDATE hostels SET ${fields.join(', ')} WHERE id = ?`, ...params, id);
    }
    if (body.facility_ids) {
      await run('DELETE FROM hostel_facilities WHERE hostel_id = ?', id);
      for (const fid of body.facility_ids) await run('INSERT INTO hostel_facilities (hostel_id, facility_id) VALUES (?, ?) ON CONFLICT DO NOTHING', id, fid);
    }
    await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.updated', entityType: 'hostel', entityId: id, summary: `Updated listing ${hostel.name}` });
    return ok(reply, await get<any>('SELECT * FROM hostels WHERE id = ?', id));
  });

  // FR-139 pause / reactivate / relist
  app.post('/api/manager/listings/:id/status', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    const { action, reason } = z.object({ action: z.enum(['pause', 'reactivate', 'relist', 'submit_for_review']), reason: z.string().max(400).optional() }).parse(req.body);

    if (action === 'submit_for_review') {
      if (!['draft', 'rejected'].includes(hostel.status)) return fail(reply, 409, 'INVALID_STATE', `Listing is already ${hostel.status}.`);
      if (!hostel.has_authority) return fail(reply, 409, 'AUTHORITY_REQUIRED', 'Declare authority to manage this property before submitting.');
      await run(`UPDATE hostels SET status = 'pending_review', updated_at = datetime('now') WHERE id = ?`, id);
      await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.submitted_for_review', entityType: 'hostel', entityId: id, summary: `${hostel.name} submitted for review` });
      return ok(reply, { ok: true, status: 'pending_review' });
    }
    if (action === 'pause') {
      await run(`UPDATE hostels SET status = 'paused', updated_at = datetime('now') WHERE id = ?`, id);
      await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.paused', entityType: 'hostel', entityId: id, summary: `${hostel.name} paused` });
      return ok(reply, { ok: true, status: 'paused' });
    }
    if (action === 'reactivate') {
      if (hostel.status !== 'paused') return fail(reply, 409, 'INVALID_STATE', 'Only a paused listing can be reactivated.');
      await run(`UPDATE hostels SET status = 'live', updated_at = datetime('now') WHERE id = ?`, id);
      await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.reactivated', entityType: 'hostel', entityId: id, summary: `${hostel.name} reactivated` });
      return ok(reply, { ok: true, status: 'live' });
    }
    if (action === 'relist') {
      await insert(`INSERT INTO verification_requests (user_id, type, status, payload, is_relist) VALUES (?, 'liveness', 'pending', ?, 1)`,
        user.id, JSON.stringify({ hostel_id: id, reason: 'Relist requires fresh face check' }));
      await run(`UPDATE hostels SET status = 'pending_review', last_confirmed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, id);
      await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.relisted', entityType: 'hostel', entityId: id, summary: `${hostel.name} relist requested (fresh face check pending)` });
      return ok(reply, { ok: true, status: 'pending_review', fresh_face_check_required: true });
    }
    return fail(reply, 400, 'BAD_REQUEST', 'Unknown action');
  });

  // FR-049/050/051/135-138 — rooms, room types, beds
  app.get('/api/manager/listings/:id/inventory', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    const rooms = await all<any>('SELECT * FROM rooms WHERE hostel_id = ? ORDER BY label', id);
    const roomsWithBeds = [];
    for (const r of rooms) {
      roomsWithBeds.push({ ...r, beds: await all<any>('SELECT * FROM beds WHERE room_id = ? ORDER BY code', r.id) });
    }
    return ok(reply, {
      hostel,
      facilities: await all<any>('SELECT f.* FROM facilities f ORDER BY f.category, f.name'),
      hosted_facilities: (await all<any>('SELECT facility_id FROM hostel_facilities WHERE hostel_id = ?', id)).map(r => r.facility_id),
      room_types: await all<any>('SELECT * FROM room_types WHERE hostel_id = ? ORDER BY id', id),
      rooms: roomsWithBeds,
    });
  });

  app.post('/api/manager/listings/:id/room-types', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    const body = z.object({
      name: z.string().trim().min(2).max(80),
      capacity_per_room: z.coerce.number().int().min(1).max(12).default(1),
      price_amount: z.coerce.number().nonnegative(),
      price_basis: z.enum(['month', 'semester', 'term', 'academic_year']).default('academic_year'),
      deposit_amount: z.coerce.number().nonnegative().default(0),
      utilities_note: z.string().max(400).default(''),
    }).parse(req.body);
    const rtId = await insert(
      `INSERT INTO room_types (hostel_id, name, capacity_per_room, price_amount, price_basis, deposit_amount, utilities_note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, body.name, body.capacity_per_room, body.price_amount, body.price_basis, body.deposit_amount, body.utilities_note);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'room_type.created', entityType: 'room_type', entityId: rtId, summary: `Added room type ${body.name}` });
    return ok(reply, await get<any>('SELECT * FROM room_types WHERE id = ?', rtId), 201);
  });

  // FR-135/136 bulk bed creation for a room (top/bottom bunks or single beds)
  app.post('/api/manager/listings/:id/rooms', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    const body = z.object({
      room_type_id: z.coerce.number().int().positive(),
      label: z.string().trim().min(1).max(40),
      floor: z.string().trim().max(40).default(''),
      beds: z.array(z.object({
        label: z.string().trim().min(1).max(40),
        bed_type: z.enum(['single', 'top_bunk', 'bottom_bunk', 'bed']).default('single'),
      })).min(1).max(20),
    }).parse(req.body);
    const rt = await get<any>('SELECT * FROM room_types WHERE id = ? AND hostel_id = ?', body.room_type_id, id);
    if (!rt) return fail(reply, 404, 'NOT_FOUND', 'Room type not found for this listing.');
    const bedIds: number[] = [];
    const roomId = await tx(async () => {
      const rId = await insert('INSERT INTO rooms (hostel_id, room_type_id, label, floor) VALUES (?, ?, ?, ?)', id, rt.id, body.label, body.floor);
      for (const b of body.beds) {
        const code = `${hostel.name.slice(0, 3).toUpperCase()}-${body.label}-${b.label}`.replace(/\s+/g, '');
        const bedId = await insert('INSERT INTO beds (hostel_id, room_id, code, label, bed_type) VALUES (?, ?, ?, ?, ?)', id, rId, code, b.label, b.bed_type);
        bedIds.push(bedId);
      }
      await run(`UPDATE hostels SET total_capacity = (SELECT COUNT(*) FROM beds WHERE hostel_id = ? AND status != 'offline'), updated_at = datetime('now') WHERE id = ?`, id, id);
      return rId;
    });
    await audit({ actorId: user.id, actorRole: 'manager', action: 'room.created', entityType: 'room', entityId: roomId, summary: `Created room ${body.label} with ${bedIds.length} beds` });
    return ok(reply, { room_id: roomId, bed_ids: bedIds }, 201);
  });

  app.patch('/api/manager/beds/:id', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const bedId = Number((req.params as any).id);
    const bed = await get<any>('SELECT b.*, h.manager_id FROM beds b JOIN hostels h ON h.id = b.hostel_id WHERE b.id = ?', bedId);
    if (!bed || bed.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Bed not found.');
    const body = z.object({ label: z.string().max(40).optional(), bed_type: z.enum(['single', 'top_bunk', 'bottom_bunk', 'bed']).optional(), offline: z.boolean().optional() }).parse(req.body);
    if (body.label) await run('UPDATE beds SET label = ? WHERE id = ?', body.label, bedId);
    if (body.bed_type) await run('UPDATE beds SET bed_type = ? WHERE id = ?', body.bed_type, bedId);
    if (body.offline !== undefined) {
      const active = await get<any>(`SELECT id FROM bookings WHERE bed_id = ? AND status IN ('Pending Booking','Pending Reservation','Receipt Submitted','Booking Confirmed','Reservation Confirmed','Checked In','Disputed')`, bedId);
      if (body.offline && active) return fail(reply, 409, 'BED_IN_USE', 'This bed has an active booking and cannot be taken offline.');
      await run('UPDATE beds SET status = ? WHERE id = ?', body.offline ? 'offline' : 'available', bedId);
      if (!body.offline) await refreshBedStatus(bedId);
    }
    return ok(reply, await get<any>('SELECT * FROM beds WHERE id = ?', bedId));
  });

  // FR-025 availability confirmation cadence
  app.post('/api/manager/listings/:id/confirm-availability', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', id, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    const avail = await availabilityForHostel(id);
    await run(`UPDATE hostels SET last_confirmed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, id);
    await insert(`INSERT INTO availability_confirmations (hostel_id, manager_id, beds_available) VALUES (?, ?, ?)`, id, user.id, avail.availableBeds);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'listing.availability_confirmed', entityType: 'hostel', entityId: id, summary: `Confirmed ${avail.availableBeds} beds available` });
    return ok(reply, { ok: true, confirmed_at: new Date().toISOString(), beds_available: avail.availableBeds });
  });

  // FR-142..147 manager payment account (verified recipient)
  app.get('/api/manager/payment-account', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const accounts = await all<any>('SELECT id, provider_type, account_name, account_number, bank_name, branch, status, is_current, verified_at, rejection_reason, created_at FROM payment_accounts WHERE manager_id = ? ORDER BY id DESC', user.id);
    return ok(reply, { accounts, pending_change: await get<any>(`SELECT * FROM payment_account_change_requests WHERE manager_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`, user.id) });
  });

  app.post('/api/manager/payment-account', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const body = z.object({
      provider_type: z.enum(['bank', 'momo']),
      account_name: z.string().trim().min(2).max(120),
      account_number: z.string().trim().min(5).max(40),
      bank_name: z.string().trim().max(80).default(''),
      branch: z.string().trim().max(80).default(''),
    }).parse(req.body);
    const existing = await get<any>('SELECT * FROM payment_accounts WHERE manager_id = ? AND is_current = 1', user.id);
    if (existing) {
      const changeId = await insert(
        `INSERT INTO payment_account_change_requests (manager_id, payment_account_id, proposed_payload, reason, status, required_approvals)
         VALUES (?, ?, ?, ?, 'pending', 2)`, user.id, existing.id, JSON.stringify(body), 'Manager requested an account change');
      await audit({ actorId: user.id, actorRole: 'manager', action: 'payment_account.change_requested', entityType: 'payment_account', entityId: existing.id, summary: 'Requested payment account change (dual control)' });
      return ok(reply, { ok: true, dual_control: true, change_request_id: changeId, message: 'For your security, a change to your payment account requires two administrator approvals before it becomes active.' }, 202);
    }
    const acctId = await insert(
      `INSERT INTO payment_accounts (manager_id, provider_type, account_name, account_number, bank_name, branch, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`, user.id, body.provider_type, body.account_name, body.account_number, body.bank_name, body.branch);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'payment_account.submitted', entityType: 'payment_account', entityId: acctId, summary: 'Submitted payment account for verification' });
    return ok(reply, { ok: true, id: acctId, status: 'pending' }, 201);
  });

  // FR-168/170 — bookings & reservations register + CSV export
  app.get('/api/manager/bookings', async (req, reply) => {
    await expireStaleHolds();
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const q = req.query as any;
    let rows = await all<any>(
      `SELECT b.*, h.name AS hostel_name, r.label AS room_label, rt.name AS room_type_name,
              bd.code AS bed_code, bd.bed_type, u.full_name AS booker_name, u.phone AS booker_phone
       FROM bookings b JOIN hostels h ON h.id = b.hostel_id
       JOIN rooms r ON r.id = b.room_id JOIN room_types rt ON rt.id = b.room_type_id
       JOIN beds bd ON bd.id = b.bed_id JOIN users u ON u.id = b.booker_user_id
       WHERE h.manager_id = ? ORDER BY b.created_at DESC`, user.id);
    if (q.status) rows = rows.filter(r => r.status === q.status);
    if (q.type) rows = rows.filter(r => r.booking_type === q.type);
    if (q.listing) rows = rows.filter(r => r.hostel_id === Number(q.listing));
    if (q.search) {
      const s = String(q.search).toLowerCase();
      rows = rows.filter(r => (r.occupant_name || '').toLowerCase().includes(s) || (r.reference || '').toLowerCase().includes(s) || String(r.occupant_phone || '').includes(s));
    }
    if (q.balance_owing === 'true') rows = rows.filter(r => Number(r.balance_declared || 0) > 0);
    return ok(reply, {
      bookings: rows,
      disclaimer: 'Amounts shown are manager-declared and not verified by PENDA.',
      statuses: ['Pending Booking', 'Booking Confirmed', 'Pending Reservation', 'Receipt Submitted', 'Reservation Confirmed', 'Checked In', 'Completed', 'Cancelled', 'Expired', 'Disputed'],
    });
  });

  app.get('/api/manager/bookings/export.csv', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const rows = await all<any>(
      `SELECT b.reference, h.name AS hostel, r.label AS room, bd.code AS bed, b.booking_type,
              b.status, b.occupant_name, b.occupant_phone, b.occupant_index, u.full_name AS booker,
              b.payment_deadline, b.amount_paid_declared, b.balance_declared, b.balance_deadline, b.receipt_status
       FROM bookings b JOIN hostels h ON h.id = b.hostel_id
       JOIN rooms r ON r.id = b.room_id JOIN beds bd ON bd.id = b.bed_id JOIN users u ON u.id = b.booker_user_id
       WHERE h.manager_id = ? ORDER BY b.created_at DESC`, user.id);
    const header = ['Reference', 'Hostel', 'Room', 'Bed', 'Type', 'Status', 'Occupant', 'Phone', 'Index', 'Booker', 'Payment Deadline', 'Amount Paid (declared)', 'Balance (declared)', 'Balance Deadline', 'Receipt'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [header.map(esc).join(','), ...rows.map(r => [r.reference, r.hostel, r.room, r.bed, r.booking_type, r.status, r.occupant_name, r.occupant_phone, r.occupant_index, r.booker, r.payment_deadline, r.amount_paid_declared, r.balance_declared, r.balance_deadline, r.receipt_status].map(esc).join(','))].join('\n');
    await audit({ actorId: user.id, actorRole: 'manager', action: 'register.exported', entityType: 'booking', summary: 'Exported bookings and confirmation record' });
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="penda-bookings-confirmation-record.csv"');
    return reply.send(csv);
  });

  // FR-110/111 — mark a bed sold offline (direct, outside PENDA)
  app.post('/api/manager/beds/:id/sold-offline', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const bedId = Number((req.params as any).id);
    const bed = await get<any>('SELECT b.*, h.manager_id FROM beds b JOIN hostels h ON h.id = b.hostel_id WHERE b.id = ?', bedId);
    if (!bed || bed.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Bed not found.');
    if (bed.status !== 'available') return fail(reply, 409, 'BED_UNAVAILABLE', 'Only an available bed can be marked sold offline.');
    await run(`UPDATE beds SET status = 'offline', updated_at = datetime('now') WHERE id = ?`, bedId);
    await audit({ actorId: user.id, actorRole: 'manager', action: 'bed.sold_offline', entityType: 'bed', entityId: bedId, summary: `Bed ${bed.code} marked sold offline` });
    return ok(reply, { ok: true, status: 'offline' });
  });

  app.get('/api/manager/team', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    return ok(reply, {
      caretakers: await all<any>(`SELECT id, name, caretaker_phone, community FROM hostels WHERE manager_id = ? AND caretaker_phone IS NOT NULL`, user.id),
    });
  });
}
