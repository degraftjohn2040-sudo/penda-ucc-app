import { closeDb, get, insert, run, tx, all } from './connection.js';
import { hashPassword } from '../lib/security.js';

/**
 * Seeds the PENDA pilot dataset (UCC, Cape Coast).
 * Idempotent: if a user with the seed phone exists, the seed is skipped.
 * Demo credentials (documented in README):
 *   Chief administrator  : 0240000001 / Penda#Chief1
 *   Administrator        : 0240000002 / Penda#Admin1
 *   Verification officer : 0240000003 / Penda#Officer1
 *   Hostel manager       : 0240000010 / Penda#Manager1
 *   Hostel manager 2     : 0240000011 / Penda#Manager2
 *   Student              : 0240000020 / Penda#Student1
 */
export async function seed() {
  if (await get('SELECT id FROM users WHERE phone = ?', '0240000001')) {
    console.log('Seed already present — skipping.');
    return;
  }

  await tx(async () => {
    // --- Staff ---------------------------------------------------------
    const chiefId = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, is_chief, two_factor_enabled, passkey_required)
       VALUES ('chief_admin', 'Dr. Nana Adjei', '0240000001', 'chief@penda.ucc.gh', ?, 'active', 1, 1, 1)`,
      hashPassword('Penda#Chief1'));
    const adminId = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, two_factor_enabled, added_by, permissions)
       VALUES ('admin', 'Efua Mensah', '0240000002', 'admin@penda.ucc.gh', ?, 'active', 1, ?, ?)`,
      hashPassword('Penda#Admin1'), chiefId,
      JSON.stringify(['verification_review', 'listing_moderation', 'case_handling', 'payment_account_review', 'user_management', 'reports', 'settings', 'impersonation']));
    const officerId = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, two_factor_enabled, added_by, permissions)
       VALUES ('verification_officer', 'Kwesi Ofori', '0240000003', 'officer@penda.ucc.gh', ?, 'active', 1, ?, ?)`,
      hashPassword('Penda#Officer1'), chiefId,
      JSON.stringify(['verification_review', 'payment_account_review']));
    // Sealed break-glass chief account (FR-179) — disabled by default.
    await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, is_chief, is_break_glass, two_factor_enabled, passkey_required)
       VALUES ('chief_admin', 'Break-glass recovery', '0240000009', 'breakglass@penda.ucc.gh', ?, 'suspended', 1, 1, 1, 1)`,
      hashPassword('Penda#BreakGlass1'));

    // --- Managers ------------------------------------------------------
    const manager1 = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, two_factor_enabled)
       VALUES ('manager', 'Ama Boateng', '0240000010', 'ama@boatslodge.gh', ?, 'active', 1)`, hashPassword('Penda#Manager1'));
    const manager2 = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, two_factor_enabled)
       VALUES ('manager', 'Kojo Asante', '0240000011', 'kojo@asantehostel.gh', ?, 'active', 1)`, hashPassword('Penda#Manager2'));
    const manager3 = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, two_factor_enabled)
       VALUES ('manager', 'Adwoa Owusu', '0240000012', 'adwoa@owusuresidence.gh', ?, 'active', 1)`, hashPassword('Penda#Manager3'));

    // --- Students ------------------------------------------------------
    const student1 = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, student_index, student_status, student_verified, student_verified_method)
       VALUES ('student', 'Esi Nyarko', '0240000020', 'esi@stu.ucc.edu.gh', ?, 'active', 'UCC/CS/2023/1042', 'verified', 1, 'document_review')`,
      hashPassword('Penda#Student1'));
    const student2 = await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, student_index, student_status)
       VALUES ('student', 'Kofi Amankwah', '0240000021', 'kofi@stu.ucc.edu.gh', ?, 'active', 'UCC/BS/2023/2210', 'pending')`,
      hashPassword('Penda#Student2'));
    await insert(
      `INSERT INTO users (role, full_name, phone, email, password_hash, status, student_index, student_status)
       VALUES ('student', 'Ama Serwaa', '0240000022', 'serwaa@stu.ucc.edu.gh', ?, 'active', 'UCC/BA/2024/0891', 'unverified')`,
      hashPassword('Penda#Student3'));

    // --- Approved manager identity (so listings can be live) -----------
    for (const m of [manager1, manager2, manager3]) {
      await insert(`INSERT INTO verification_requests (user_id, type, status, reviewed_by, reviewed_at, reason, face_match_score)
              VALUES (?, 'manager_identity', 'approved', ?, datetime('now'), 'Ghana Card matches manager and selfie; authority declared.', 0.94)`, m, officerId);
    }

    // --- Verified manager payment accounts -----------------------------
    const payAcct1 = await insert(
      `INSERT INTO payment_accounts (manager_id, provider_type, account_name, account_number, bank_name, branch, status, verified_by, verified_at)
       VALUES (?, 'momo', 'Ama Boateng', '0244001234', 'MTN Mobile Money', '', 'verified', ?, datetime('now'))`, manager1, officerId);
    await insert(
      `INSERT INTO payment_accounts (manager_id, provider_type, account_name, account_number, bank_name, branch, status, verified_by, verified_at)
       VALUES (?, 'bank', 'Kojo Asante', '1034567890123', 'GCB Bank', 'Cape Coast', 'verified', ?, datetime('now'))`, manager2, officerId);
    await insert(
      `INSERT INTO payment_accounts (manager_id, provider_type, account_name, account_number, bank_name, branch, status)
       VALUES (?, 'momo', 'Adwoa Owusu', '0209001122', 'Vodafone Cash', '', 'pending')`, manager3);

    // --- Facilities lookup ---------------------------------------------
    const facIdByName = new Map<string, number>();
    for (const f of await all<any>('SELECT id, name FROM facilities')) facIdByName.set(f.name, f.id);

    // --- Hostels -------------------------------------------------------
    interface HostelSeed {
      manager: number; name: string; community: string; type: 'standard_hostel' | 'homestel';
      lat: number; lon: number; address: string; digital: string; description: string;
      facilities: string[]; roomTypes: Array<{ name: string; cap: number; price: number; basis: string; deposit: number; rooms: Array<{ label: string; beds: string[] }> }>;
      verified: boolean; status: string; rules?: string; caretaker?: [string, string]; safety?: Record<string, string | boolean>;
    }
    const hostels: HostelSeed[] = [
      {
        manager: manager1, name: 'Boatengs Lodge', community: 'Kwaprow', type: 'standard_hostel',
        lat: 5.1196, lon: -1.2889, address: '12 Kwaprow Road, Cape Coast', digital: 'CC-KW-012',
        description: 'A calm, well-kept hostel a short walk from the UCC main gate. Reliable water and prepaid electricity, with a resident caretaker who keeps the compound clean and secure.',
        facilities: ['Wi-Fi', 'Water supply', 'Electricity (prepaid)', 'Study desk', 'Wardrobe', 'Shared bathroom', '24-hour security', 'Gated compound', 'Standby generator', 'Water storage (poly tank)'],
        verified: true, status: 'live', caretaker: ['Mr. Yaw Adu', '0245001122'],
        safety: { fire_extinguisher: true, cctv: true, gated: true, warden: false, pest_control: true },
        roomTypes: [
          { name: '4-in-1 Shared Room', cap: 4, price: 3200, basis: 'academic_year', deposit: 300, rooms: [
            { label: 'A1', beds: ['Top bunk', 'Bottom bunk', 'Top bunk', 'Bottom bunk'] },
            { label: 'A2', beds: ['Top bunk', 'Bottom bunk', 'Top bunk', 'Bottom bunk'] },
          ] },
          { name: '2-in-1 Shared Room', cap: 2, price: 4200, basis: 'academic_year', deposit: 300, rooms: [
            { label: 'B1', beds: ['Top bunk', 'Bottom bunk'] },
            { label: 'B2', beds: ['Top bunk', 'Bottom bunk'] },
          ] },
          { name: 'Single Room', cap: 1, price: 6000, basis: 'academic_year', deposit: 500, rooms: [
            { label: 'C1', beds: ['Single bed'] },
            { label: 'C2', beds: ['Single bed'] },
          ] },
        ],
      },
      {
        manager: manager2, name: 'Asante Hostel', community: 'Amamoma', type: 'standard_hostel',
        lat: 5.1238, lon: -1.2924, address: 'Amamoma Junction, Cape Coast', digital: 'CC-AM-047',
        description: 'Spacious rooms with air conditioning and a reading room. Popular with final-year students who want quiet study space near campus.',
        facilities: ['Wi-Fi', 'Water supply', 'Electricity (prepaid)', 'Air conditioning', 'Fan', 'Study desk', 'Reading room', 'Wardrobe', 'Private bathroom', '24-hour security', 'CCTV', 'Standby generator'],
        verified: true, status: 'live', caretaker: ['Madam Akosua', '0245002233'],
        safety: { fire_extinguisher: true, cctv: true, gated: true, warden: true, pest_control: true },
        roomTypes: [
          { name: 'Single Room (air-conditioned)', cap: 1, price: 7000, basis: 'academic_year', deposit: 600, rooms: [
            { label: 'D1', beds: ['Single bed'] }, { label: 'D2', beds: ['Single bed'] },
          ] },
          { name: '2-in-1 Shared Room', cap: 2, price: 4800, basis: 'academic_year', deposit: 400, rooms: [
            { label: 'E1', beds: ['Top bunk', 'Bottom bunk'] }, { label: 'E2', beds: ['Top bunk', 'Bottom bunk'] },
          ] },
          { name: '3-in-1 Shared Room', cap: 3, price: 3900, basis: 'academic_year', deposit: 350, rooms: [
            { label: 'F1', beds: ['Single bed', 'Top bunk', 'Bottom bunk'] },
          ] },
        ],
      },
      {
        manager: manager1, name: 'Boatengs Annex', community: 'Kwaprow', type: 'homestel',
        lat: 5.1182, lon: -1.2874, address: '9 Kwaprow Lane, Cape Coast', digital: 'CC-KW-019',
        description: 'A homely family-run residence in Kwaprow with shared kitchen, quiet hours and a warm community feel. Ideal for first-year students settling in.',
        facilities: ['Wi-Fi', 'Water supply', 'Electricity (prepaid)', 'Study desk', 'Wardrobe', 'Kitchen', 'Shared bathroom', 'Laundry area', 'Fan', 'Quiet hours policy'],
        verified: true, status: 'live', caretaker: ['Mr. Yaw Adu', '0245001122'],
        safety: { fire_extinguisher: true, cctv: false, gated: true, warden: false, pest_control: true },
        roomTypes: [
          { name: '2-in-1 Homestel Room', cap: 2, price: 2900, basis: 'academic_year', deposit: 250, rooms: [
            { label: 'G1', beds: ['Top bunk', 'Bottom bunk'] }, { label: 'G2', beds: ['Top bunk', 'Bottom bunk'] },
          ] },
          { name: 'Single Homestel Room', cap: 1, price: 4600, basis: 'academic_year', deposit: 350, rooms: [
            { label: 'H1', beds: ['Single bed'] },
          ] },
        ],
      },
      {
        manager: manager2, name: 'Oasis Student Residence', community: 'Apewosika', type: 'standard_hostel',
        lat: 5.1160, lon: -1.2835, address: 'Apewosika Road, Cape Coast', digital: 'CC-AP-101',
        description: 'Modern residence with private bathrooms, laundry area and gated compound. Close to the UCC science campus.',
        facilities: ['Wi-Fi', 'Water supply', 'Electricity (prepaid)', 'Fan', 'Study desk', 'Wardrobe', 'Private bathroom', 'Laundry area', 'Gated compound', 'Water storage (poly tank)'],
        verified: true, status: 'live',
        safety: { fire_extinguisher: true, cctv: true, gated: true, warden: false, pest_control: true },
        roomTypes: [
          { name: '2-in-1 Shared Room', cap: 2, price: 4500, basis: 'academic_year', deposit: 400, rooms: [
            { label: 'J1', beds: ['Top bunk', 'Bottom bunk'] }, { label: 'J2', beds: ['Top bunk', 'Bottom bunk'] },
          ] },
          { name: 'Double Room (private)', cap: 2, price: 5200, basis: 'academic_year', deposit: 450, rooms: [
            { label: 'K1', beds: ['Single bed', 'Single bed'] },
          ] },
        ],
      },
      {
        manager: manager3, name: 'Owusu Homestel', community: 'Kokoado', type: 'homestel',
        lat: 5.1256, lon: -1.2802, address: 'Kokoado Main Street, Cape Coast', digital: 'CC-KO-008',
        description: 'Family home converted for students, with kitchen access and a quiet yard. Payments pending verification while the owner completes checks.',
        facilities: ['Water supply', 'Electricity (prepaid)', 'Study desk', 'Wardrobe', 'Kitchen', 'Shared bathroom', 'Fan'],
        verified: true, status: 'live',
        safety: { fire_extinguisher: false, cctv: false, gated: false, warden: false, pest_control: false },
        roomTypes: [
          { name: '3-in-1 Homestel Room', cap: 3, price: 2400, basis: 'academic_year', deposit: 200, rooms: [
            { label: 'M1', beds: ['Top bunk', 'Bottom bunk', 'Single bed'] },
          ] },
        ],
      },
      {
        manager: manager3, name: 'Draft View Hostel', community: 'Amisano', type: 'standard_hostel',
        lat: 5.1289, lon: -1.2951, address: 'Amisano Road, Cape Coast', digital: 'CC-AM-221',
        description: 'A new hostel still in setup — awaiting verification and photos.',
        facilities: ['Water supply', 'Electricity (prepaid)'],
        verified: false, status: 'pending_review',
        roomTypes: [
          { name: '2-in-1 Shared Room', cap: 2, price: 3400, basis: 'academic_year', deposit: 300, rooms: [
            { label: 'N1', beds: ['Top bunk', 'Bottom bunk'] },
          ] },
        ],
      },
    ];

    for (const hs of hostels) {
      const slug = hs.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const hostelId = await insert(
        `INSERT INTO hostels (manager_id, name, slug, description, accommodation_type, community, address, digital_address,
           latitude, longitude, rules, caretaker_name, caretaker_phone, status, verification_status, has_authority,
           safety_checklist, published_at, verified_at, last_confirmed_at, validity_expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, datetime('now'), datetime('now'), datetime('now', '+90 days'))`,
        hs.manager, hs.name, slug, hs.description, hs.type, hs.community, hs.address, hs.digital,
        hs.lat, hs.lon, hs.rules ?? 'Quiet hours after 9:00 pm. No pets. Keep the compound clean.',
        hs.caretaker?.[0] ?? null, hs.caretaker?.[1] ?? null,
        hs.status, hs.verified ? 'verified' : 'pending', JSON.stringify(hs.safety ?? {}),
        hs.status === 'live' ? new Date().toISOString() : null);
      for (const fname of hs.facilities) {
        const fid = facIdByName.get(fname);
        if (fid) await run('INSERT OR IGNORE INTO hostel_facilities (hostel_id, facility_id) VALUES (?, ?)', hostelId, fid);
      }
      let totalBeds = 0;
      for (const rt of hs.roomTypes) {
        const rtId = await insert(
          `INSERT INTO room_types (hostel_id, name, capacity_per_room, price_amount, price_basis, deposit_amount, utilities_note)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          hostelId, rt.name, rt.cap, rt.price, rt.basis, rt.deposit,
          'Prepaid electricity; water included in rent.');
        for (const room of rt.rooms) {
          const roomId = await insert('INSERT INTO rooms (hostel_id, room_type_id, label) VALUES (?, ?, ?)', hostelId, rtId, room.label);
          for (let i = 0; i < room.beds.length; i++) {
            const bedLabel = room.beds[i];
            const bedType = /top/i.test(bedLabel) ? 'top_bunk' : /bottom/i.test(bedLabel) ? 'bottom_bunk' : 'single';
            const code = `${hs.name.slice(0, 3).toUpperCase()}-${room.label}-${i + 1}`;
            await insert('INSERT INTO beds (hostel_id, room_id, code, label, bed_type) VALUES (?, ?, ?, ?, ?)', hostelId, roomId, code, bedLabel, bedType);
            totalBeds++;
          }
        }
      }
      await run('UPDATE hostels SET total_capacity = ? WHERE id = ?', totalBeds, hostelId);
    }

    // --- Published reviews ---------------------------------------------
    const firstHostel = await get<any>(`SELECT id FROM hostels WHERE name = 'Boatengs Lodge'`);
    const secondHostel = await get<any>(`SELECT id FROM hostels WHERE name = 'Asante Hostel'`);
    if (firstHostel) {
      await insert(`INSERT INTO reviews (hostel_id, student_id, rating, title, body, status, published_at) VALUES (?, ?, 5, 'Clean and very secure', 'The compound is always clean and the caretaker is friendly. Water never ran out during my stay.', 'published', datetime('now'))`, firstHostel.id, student1);
      await insert(`INSERT INTO reviews (hostel_id, student_id, rating, title, body, status, published_at) VALUES (?, ?, 4, 'Great value near campus', 'Short walk to the main gate and the rooms are comfortable. Wi-Fi works well at night.', 'published', datetime('now'))`, firstHostel.id, student2);
    }
    if (secondHostel) {
      await insert(`INSERT INTO reviews (hostel_id, student_id, rating, title, body, status, published_at) VALUES (?, ?, 5, 'Quiet for final year', 'The reading room made a real difference for my revision. Air conditioning is a bonus.', 'published', datetime('now'))`, secondHostel.id, student1);
    }

    // --- One seeded active booking for the manager register ------------
    if (firstHostel) {
      const bed = await get<any>(`SELECT * FROM beds WHERE hostel_id = ? AND status = 'available' LIMIT 1`, firstHostel.id);
      const room = bed ? await get<any>('SELECT * FROM rooms WHERE id = ?', bed.room_id) : null;
      if (bed && room) {
        await insert(`UPDATE beds SET status = 'reserved' WHERE id = ?`, bed.id);
        const ref = 'PENDA-BKG-DEMO01';
        const bookingId = await insert(
          `INSERT INTO bookings (reference, hostel_id, room_id, room_type_id, bed_id, booking_type, status,
             booker_user_id, occupant_name, occupant_phone, occupant_index, price_amount, deposit_amount,
             amount_paid_declared, balance_declared, terms_accepted_at, terms_version, confirmed_at)
           VALUES (?, ?, ?, ?, ?, 'booking', 'Booking Confirmed', ?, 'Kofi Amankwah', '0240000021', 'UCC/BS/2023/2210', 4200, 300, 2000, 2200, datetime('now'), '1.0', datetime('now'))`,
          ref, firstHostel.id, room.id, room.room_type_id, bed.id, student2);
        await insert(`INSERT INTO booking_events (booking_id, to_status, action, actor_id, actor_role, note) VALUES (?, 'Booking Confirmed', 'seeded', ?, 'manager', 'Seeded demo booking')`, bookingId, manager1);
      }
    }

    // --- Audit trail ---------------------------------------------------
    await insert(`INSERT INTO audit_log (actor_id, actor_role, action, entity_type, summary) VALUES (?, 'chief_admin', 'system.seeded', 'system', 'Pilot dataset seeded')`, chiefId);
  });

  console.log('PENDA pilot data seeded.');
}

const isMain = process.argv[1]?.endsWith('seed.ts');
if (isMain) { await seed(); await closeDb(); }
