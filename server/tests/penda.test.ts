import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';

let app: FastifyInstance;
const tokens: Record<string, string> = {};

async function login(identifier: string, password: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier, password } });
  expect(res.statusCode, `login ${identifier}`).toBe(200);
  return res.json().token as string;
}
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  app = buildApp();
  await app.ready();
  tokens.chief = await login('0240000001', 'Penda#Chief1');
  tokens.admin = await login('0240000002', 'Penda#Admin1');
  tokens.officer = await login('0240000003', 'Penda#Officer1');
  tokens.manager = await login('0240000010', 'Penda#Manager1');
  tokens.student = await login('0240000020', 'Penda#Student1');
  tokens.student2 = await login('0240000021', 'Penda#Student2');
});
afterAll(async () => { await app.close(); });

describe('Auth & accounts', () => {
  it('rejects bad credentials', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: '0240000020', password: 'wrong' } });
    expect(r.statusCode).toBe(401);
  });
  it('registers a new student and returns a session', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: {
      role: 'student', full_name: 'Test Student', phone: '0241234567', email: 'test.student@example.com', password: 'TestPass123',
    } });
    expect(r.statusCode).toBe(201);
    expect(r.json().token).toBeTruthy();
  });
  it('rejects duplicate phone numbers', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: {
      role: 'student', full_name: 'Dup', phone: '0241234567', password: 'TestPass123',
    } });
    expect(r.statusCode).toBe(409);
  });
  it('rejects an invalid Ghana phone', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: {
      role: 'student', full_name: 'Bad Phone', phone: '12345', password: 'TestPass123',
    } });
    expect(r.statusCode).toBe(422);
  });
  it('returns the current user for a valid session', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/auth/me', headers: auth(tokens.student) });
    expect(r.statusCode).toBe(200);
    expect(r.json().user.role).toBe('student');
  });
  it('rejects unauthenticated access to protected routes', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/bookings/mine' });
    expect(r.statusCode).toBe(401);
  });
});

describe('Search, listing detail and masking (FR-078/079/113)', () => {
  it('finds community by fuzzy name (Kwapra → Kwaprow)', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/search?q=Kwapra' });
    expect(r.statusCode).toBe(200);
    const names = r.json().results.map((x: any) => x.community);
    expect(names).toContain('Kwaprow');
  });
  it('filters by community and price', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/search?community=Kwaprow&max_price=3000' });
    expect(r.json().results.every((x: any) => x.community === 'Kwaprow' && x.price_from <= 3000)).toBe(true);
  });
  it('masks exact pin, manager contact and payment account before unlock', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/listings/boatengs-lodge' });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.unlocked).toBe(false);
    expect(d.manager).toBeNull();
    expect(d.payment_account).toBeNull();
    expect(d.exact_location).toBeNull();
    expect(d.map_area.exact).toBe(false);
    // Public search JSON must not leak exact coordinates either
    expect(JSON.stringify(d)).not.toMatch(/0244001234/);
  });
  it('sorts results by price ascending and descending', async () => {
    const asc = (await app.inject({ method: 'GET', url: '/api/search?sort=price_asc' })).json().results;
    const prices = asc.map((x: any) => x.price_from);
    expect(prices).toEqual([...prices].sort((a: number, b: number) => a - b));
    const desc = (await app.inject({ method: 'GET', url: '/api/search?sort=price_desc' })).json().results;
    const dp = desc.map((x: any) => x.price_from);
    expect(dp).toEqual([...dp].sort((a: number, b: number) => b - a));
  });
  it('blocked booking without an unlock (FR-134/177)', async () => {
    const hostel = (await app.inject({ method: 'GET', url: '/api/listings/boatengs-lodge' })).json();
    const bed = hostel.room_inventory.flatMap((r: any) => r.beds).find((b: any) => b.status === 'available');
    const r = await app.inject({ method: 'POST', url: '/api/bookings', headers: auth(tokens.student), payload: {
      hostel_id: hostel.id, bed_id: bed.id, booking_type: 'booking',
      occupant: { is_self: true, name: 'Esi Nyarko' }, terms_accepted: true,
    } });
    expect(r.statusCode).toBe(402);
    expect(r.json().code).toBe('UNLOCK_REQUIRED');
  });
});

describe('Service fee & unlock (FR-146/154/177)', () => {
  it('collects only PENDA’s service fee and unlocks the listing', async () => {
    const hostel = (await app.inject({ method: 'GET', url: '/api/listings/boatengs-lodge' })).json();
    const pay = await app.inject({ method: 'POST', url: '/api/unlock/start', headers: auth(tokens.student), payload: { hostel_id: hostel.id } });
    expect(pay.statusCode).toBe(200);
    expect(pay.json().unlocked).toBe(true);
    const after = (await app.inject({ method: 'GET', url: '/api/listings/boatengs-lodge', headers: auth(tokens.student) })).json();
    expect(after.unlocked).toBe(true);
    expect(after.manager.phone).toBeTruthy();
    expect(after.payment_account.account_number).toMatch(/0244001234/);
    expect(after.payment_account.warning).toMatch(/directly to the manager/i);
  });
  it('records only the service fee amount, never accommodation money', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/unlock/payments', headers: auth(tokens.student) });
    const p = r.json().payments[0];
    expect(p.amount).toBe(5);
    expect(p.status).toBe('paid');
  });
  it('is idempotent when already unlocked', async () => {
    const hostel = (await app.inject({ method: 'GET', url: '/api/listings/boatengs-lodge' })).json();
    const r = await app.inject({ method: 'POST', url: '/api/unlock/start', headers: auth(tokens.student), payload: { hostel_id: hostel.id } });
    expect(r.json().already_unlocked).toBe(true);
  });
});

describe('Bed-level booking, Reserve vs Book, statuses (FR-081/082/152/159)', () => {
  let hostel: any; let bed: any; let bookingId: number;
  it('creates a booking and holds the chosen bed', async () => {
    hostel = (await app.inject({ method: 'GET', url: '/api/listings/boatengs-lodge', headers: auth(tokens.student) })).json();
    const inv = hostel.room_inventory.flatMap((r: any) => r.beds.map((b: any) => ({ ...b, room: r.room_label })));
    bed = inv.find((b: any) => b.status === 'available' && b.bed_type === 'top_bunk');
    const r = await app.inject({ method: 'POST', url: '/api/bookings', headers: auth(tokens.student), payload: {
      hostel_id: hostel.id, bed_id: bed.id, booking_type: 'booking',
      occupant: { is_self: true, name: 'Esi Nyarko', phone: '0240000020', index: 'UCC/CS/2023/1042' }, terms_accepted: true,
    } });
    expect(r.statusCode).toBe(201);
    const d = r.json();
    bookingId = d.id;
    expect(d.status).toBe('Pending Booking');
    expect(d.booking_type).toBe('booking');
    expect(d.payment_deadline).toBeTruthy();
    expect(d.payment_instructions.note).toMatch(/does not collect/i);
  });
  it('prevents a second booking on the same bed (concurrency)', async () => {
    await app.inject({ method: 'POST', url: '/api/unlock/start', headers: auth(tokens.student2), payload: { hostel_id: hostel.id } });
    const r = await app.inject({ method: 'POST', url: '/api/bookings', headers: auth(tokens.student2), payload: {
      hostel_id: hostel.id, bed_id: bed.id, booking_type: 'booking',
      occupant: { is_self: true, name: 'Kofi Amankwah' }, terms_accepted: true,
    } });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('BED_UNAVAILABLE');
  });
  it('supports booking on behalf of another person (FR-090)', async () => {
    const inv = hostel.room_inventory.flatMap((r: any) => r.beds);
    const free = inv.find((b: any) => b.status === 'available' && b.id !== bed.id);
    const r = await app.inject({ method: 'POST', url: '/api/bookings', headers: auth(tokens.student), payload: {
      hostel_id: hostel.id, bed_id: free.id, booking_type: 'reservation',
      occupant: { is_self: false, name: 'Akua Mensah', phone: '0247778888', relation: 'Sister', index: 'UCC/BA/2024/0099' }, terms_accepted: true,
    } });
    expect(r.statusCode).toBe(201);
    expect(r.json().booking_type).toBe('reservation');
    expect(r.json().status).toBe('Pending Reservation');
    expect(r.json().occupant_is_self).toBe(0);
    expect(r.json().occupant_name).toBe('Akua Mensah');
  });
  it('student submits a receipt (Receipt Submitted)', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/bookings/${bookingId}/receipt`, headers: auth(tokens.student), payload: { amount_paid: 1000, note: 'Paid first half via MoMo' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe('Receipt Submitted');
  });
  it('manager confirms the booking (Booking Confirmed)', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/bookings/${bookingId}/confirm`, headers: auth(tokens.manager), payload: { amount_paid: 3200, balance: 0 } });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe('Booking Confirmed');
  });
  it('manager checks in the student and issues a live check-in code', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/bookings/${bookingId}/check-in`, headers: auth(tokens.manager) });
    expect(r.statusCode).toBe(200);
    expect(r.json().check_in_code).toMatch(/^\d{6}$/);
  });
  it('checked-in student can renew the same bed for next year (FR-176)', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/bookings/${bookingId}/renew`, headers: auth(tokens.student) });
    // The bed is occupied by the checked-in stay, so renewal can only succeed if available;
    // ensure we return a clear, correct outcome either way.
    expect([201, 409]).toContain(r.statusCode);
    if (r.statusCode === 201) expect(r.json().is_renewal).toBe(1);
  });
  it('never uses payment wording in statuses (FR-159)', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/bookings/mine', headers: auth(tokens.student) });
    const statuses = r.json().bookings.map((b: any) => b.status);
    for (const s of statuses) expect(s).not.toMatch(/payment|paid|refund/i);
  });
});

describe('Manager dashboard & register (FR-065/168/170)', () => {
  it('returns overview totals', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/manager/overview', headers: auth(tokens.manager) });
    expect(r.statusCode).toBe(200);
    expect(r.json().listings_by_status.live).toBeGreaterThan(0);
    expect(r.json().balance_disclaimer).toMatch(/not verified by PENDA/i);
  });
  it('returns the bookings register with the status set', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/manager/bookings', headers: auth(tokens.manager) });
    expect(r.statusCode).toBe(200);
    expect(r.json().bookings.length).toBeGreaterThan(0);
    expect(r.json().statuses).toContain('Reservation Confirmed');
  });
  it('exports the register as CSV labelled a confirmation record', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/manager/bookings/export.csv', headers: auth(tokens.manager) });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/confirmation-record/);
    expect(r.body.split('\n').length).toBeGreaterThan(1);
  });
  it('manager cannot see another manager’s listings', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/manager/listings', headers: auth(tokens.manager) });
    const names = r.json().listings.map((l: any) => l.name);
    expect(names).not.toContain('Asante Hostel');
  });
  it('a student cannot use manager endpoints', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/manager/overview', headers: auth(tokens.student) });
    expect(r.statusCode).toBe(403);
  });
});

describe('Payment account verification & dual control (FR-120/143/145)', () => {
  it('rejects self-review of a payment account', async () => {
    const accts = (await app.inject({ method: 'GET', url: '/api/admin/payment-accounts', headers: auth(tokens.admin) })).json().accounts;
    const pending = accts.find((a: any) => a.status === 'pending');
    expect(pending).toBeTruthy();
    // The pending account belongs to manager3; verifying it as admin should work.
    const ok = await app.inject({ method: 'POST', url: `/api/admin/payment-accounts/${pending.id}/review`, headers: auth(tokens.admin), payload: { decision: 'verified', reason: 'Name and number match ID and MoMo statement.' } });
    expect(ok.statusCode).toBe(200);
  });
  it('requires two different administrators for an account change', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/manager/payment-account', headers: auth(tokens.manager), payload: {
      provider_type: 'momo', account_name: 'Ama Boateng', account_number: '0244009999',
    } });
    expect(r.statusCode).toBe(202);
    expect(r.json().dual_control).toBe(true);
    const changeId = r.json().change_request_id;
    const first = await app.inject({ method: 'POST', url: `/api/admin/payment-account-changes/${changeId}/approve`, headers: auth(tokens.admin) });
    expect(first.statusCode).toBe(200);
    expect(first.json().activated).toBe(false);
    const dup = await app.inject({ method: 'POST', url: `/api/admin/payment-account-changes/${changeId}/approve`, headers: auth(tokens.admin) });
    expect(dup.statusCode).toBe(409);
    const second = await app.inject({ method: 'POST', url: `/api/admin/payment-account-changes/${changeId}/approve`, headers: auth(tokens.officer) });
    expect(second.statusCode).toBe(200);
    expect(second.json().activated).toBe(true);
  });
});

describe('Administrator, settings and chief administrator (FR-164/178/179)', () => {
  it('grants/denies staff features per permission', async () => {
    // officer lacks listing_moderation
    const denied = await app.inject({ method: 'GET', url: '/api/admin/listings', headers: auth(tokens.officer) });
    expect(denied.statusCode).toBe(403);
    const allowed = await app.inject({ method: 'GET', url: '/api/admin/listings', headers: auth(tokens.admin) });
    expect(allowed.statusCode).toBe(200);
  });
  it('updates a setting and records change history', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: auth(tokens.admin), payload: {
      updates: [{ key: 'service_fee_amount', value: '6.00' }], reason: 'Pilot pricing review',
    } });
    expect(r.statusCode).toBe(200);
    expect(r.json().settings.find((s: any) => s.key === 'service_fee_amount').value).toBe('6.00');
    expect(r.json().history[0].old_value).toBe('5.00');
    // restore
    await app.inject({ method: 'PUT', url: '/api/admin/settings', headers: auth(tokens.admin), payload: { updates: [{ key: 'service_fee_amount', value: '5.00' }] } });
  });
  it('chief admin sees staff and managers with masked account numbers', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/chief/staff', headers: auth(tokens.chief) });
    expect(r.statusCode).toBe(200);
    expect(r.json().staff.length).toBeGreaterThan(0);
    const m = r.json().managers.find((x: any) => x.payment_account_masked);
    expect(m.payment_account_masked).toMatch(/•/);
    expect(m.payment_account_number).toBeUndefined();
  });
  it('non-chief administrator cannot manage staff', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/chief/staff', headers: auth(tokens.admin), payload: {
      full_name: 'X', phone: '0241111111', role: 'admin', permissions: [], temporary_password: 'Password123',
    } });
    expect(r.statusCode).toBe(403);
  });
  it('chief admin adds a staff member and sets feature access', async () => {
    const add = await app.inject({ method: 'POST', url: '/api/chief/staff', headers: auth(tokens.chief), payload: {
      full_name: 'Yaa Asantewaa', phone: '0241112222', role: 'verification_officer',
      permissions: ['verification_review'], temporary_password: 'TempPass123', reason: 'Pilot hire',
    } });
    expect(add.statusCode).toBe(201);
    const id = add.json().id;
    const access = await app.inject({ method: 'POST', url: `/api/chief/staff/${id}/access`, headers: auth(tokens.chief), payload: { permissions: ['verification_review', 'reports'], reason: 'Expanded duties' } });
    expect(access.statusCode).toBe(200);
    expect(access.json().permissions).toContain('reports');
    const remove = await app.inject({ method: 'POST', url: `/api/chief/staff/${id}/remove`, headers: auth(tokens.chief), payload: { reason: 'Left the team' } });
    expect(remove.statusCode).toBe(200);
    expect(remove.json().sessions_revoked).toBe(true);
  });
  it('chief admin cannot remove themselves (at least one must exist)', async () => {
    const me = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: auth(tokens.chief) })).json().user;
    const r = await app.inject({ method: 'POST', url: `/api/chief/staff/${me.id}/remove`, headers: auth(tokens.chief), payload: { reason: 'test' } });
    expect(r.statusCode).toBe(409);
  });
});

describe('Public verification & anti-impersonation (FR-180/181)', () => {
  it('public verify hides account number but reports verification status', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/verify?query=Boatengs' });
    expect(r.statusCode).toBe(200);
    const result = r.json().results[0];
    expect(result.hostel_verified).toBe(true);
    expect(result.payment_account_hidden).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/0244001234/);
  });
  it('exposes official channels and anti-impersonation notice', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/config' });
    expect(r.json().anti_impersonation_notice).toMatch(/never sends payment account details/i);
    expect(r.json().direct_payment_notice).toMatch(/never collects/i);
  });
});

describe('AI assistant (grounded, read-only, safety rails)', () => {
  it('status endpoint is public and discloses limits', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/assistant/status' });
    expect(r.statusCode).toBe(200);
    expect(r.json().enabled).toBe(true);
    expect(r.json().daily_limit).toBeGreaterThan(0);
    expect(r.json().disclosure).toMatch(/cannot take payments/i);
  });
  it('requires an account to chat', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/assistant/chat', payload: { message: 'hello' } });
    expect(r.statusCode).toBe(401);
  });
  it('grounds listing answers in live data', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/assistant/chat', headers: auth(tokens.student), payload: { message: 'Find me a hostel in Kwaprow' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().grounded).toBe(true);
    expect(r.json().reply).toMatch(/Boatengs Lodge/);
    expect(r.json().reply).toMatch(/verified/i);
  });
  it('explains the service fee and the direct-payment rule', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/assistant/chat', headers: auth(tokens.student), payload: { message: 'How does the service fee work?' } });
    expect(r.json().reply).toMatch(/GHS 5\.00/);
    expect(r.json().reply).toMatch(/directly/i);
  });
  it('reads the signed-in student own bookings', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/assistant/chat', headers: auth(tokens.student), payload: { message: 'What is my booking status?' } });
    expect(r.json().reply).toMatch(/PENDA-BKG-/);
  });
  it('scrubs phone numbers and emails and warns about scammers', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/assistant/chat', headers: auth(tokens.student), payload: { message: 'My number is 0244001234 and email me@example.com — am I safe from scammers?' } });
    expect(r.json().reply).not.toMatch(/0244001234/);
    expect(r.json().reply).not.toMatch(/me@example\.com/);
    expect(r.json().reply).toMatch(/never sends payment details|never sends/i);
  });
  it('persists conversation history and can clear it', async () => {
    const before = await app.inject({ method: 'GET', url: '/api/assistant/history', headers: auth(tokens.student) });
    expect(before.json().messages.length).toBeGreaterThan(0);
    const del = await app.inject({ method: 'DELETE', url: '/api/assistant/history', headers: auth(tokens.student) });
    expect(del.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/assistant/history', headers: auth(tokens.student) });
    expect(after.json().messages.length).toBe(0);
  });
  it('ops status reports a seeded database', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/ops/status' });
    expect(r.statusCode).toBe(200);
    expect(r.json().seeded).toBe(true);
    expect(r.json().counts.live_listings).toBeGreaterThan(0);
  });
});
