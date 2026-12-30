import type { FastifyInstance } from 'fastify';
import { all, get } from '../db/connection.js';
import { getSessionUser, extractToken } from '../lib/security.js';
import { ok, fail, haversineKm, walkingMinutes } from '../lib/http.js';
import { getNumber, getSetting } from '../lib/settings.js';
import { availabilityForHostel, expireStaleHolds } from '../lib/inventory.js';

/** Levenshtein-based tolerance for community/hostel name search (FR-076/FR-172). */
function similar(a: string, b: string, threshold = 2): boolean {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (a.includes(b) || b.includes(a)) return true;
  if (Math.abs(a.length - b.length) > threshold) return false;
  let cost = 0;
  if (a.length !== b.length) {
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    for (let i = 0; i < s.length; i++) if (s[i] !== l[i]) cost++;
    cost += l.length - s.length;
  } else {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) cost++;
  }
  return cost <= threshold;
}

interface Entitlement { expires_at: string }

/** Whether the given (possibly anonymous) user currently has an active unlock for a hostel. */
export async function findActiveEntitlement(userId: number | null, hostelId: number): Promise<Entitlement | null> {
  if (!userId) return null;
  const now = new Date().toISOString();
  const row = await get<Entitlement>(
    `SELECT expires_at FROM unlock_entitlements
     WHERE user_id = ? AND hostel_id = ? AND revoked_at IS NULL AND expires_at > ?
     ORDER BY expires_at DESC LIMIT 1`, userId, hostelId, now);
  return row ?? null;
}

/** Public listing shape. Exact pin + verified contact are masked unless unlocked (FR-078/079). */
export async function listingPublic(row: any, unlocked: boolean, campusLat: number, campusLon: number) {
  const avail = await availabilityForHostel(row.id);
  const facilities = await all<{ name: string }>(
    `SELECT f.name FROM hostel_facilities hf JOIN facilities f ON f.id = hf.facility_id WHERE hf.hostel_id = ?`, row.id);
  const photos = await all<any>(
    `SELECT id, filename, is_primary, sort_order FROM media
     WHERE hostel_id = ? AND kind = 'photo' AND visibility = 'public' AND removed_at IS NULL
     ORDER BY is_primary DESC, sort_order ASC`, row.id);
  const roomTypes = await all<any>(
    `SELECT id, name, capacity_per_room, price_amount, price_basis, deposit_amount, utilities_note
     FROM room_types WHERE hostel_id = ? AND is_active = 1 ORDER BY price_amount ASC`, row.id);
  const prices = roomTypes.map(r => Number(r.price_amount));
  const distanceKm = (row.latitude != null && row.longitude != null)
    ? haversineKm(campusLat, campusLon, row.latitude, row.longitude) : null;

  const base: any = {
    id: row.id, name: row.name, slug: row.slug, description: row.description,
    accommodation_type: row.accommodation_type, community: row.community,
    address: row.address, digital_address: row.digital_address,
    verification_status: row.verification_status, status: row.status,
    facilities: facilities.map(f => f.name), photos, room_types: roomTypes,
    price_from: prices.length ? Math.min(...prices) : null,
    price_to: prices.length ? Math.max(...prices) : null,
    price_basis: roomTypes[0]?.price_basis ?? null,
    availability: avail,
    distance_km: distanceKm != null ? Number(distanceKm.toFixed(2)) : null,
    walking_minutes: distanceKm != null ? walkingMinutes(distanceKm) : null,
    unlocked,
    caretaker_available: !!row.caretaker_phone,
    safety_checklist: JSON.parse(row.safety_checklist || '{}'),
    rules: row.rules,
    last_confirmed_at: row.last_confirmed_at,
    verified_at: row.verified_at,
    // Areas approach: only approximate coordinates before unlock (FR-078).
    map_area: unlocked
      ? { latitude: row.latitude, longitude: row.longitude, exact: true }
      : (row.latitude != null ? { latitude: row.latitude, longitude: row.longitude, exact: false, radius_m: 650 } : null),
  };

  if (unlocked) {
    base.exact_location = {
      latitude: row.latitude, longitude: row.longitude,
      digital_address: row.digital_address, address: row.address,
    };
    const account = await get<any>(
      `SELECT * FROM payment_accounts WHERE manager_id = ? AND is_current = 1 AND status = 'verified'`, row.manager_id);
    const manager = await get<any>('SELECT full_name, phone, email FROM users WHERE id = ?', row.manager_id);
    base.manager = {
      name: manager?.full_name, phone: manager?.phone, email: manager?.email,
      caretaker_name: row.caretaker_name, caretaker_phone: row.caretaker_phone,
    };
    base.payment_account = account ? {
      provider_type: account.provider_type, account_name: account.account_name,
      account_number: account.account_number, bank_name: account.bank_name,
      branch: account.branch, verified: true,
      warning: 'Pay only to this verified account shown inside PENDA. Payments are made directly to the manager, outside PENDA.',
    } : null;
  } else {
    base.manager = null;
    base.payment_account = null;
    base.exact_location = null;
  }
  return base;
}

export async function listingRoutes(app: FastifyInstance) {
  // FR-015/016/017/019/076/172/174 — public search (free, no auth required)
  app.get('/api/search', async (req, reply) => {
    await expireStaleHolds();
    const q = req.query as any;
    const user = await getSessionUser(extractToken(req));
    const campusLat = getNumber('campus_reference_latitude', 5.1154);
    const campusLon = getNumber('campus_reference_longitude', -1.2860);

    let rows = await all<any>(
      `SELECT h.* FROM hostels h WHERE h.status = 'live' AND h.verification_status = 'verified'`);

    const term = (q.q || '').toString().trim().toLowerCase();
    if (term) {
      const communities = await all<any>('SELECT name, aliases FROM communities WHERE is_active = 1');
      const matchedCommunities = communities
        .filter(c => c.name.toLowerCase().includes(term) || similar(c.name, term) ||
          JSON.parse(c.aliases || '[]').some((a: string) => a.toLowerCase().includes(term) || similar(a, term)))
        .map(c => c.name.toLowerCase());
      rows = rows.filter(h =>
        h.name.toLowerCase().includes(term) || similar(h.name, term) ||
        (h.community || '').toLowerCase().includes(term) || matchedCommunities.includes((h.community || '').toLowerCase()) ||
        (h.address || '').toLowerCase().includes(term) || (h.digital_address || '').toLowerCase().includes(term) ||
        (h.description || '').toLowerCase().includes(term),
      );
    }
    if (q.community) rows = rows.filter(h => (h.community || '').toLowerCase() === String(q.community).toLowerCase());
    if (q.type) rows = rows.filter(h => h.accommodation_type === q.type);
    if (q.verified === 'true') rows = rows.filter(h => h.verification_status === 'verified');

    let results: any[] = [];
    for (const h of rows) {
      results.push(await listingPublic(h, !!await findActiveEntitlement(user?.id ?? null, h.id), campusLat, campusLon));
    }

    // FR-016 filters
    if (q.min_price) results = results.filter(r => r.price_from != null && r.price_from >= Number(q.min_price));
    if (q.max_price) results = results.filter(r => r.price_from != null && r.price_from <= Number(q.max_price));
    if (q.facilities) {
      const want = String(q.facilities).split(',').map(s => s.trim()).filter(Boolean);
      results = results.filter(r => want.every(w => r.facilities.some((f: string) => f.toLowerCase() === w.toLowerCase())));
    }
    if (q.bed_type) {
      const beds = await all<any>(`SELECT DISTINCT hostel_id, bed_type FROM beds WHERE status != 'offline'`);
      results = results.filter(r => beds.some(b => b.hostel_id === r.id && b.bed_type === q.bed_type));
    }
    if (q.available === 'true') results = results.filter(r => r.availability.availableBeds > 0);
    if (q.accessible === 'true') results = results.filter(r => r.facilities.some((f: string) => /accessible|ground-floor/i.test(f)));

    // FR-019 sorting
    const sort = q.sort || 'recommended';
    if (sort === 'price_asc') results.sort((a, b) => (a.price_from ?? 1e9) - (b.price_from ?? 1e9));
    else if (sort === 'price_desc') results.sort((a, b) => (b.price_from ?? -1) - (a.price_from ?? -1));
    else if (sort === 'distance') results.sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9));
    else if (sort === 'recent') results.sort((a, b) => new Date(b.last_confirmed_at || 0).getTime() - new Date(a.last_confirmed_at || 0).getTime());
    else {
      results.sort((a, b) => (b.availability.availableBeds - a.availability.availableBeds) || ((a.distance_km ?? 99) - (b.distance_km ?? 99)));
    }

    return ok(reply, {
      results,
      count: results.length,
      campus_reference: { name: getSetting('campus_reference_name'), latitude: campusLat, longitude: campusLon },
      service_fee: { amount: getNumber('service_fee_amount'), currency: getSetting('service_fee_currency'), access_days: getNumber('access_period_days') },
    });
  });

  // FR-021 Listing detail page
  app.get('/api/listings/:slug', async (req, reply) => {
    await expireStaleHolds();
    const { slug } = req.params as { slug: string };
    const user = await getSessionUser(extractToken(req));
    const row = await get<any>(`SELECT * FROM hostels WHERE slug = ? AND status = 'live'`, slug);
    if (!row) return fail(reply, 404, 'NOT_FOUND', 'This listing is not available.');
    const campusLat = getNumber('campus_reference_latitude', 5.1154);
    const campusLon = getNumber('campus_reference_longitude', -1.2860);
    const entitlement = await findActiveEntitlement(user?.id ?? null, row.id);
    const detail = await listingPublic(row, !!entitlement, campusLat, campusLon);

    // Room/room-type/bed inventory (FR-049/050/081/082)
    const rooms = await all<any>(
      `SELECT r.id AS room_id, r.label AS room_label, r.floor, rt.id AS room_type_id, rt.name AS room_type,
              rt.capacity_per_room, rt.price_amount, rt.price_basis, rt.deposit_amount, rt.utilities_note
       FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.hostel_id = ? AND rt.is_active = 1 ORDER BY r.label`, row.id);
    detail.room_inventory = [];
    for (const room of rooms) {
      detail.room_inventory.push({
        ...room,
        beds: await all<any>(
          `SELECT id, code, label, bed_type, status FROM beds WHERE room_id = ? ORDER BY
             CASE bed_type WHEN 'bottom_bunk' THEN 1 WHEN 'top_bunk' THEN 2 ELSE 3 END, code`, room.room_id),
      });
    }
    detail.reviews = await all<any>(
      `SELECT rv.id, rv.rating, rv.title, rv.body, rv.manager_reply, rv.published_at, u.full_name AS student_name
       FROM reviews rv JOIN users u ON u.id = rv.student_id
       WHERE rv.hostel_id = ? AND rv.status = 'published' ORDER BY rv.published_at DESC LIMIT 20`, row.id);
    detail.review_summary = await get<any>(
      `SELECT COUNT(*) AS count, ROUND(AVG(rating), 1) AS average FROM reviews WHERE hostel_id = ? AND status = 'published'`, row.id);
    detail.unlock = entitlement ? { unlocked: true, expires_at: entitlement.expires_at } : {
      unlocked: false,
      service_fee: {
        amount: getNumber('service_fee_amount'),
        currency: getSetting('service_fee_currency'),
        access_days: getNumber('access_period_days'),
        unlocks: ['Exact location and map pin', 'Verified manager contact', 'Verified payment account', 'Reserve or Book a bed'],
      },
    };
    return ok(reply, detail);
  });

  // FR-181 Public verification check (no account, no account number revealed)
  app.get('/api/verify', async (req, reply) => {
    const { query } = req.query as { query?: string };
    if (!query) return fail(reply, 422, 'QUERY_REQUIRED', 'Enter a hostel name to check.');
    const q = query.trim();
    const rows = await all<any>(
      `SELECT h.id, h.name, h.community, h.verification_status, h.status, h.manager_id
       FROM hostels h WHERE h.status = 'live' AND (h.name LIKE ? OR h.slug LIKE ?) LIMIT 5`, `%${q}%`, `%${q}%`);
    const results = [];
    for (const h of rows) {
      const manager = await get<any>('SELECT id, full_name, status FROM users WHERE id = ?', h.manager_id);
      const acct = await get<any>(`SELECT status FROM payment_accounts WHERE manager_id = ? AND is_current = 1`, h.manager_id);
      results.push({
        hostel_name: h.name, community: h.community,
        hostel_verified: h.verification_status === 'verified',
        manager_name: manager?.full_name ?? 'Unknown',
        manager_verified: manager?.status === 'active',
        manager_phone: null,
        payment_account_verified: acct?.status === 'verified',
        payment_account_hidden: true,
      });
    }
    return ok(reply, { query: q, results, checked_at: new Date().toISOString() });
  });
}
