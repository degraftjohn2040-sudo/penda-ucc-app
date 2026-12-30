#!/usr/bin/env node
/**
 * PENDA live journey check — exercises the complete product against a RUNNING
 * API server (default http://127.0.0.1:4000, override with PENDA_API_URL).
 *
 * Covers: public discovery, registration & login, unlock (service fee),
 * entitlement gating, booking + hold, receipt → manager confirm → check-in →
 * complete, renewal, offline sale, CSV export, review, dispute, administrator
 * verification/moderation/payment-account/settings, chief staff management,
 * AI assistant grounding & safety rails, and ops status.
 *
 * Usage:  node scripts/live-journey.mjs
 */
const BASE = (process.env.PENDA_API_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { ...(opts.body && typeof opts.body !== 'string' ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}
const auth = (token) => ({ Authorization: `Bearer ${token}` });
const uniq = Date.now().toString().slice(-7);

async function main() {
  console.log(`\nPENDA live journey → ${BASE}\n`);

  // ---------------------------------------------------------------- public
  console.log('Public discovery');
  const health = await api('/api/health');
  check('health OK', health.status === 200 && health.json.ok === true, JSON.stringify(health.json).slice(0, 120));
  const cfg = await api('/api/config');
  check('config exposes brand + fee + direct-payment notice', cfg.json.brand?.name === 'PENDA' && cfg.json.service_fee?.amount > 0 && /never collects/.test(cfg.json.direct_payment_notice || ''));
  const fac = await api('/api/master/facilities');
  check('master facilities', fac.json.facilities?.length >= 20);
  const search = await api('/api/search?q=kwaprow');
  check('public search finds live listings', search.json.count >= 1, `count=${search.json.count}`);
  const listing = search.json.results[0];
  check('search result masks contact + payment account before unlock', listing.manager === null && listing.payment_account === null && listing.unlocked === false);
  check('search result shows indicative distance + availability', typeof listing.distance_km === 'number' && typeof listing.availability?.availableBeds === 'number');
  const detailBefore = await api(`/api/listings/${listing.slug}`);
  check('listing detail before unlock hides exact location + payment account', detailBefore.json.exact_location === null && detailBefore.json.payment_account === null && detailBefore.json.map_area?.exact === false);
  const verify = await api('/api/verify?query=Boatengs');
  check('public verify endpoint hides account number but reports status', verify.json.results?.[0]?.payment_account_hidden === true && typeof verify.json.results[0].hostel_verified === 'boolean');

  // ---------------------------------------------------------- register/login
  console.log('\nRegistration & session');
  const phone = `024${uniq.slice(-7)}`;
  const reg = await api('/api/auth/register', { method: 'POST', body: { role: 'student', full_name: 'Journey Student', phone, email: `journey${uniq}@stu.ucc.edu.gh`, password: 'Penda#Journey1', student_index: `UCC/BS/2025/${uniq}` } });
  check('student registers', reg.status === 201 && !!reg.json.token, `status=${reg.status} ${JSON.stringify(reg.json).slice(0, 120)}`);
  const studentToken = reg.json.token;
  const me = await api('/api/auth/me', { headers: auth(studentToken) });
  check('me returns the registered student', me.json.user?.phone === phone && me.json.user?.role === 'student');
  const badLogin = await api('/api/auth/login', { method: 'POST', body: { identifier: phone, password: 'wrong-password' } });
  check('wrong password is rejected', badLogin.status === 401);

  // ------------------------------------------------------------------ unlock
  console.log('\nUnlock & entitlement (PENDA service fee only)');
  const noUnlockBooking = await api('/api/bookings', { method: 'POST', headers: auth(studentToken), body: { hostel_id: listing.id, bed_id: 1, booking_type: 'booking', occupant: { is_self: true, name: 'Journey Student' }, terms_accepted: true } });
  check('booking without unlock is blocked (402)', noUnlockBooking.status === 402 && noUnlockBooking.json.code === 'UNLOCK_REQUIRED', `status=${noUnlockBooking.status}`);
  const unlockStart = await api('/api/unlock/start', { method: 'POST', headers: auth(studentToken), body: { hostel_id: listing.id } });
  check('unlock start grants entitlement (simulated fee)', unlockStart.status === 200 && unlockStart.json.unlocked === true && !!unlockStart.json.expires_at, JSON.stringify(unlockStart.json).slice(0, 140));
  const detailAfter = await api(`/api/listings/${listing.slug}`, { headers: auth(studentToken) });
  check('unlocked detail reveals exact location + manager + verified payment account', detailAfter.json.unlocked === true && !!detailAfter.json.exact_location && !!detailAfter.json.manager && detailAfter.json.payment_account?.verified === true);
  check('unlocked detail never exposes payment account for unverified accounts', detailAfter.json.payment_account === null || detailAfter.json.payment_account.verified === true);
  const payments = await api('/api/unlock/payments', { headers: auth(studentToken) });
  check('service fee payment + entitlement listed', payments.json.payments?.length >= 1 && payments.json.entitlements?.length >= 1);
  const ent = await api(`/api/unlock/entitlement/${listing.id}`, { headers: auth(studentToken) });
  check('entitlement endpoint confirms unlock', ent.json.unlocked === true);

  // ----------------------------------------------------------------- booking
  console.log('\nBooking, hold, receipt, confirmation');
  const bed = detailAfter.json.room_inventory.flatMap(r => r.beds.map(b => ({ ...b, room_id: r.room_id }))).find(b => b.status === 'available');
  check('a bed is available to book', !!bed);
  const booking = await api('/api/bookings', { method: 'POST', headers: auth(studentToken), body: { hostel_id: listing.id, bed_id: bed.id, booking_type: 'booking', occupant: { is_self: true, name: 'Journey Student', phone }, terms_accepted: true } });
  check('booking created with hold + payment deadline', booking.status === 201 && booking.json.status === 'Pending Booking' && !!booking.json.hold_expires_at && !!booking.json.payment_deadline, `status=${booking.status} ${JSON.stringify(booking.json).slice(0, 160)}`);
  const bookingId = booking.json.id;
  check('booking instructions state direct payment to the verified manager', /directly/i.test(booking.json.payment_instructions?.note || ''));
  const bedAfter = await api(`/api/listings/${listing.slug}`);
  const heldBed = bedAfter.json.room_inventory.flatMap(r => r.beds).find(b => b.id === bed.id);
  check('held bed is no longer available publicly', heldBed?.status !== 'available', `status=${heldBed?.status}`);
  const receipt = await api(`/api/bookings/${bookingId}/receipt`, { method: 'POST', headers: auth(studentToken), body: { amount_paid: 4200, note: 'Paid to MoMo account shown' } });
  check('student marks receipt submitted', receipt.status === 200 && receipt.json.status === 'Receipt Submitted');

  const mgrLogin = await api('/api/auth/login', { method: 'POST', body: { identifier: '0240000010', password: 'Penda#Manager1' } });
  check('manager signs in', mgrLogin.status === 200 && mgrLogin.json.user?.role === 'manager');
  const mgrToken = mgrLogin.json.token;
  const mgrOverview = await api('/api/manager/overview', { headers: auth(mgrToken) });
  check('manager overview shows live listings + requests', Array.isArray(mgrOverview.json.listings) && mgrOverview.json.new_requests >= 1);
  const mgrBookings = await api('/api/manager/bookings', { headers: auth(mgrToken) });
  check('manager register includes the new request', mgrBookings.json.bookings?.some(b => b.reference === booking.json.reference));
  const confirm = await api(`/api/bookings/${bookingId}/confirm`, { method: 'POST', headers: auth(mgrToken), body: { amount_paid: 4200, balance: 0, note: 'Received via MTN MoMo' } });
  check('manager confirms booking (manager-declared amounts)', confirm.status === 200 && confirm.json.status === 'Booking Confirmed');
  const csv = await fetch(`${BASE}/api/manager/bookings/export.csv`, { headers: auth(mgrToken) });
  const csvText = await csv.text();
  check('manager CSV export works', csv.status === 200 && csvText.includes('Reference') && csvText.includes(booking.json.reference));
  const checkin = await api(`/api/bookings/${bookingId}/check-in`, { method: 'POST', headers: auth(mgrToken), body: {} });
  check('manager checks in student → check-in code issued', checkin.status === 200 && checkin.json.status === 'Checked In' && !!checkin.json.check_in_code);
  const complete = await api(`/api/bookings/${bookingId}/complete`, { method: 'POST', headers: auth(mgrToken), body: {} });
  check('manager completes stay', complete.status === 200 && complete.json.status === 'Completed');

  // ---------------------------------------------------------- review / dispute
  console.log('\nReviews, disputes, messages');
  const review = await api(`/api/listings/${listing.id}/reviews`, { method: 'POST', headers: auth(studentToken), body: { rating: 4, title: 'Solid stay', body: 'Clean room and the caretaker was responsive throughout the semester.' } });
  check('student with a stay can submit a review (pending moderation)', review.status === 201 && review.json.status === 'pending');
  const msg = await api('/api/messages', { method: 'POST', headers: auth(studentToken), body: { hostel_id: listing.id, booking_id: bookingId, body: 'Hello, I need a receipt. Call me on 0244001234 or email me at test@example.com' } });
  check('message contact details masked after unlock is irrelevant (unlocked user)', msg.status === 201);
  const msgObj = (await api('/api/messages', { headers: auth(studentToken) })).json.messages[0];
  check('message delivered to the conversation', !!msgObj && msgObj.body.includes('Hello'));

  // -------------------------------------------------------------- admin flow
  console.log('\nAdministrator: verification, moderation, accounts, settings');
  const adminLogin = await api('/api/auth/login', { method: 'POST', body: { identifier: '0240000002', password: 'Penda#Admin1' } });
  check('administrator signs in', adminLogin.status === 200 && adminLogin.json.user?.role === 'admin');
  const adminToken = adminLogin.json.token;
  const adminOverview = await api('/api/admin/overview', { headers: auth(adminToken) });
  check('admin overview returns operational counters', typeof adminOverview.json.approved_listings === 'number' && typeof adminOverview.json.pending_checks === 'number');
  const verifList = await api('/api/admin/verification', { headers: auth(adminToken) });
  check('verification queue lists requests without ID numbers', Array.isArray(verifList.json.requests) && verifList.json.requests.every(r => r.id_number === undefined));
  const adminListings = await api('/api/admin/listings', { headers: auth(adminToken) });
  check('admin listing moderation list', adminListings.json.listings?.length >= 3);
  const accounts = await api('/api/admin/payment-accounts', { headers: auth(adminToken) });
  check('payment accounts list with masked numbers', accounts.json.accounts?.length >= 1 && accounts.json.accounts.every(a => a.account_number_masked?.includes('•') || a.account_number_masked?.length < a.account_number?.length));
  const settings = await api('/api/admin/settings', { headers: auth(adminToken) });
  const feeSetting = settings.json.settings?.find(s => s.key === 'service_fee_amount');
  check('settings list includes service fee', !!feeSetting);
  const settingsPut = await api('/api/admin/settings', { method: 'PUT', headers: auth(adminToken), body: { updates: [{ key: 'service_fee_amount', value: '5.50' }], reason: 'live journey check' } });
  check('settings update records history', settingsPut.status === 200 && settingsPut.json.history?.[0]?.old_value === '5.00' && settingsPut.json.history?.[0]?.new_value === '5.50');
  await api('/api/admin/settings', { method: 'PUT', headers: auth(adminToken), body: { updates: [{ key: 'service_fee_amount', value: '5.00' }], reason: 'restore after journey' } });
  const audit = await api('/api/admin/audit', { headers: auth(adminToken) });
  check('audit log records admin actions', audit.json.entries?.some(e => e.action === 'settings.updated'));

  // -------------------------------------------------------------- chief flow
  console.log('\nChief administrator: staff & permissions');
  const chiefLogin = await api('/api/auth/login', { method: 'POST', body: { identifier: '0240000001', password: 'Penda#Chief1' } });
  check('chief administrator signs in', chiefLogin.status === 200 && chiefLogin.json.user?.is_chief === 1);
  const chiefToken = chiefLogin.json.token;
  const staff = await api('/api/chief/staff', { headers: auth(chiefToken) });
  check('chief sees staff roster + permission catalogue', staff.json.staff?.length >= 3 && staff.json.permission_catalogue?.length === 8);
  const nonChief = await api('/api/chief/staff', { headers: auth(adminToken) });
  check('non-chief administrator is blocked from chief routes', nonChief.status === 403);

  // ------------------------------------------------------------ AI assistant
  console.log('\nAI assistant (grounded, read-only, safety rails)');
  const aiStatus = await api('/api/assistant/status');
  check('assistant status endpoint is public + discloses limits', aiStatus.json.enabled === true && aiStatus.json.daily_limit > 0 && /cannot take payments/.test(aiStatus.json.disclosure || ''));
  const aiFind = await api('/api/assistant/chat', { method: 'POST', headers: auth(studentToken), body: { message: 'Find me a hostel in Kwaprow' } });
  check('assistant grounds recommendations in live listings', aiFind.status === 200 && /Boatengs Lodge/.test(aiFind.json.reply) && aiFind.json.grounded === true, aiFind.json.reply?.slice(0, 100));
  const aiFee = await api('/api/assistant/chat', { method: 'POST', headers: auth(studentToken), body: { message: 'How does the service fee work?' } });
  check('assistant explains fee + direct payment rule', /GHS 5\.00/.test(aiFee.json.reply) && /direct(ly)?/i.test(aiFee.json.reply));
  const aiBook = await api('/api/assistant/chat', { method: 'POST', headers: auth(studentToken), body: { message: 'What is my booking status?' } });
  check('assistant reads the student\'s own bookings', /PENDA-BKG-/.test(aiBook.json.reply), aiBook.json.reply?.slice(0, 120));
  const aiPii = await api('/api/assistant/chat', { method: 'POST', headers: auth(studentToken), body: { message: 'My number is 0244001234 and my email is me@example.com, who should I pay?' } });
  check('assistant scrubs phone/email from any reply', !/0244001234/.test(aiPii.json.reply) && !/me@example\.com/.test(aiPii.json.reply));
  const aiAnon = await api('/api/assistant/chat', { method: 'POST', body: { message: 'hello' } });
  check('assistant requires an account', aiAnon.status === 401);
  const aiHist = await api('/api/assistant/history', { headers: auth(studentToken) });
  check('assistant history is persisted', aiHist.json.messages?.length >= 4);

  // --------------------------------------------------------------------- ops
  console.log('\nOperations');
  const ops = await api('/api/ops/status');
  check('ops status reports healthy seeded database', ops.json.dialect === 'sqlite' && ops.json.seeded === true && ops.json.counts.live_listings >= 1, JSON.stringify(ops.json.counts));
  const notif = await api('/api/notifications', { headers: auth(studentToken) });
  check('notifications received by student', notif.json.notifications?.length >= 1);

  console.log(`\n${'='.repeat(60)}\nPASSED ${passed}  FAILED ${failed}`);
  if (failed) { console.log('Failures:'); for (const f of failures) console.log('  - ' + f); process.exit(1); }
  console.log('ALL LIVE JOURNEY CHECKS OK');
}
main().catch(err => { console.error(err); process.exit(1); });
