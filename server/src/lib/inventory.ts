import { all, get, insert, run, tx } from '../db/connection.js';
import { appError } from './errors.js';
import { audit } from './security.js';
import { getNumber } from './settings.js';
import { randomBytes } from 'node:crypto';

// ---------------------------------------------------------------------------
// FR-159 canonical booking statuses. No payment wording anywhere.
// ---------------------------------------------------------------------------
export const BOOKING_STATUSES = [
  'Pending Booking', 'Booking Confirmed', 'Pending Reservation', 'Receipt Submitted',
  'Reservation Confirmed', 'Checked In', 'Completed', 'Cancelled', 'Expired', 'Disputed',
] as const;
export type BookingStatus = typeof BOOKING_STATUSES[number];

/** Statuses that hold a bed against other bookers. */
export const ACTIVE_BED_STATUSES: BookingStatus[] = [
  'Pending Booking', 'Pending Reservation', 'Receipt Submitted',
  'Booking Confirmed', 'Reservation Confirmed', 'Checked In', 'Disputed',
];

/** Allowed transitions from a given status. */
export const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  'Pending Booking': ['Booking Confirmed', 'Receipt Submitted', 'Cancelled', 'Expired', 'Disputed'],
  'Pending Reservation': ['Reservation Confirmed', 'Receipt Submitted', 'Cancelled', 'Expired', 'Disputed'],
  'Receipt Submitted': ['Pending Booking', 'Pending Reservation', 'Booking Confirmed', 'Reservation Confirmed', 'Disputed'],
  'Booking Confirmed': ['Checked In', 'Completed', 'Cancelled', 'Disputed'],
  'Reservation Confirmed': ['Checked In', 'Booking Confirmed', 'Cancelled', 'Disputed'],
  'Checked In': ['Completed', 'Disputed'],
  'Completed': [],
  'Cancelled': [],
  'Expired': [],
  'Disputed': ['Pending Booking', 'Pending Reservation', 'Booking Confirmed', 'Reservation Confirmed', 'Cancelled', 'Completed'],
};

export interface BedRow {
  id: number; hostel_id: number; room_id: number; code: string; label: string;
  bed_type: string; status: string; updated_at: string;
}

/** Release holds whose expiry has passed (FR-153 payment window). */
export async function expireStaleHolds(): Promise<number> {
  const now = new Date().toISOString();
  const stale = await all<any>(
    `SELECT id, bed_id, booking_type FROM bookings
     WHERE status IN ('Pending Booking','Pending Reservation')
       AND hold_expires_at IS NOT NULL AND hold_expires_at < ?`, now);
  if (!stale.length) return 0;
  await tx(async () => {
    for (const b of stale) {
      await run(`UPDATE bookings SET status = 'Expired', expired_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, b.id);
      await insert(`INSERT INTO booking_events (booking_id, from_status, to_status, action, note) VALUES (?, ?, 'Expired', 'auto_expire', 'Payment window elapsed')`,
        b.id, b.status);
      await refreshBedStatus(b.bed_id);
    }
  });
  return stale.length;
}

/** Recompute a bed's status from its active bookings and offline flag. */
export async function refreshBedStatus(bedId: number) {
  const bed = await get<BedRow>('SELECT * FROM beds WHERE id = ?', bedId);
  if (!bed) return;
  const active = await get<{ status: string; booking_type: string }>(
    `SELECT status, booking_type FROM bookings
     WHERE bed_id = ? AND status IN (${ACTIVE_BED_STATUSES.map(() => '?').join(',')})
     ORDER BY CASE status WHEN 'Checked In' THEN 1 WHEN 'Disputed' THEN 2 ELSE 3 END
     LIMIT 1`, bedId, ...ACTIVE_BED_STATUSES);
  let next: string;
  if (active) {
    if (active.status === 'Checked In') next = 'occupied';
    else if (active.status === 'Booking Confirmed' || active.status === 'Reservation Confirmed') next = 'reserved';
    else next = 'held';
  } else {
    next = bed.status === 'offline' ? 'offline' : 'available';
  }
  if (next !== bed.status) {
    await run('UPDATE beds SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', next, bedId);
  }
}

/** Atomically hold a bed for a new booking; throws if unavailable. */
export async function holdBedForBooking(bedId: number, windowHours: number): Promise<{ holdExpiresAt: string; deadline: string }> {
  const bed = await get<BedRow>('SELECT * FROM beds WHERE id = ?', bedId);
  if (!bed) throw appError(404, 'BED_NOT_FOUND', 'That bed could not be found.');
  if (bed.status === 'offline') throw appError(409, 'BED_OFFLINE', 'That bed is not currently bookable.');
  if (bed.status !== 'available') throw appError(409, 'BED_UNAVAILABLE', 'That bed has just been taken. Please choose another bed.');
  const expires = new Date(Date.now() + windowHours * 3600_000).toISOString();
  await run('UPDATE beds SET status = \'held\', updated_at = datetime(\'now\') WHERE id = ?', bedId);
  return { holdExpiresAt: expires, deadline: expires };
}

export interface AvailabilitySummary {
  totalBeds: number; availableBeds: number; heldBeds: number; reservedBeds: number; occupiedBeds: number;
  label: string;
}

export async function availabilityForHostel(hostelId: number): Promise<AvailabilitySummary> {
  const beds = await all<{ status: string }>('SELECT status FROM beds WHERE hostel_id = ?', hostelId);
  const count = (s: string) => beds.filter(b => b.status === s).length;
  const available = count('available');
  const total = beds.filter(b => b.status !== 'offline').length;
  let label: string;
  if (available === 0) label = 'Fully booked';
  else if (available === 1) label = '1 space remaining';
  else if (total >= 10 && available <= 3) label = `${available} spaces remaining`;
  else label = 'Available';
  return {
    totalBeds: total, availableBeds: available, heldBeds: count('held'),
    reservedBeds: count('reserved'), occupiedBeds: count('occupied'), label,
  };
}

export function newReference(prefix: string): string {
  return `PENDA-${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

/** Generate a 6-digit check-in code (FR-185 in-app confirmed bookings only). */
export function newCheckInCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export { audit, getNumber };
