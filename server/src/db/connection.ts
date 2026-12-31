import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BaseDriver } from './driver.js';
import { createPostgresDriver } from './postgres.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DB_PATH = process.env.PENDA_DB_PATH || resolve(__dirname, '../../penda.db');

let _driver: BaseDriver | null = null;
let _init: Promise<BaseDriver> | null = null;

// ---------------------------------------------------------------------------
// Async API used across the application
// ---------------------------------------------------------------------------
export async function all<T = any>(sql: string, ...params: any[]): Promise<T[]> {
  return (await driver()).all<T>(sql, params);
}
export async function get<T = any>(sql: string, ...params: any[]): Promise<T | undefined> {
  return (await driver()).get<T>(sql, params);
}
export async function run(sql: string, ...params: any[]): Promise<{ changes: number }> {
  return (await driver()).run(sql, params);
}
export async function insert(sql: string, ...params: any[]): Promise<number> {
  const r = await (await driver()).get<{ id: number }>(`${sql.replace(/;\s*$/, '')} RETURNING id`, params);
  if (!r) throw new Error('Insert did not return an id');
  return Number(r.id);
}
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  return (await driver()).tx(fn);
}
export async function exec(sql: string): Promise<void> {
  return (await driver()).exec(sql);
}

export function currentDialect(): 'sqlite' | 'postgres' {
  return _driver?.dialect ?? (process.env.DATABASE_URL ? 'postgres' : 'sqlite');
}

/** Return the active driver (initialising schema + baseline data once). */
export async function driver(): Promise<BaseDriver> {
  if (_driver) return _driver;
  if (!_init) {
    _init = init().catch(err => { _init = null; throw err; });
  }
  return _init;
}

async function init(): Promise<BaseDriver> {
  // Build and fully prepare the driver in a local first, then publish it to
  // _driver only once seeding has succeeded. Publishing earlier would let a
  // failed seed leave a half-initialised driver behind, and every later
  // request would short-circuit on `if (_driver) return _driver` and never
  // re-run the baseline seed.
  let d: BaseDriver;
  if (process.env.DATABASE_URL) {
    d = await createPostgresDriver(process.env.DATABASE_URL, {
      ssl: process.env.PENDA_PG_NO_SSL === 'true' ? false : true,
      max: Number(process.env.PENDA_PG_POOL_MAX || 5),
    });
    try {
      // In production the schema is applied by the migration files in src/migrations
      // (applied once via the Supabase migration runner). Auto-migration stays
      // opt-in so a serverless cold start never issues 37 DDL statements.
      if (process.env.PENDA_AUTO_MIGRATE === 'true') await ensureSchemaPostgres(d);
      await seedBaseline(d);
    } catch (err) {
      await d.close().catch(() => {});
      throw err;
    }
  } else {
    if (process.env.VERCEL) {
      throw new Error('DATABASE_URL is not configured. Set DATABASE_URL to the Supabase Postgres connection string for this deployment.');
    }
    // SQLite is only for local development / self-hosting — loaded with a
    // non-literal specifier so the serverless bundle never includes node:sqlite.
    const [sqliteMod, dialectMod] = await Promise.all([
      import('./sqlite.js' + ''),
      import('./pgdialect.js' + ''),
    ]);
    const { SqliteDriver } = sqliteMod as typeof import('./sqlite.js');
    const { loadSqliteSchema } = dialectMod as typeof import('./pgdialect.js');
    d = new SqliteDriver(DB_PATH);
    await d.exec(loadSqliteSchema());
    await seedBaseline(d);
  }
  _driver = d;
  return d;
}

/** Install the PostgreSQL schema derived from schema.sql (idempotent). */
export async function ensureSchemaPostgres(d: BaseDriver) {
  const { schemaToPg, loadSqliteSchema } = await import('./pgdialect.js');
  const statements = schemaToPg(loadSqliteSchema());
  for (const stmt of statements) {
    // Postgres uses SERIAL (integer) for ids; every statement is IF NOT EXISTS.
    await d.exec(`${stmt};`).catch((err: any) => {
      // Tolerate a concurrency race on first boot in serverless.
      if (!/already exists/i.test(String(err?.message))) throw err;
    });
  }
}

/** For tests: install a pre-built driver (initialises schema + baseline). */
export async function setDriverForTests(d: BaseDriver): Promise<void> {
  _driver = d;
  _init = Promise.resolve(d);
  await seedBaseline(d);
}

export async function closeDb(): Promise<void> {
  if (_driver) { await _driver.close(); }
  _driver = null;
  _init = null;
}

// ---------------------------------------------------------------------------
// Baseline seed: settings, master data, permission catalogue.
// Idempotent — safe on every boot. All values are administrator-configurable
// (FR-164: no hard-coded durations anywhere in application logic).
// ---------------------------------------------------------------------------
export const DEFAULT_SETTINGS: Array<[string, string, string, string, string, string]> = [
  ['service_fee_amount', '5.00', 'number', 'service_fee', 'Service fee (GHS)', 'PENDA service fee charged once per listing unlock. Accommodation money is never collected.'],
  ['service_fee_currency', 'GHS', 'string', 'service_fee', 'Currency', 'Currency of the PENDA service fee.'],
  ['access_period_days', '30', 'number', 'service_fee', 'Access period (days)', 'How long an unlock gives access to exact location and verified manager contact.'],
  ['payment_provider', 'simulated', 'string', 'service_fee', 'Fee payment provider', 'Provider used to collect PENDA service fees only (simulated | paystack).'],
  ['unlock_limit_per_period', '10', 'number', 'security', 'Unlock limit per period', 'Maximum listings one account may unlock in the configured period (FR-182).'],
  ['unlock_limit_period_days', '7', 'number', 'security', 'Unlock limit period (days)', 'Window for the unlock limit.'],
  ['default_payment_window_hours', '48', 'number', 'booking', 'Default payment window (hours)', 'Default time a selected bed is held for direct payment to the manager (FR-153).'],
  ['hold_limit_active', '3', 'number', 'booking', 'Maximum active holds', 'Maximum simultaneous active holds per account (D-26).'],
  ['listing_validity_days', '90', 'number', 'listing', 'Listing validity (days)', 'Days a live listing stays valid before re-confirmation (FR-141).'],
  ['availability_cadence_days', '7', 'number', 'listing', 'Availability confirmation cadence (days)', 'How often managers must confirm availability (D-25).'],
  ['reminder_interval_hours', '12', 'number', 'booking', 'Reminder interval (hours)', 'Reminder cadence before a payment deadline.'],
  ['sleeping_account_days', '90', 'number', 'accounts', 'Sleeping account period (days)', 'Inactivity before an account becomes sleeping.'],
  ['renewal_window_days', '30', 'number', 'booking', 'Renewal window (days)', 'Days before the end of a stay during which FR-176 renewal is open.'],
  ['listing_stale_days', '14', 'number', 'listing', 'Stale listing cadence (days)', 'Days without confirmation before a listing is flagged stale.'],
  ['campus_reference_name', 'UCC Main Entrance', 'string', 'location', 'Campus reference point', 'Named campus reference used for indicative distance (D-13).'],
  ['campus_reference_latitude', '5.1154', 'number', 'location', 'Campus latitude', 'Latitude of the campus reference point.'],
  ['campus_reference_longitude', '-1.2860', 'number', 'location', 'Campus longitude', 'Longitude of the campus reference point.'],
  ['terms_version', '1.0', 'string', 'legal', 'Terms version', 'Current version of the booking terms and conditions.'],
  ['official_channels', JSON.stringify(['PENDA app', 'penda.ucc.gh', 'support@penda.ucc.gh']), 'json', 'security', 'Official channels', 'The single official set of PENDA channels (FR-180).'],
  ['publish_reviews_requires_completed_stay', 'false', 'boolean', 'booking', 'Reviews require completed stay', 'Whether reviews require a Completed booking.'],
  // AI assistant (optional; admin switch + visible limits)
  ['ai_assistant_enabled', 'true', 'boolean', 'ai', 'AI assistant enabled', 'Show the PENDA assistant to students. It is grounded in listing data and can never transact or reveal contact details.'],
  ['ai_daily_message_limit', '40', 'number', 'ai', 'AI messages per user per day', 'Fair-use cap on assistant messages per account per day.'],
  ['ai_provider', 'local', 'string', 'ai', 'AI provider', 'local (built-in grounded engine) | openai-compatible (set AI_API_KEY, AI_BASE_URL, AI_MODEL).'],
];

export const FACILITIES: Array<[string, string, string]> = [
  ['Wi-Fi', 'utilities', 'wifi'], ['Water supply', 'utilities', 'droplet'], ['Electricity (prepaid)', 'utilities', 'bolt'],
  ['Air conditioning', 'comfort', 'snowflake'], ['Fan', 'comfort', 'fan'], ['Study desk', 'study', 'desk'],
  ['Reading room', 'study', 'book'], ['Wardrobe', 'comfort', 'wardrobe'], ['Kitchen', 'shared', 'kitchen'],
  ['Shared bathroom', 'shared', 'bath'], ['Private bathroom', 'comfort', 'bath'], ['Laundry area', 'shared', 'wash'],
  ['24-hour security', 'safety', 'shield'], ['CCTV', 'safety', 'camera'], ['Fire extinguisher', 'safety', 'fire'],
  ['Standby generator', 'utilities', 'generator'], ['Water storage (poly tank)', 'utilities', 'tank'],
  ['Parking', 'general', 'car'], ['Accessible entrance', 'accessibility', 'access'], ['Ground-floor room', 'accessibility', 'stairs'],
  ['Quiet hours policy', 'safety', 'moon'], ['Warden on site', 'safety', 'user-check'], ['Caretaker on site', 'safety', 'key'],
  ['Pest control', 'safety', 'bug'], ['Gated compound', 'safety', 'gate'],
];

export const COMMUNITIES: Array<{ name: string; aliases: string[] }> = [
  { name: 'Kwaprow', aliases: ['kwaprow', 'kwapra', 'kwaproe'] },
  { name: 'Amamoma', aliases: ['amamoma', 'amoma', 'amamuma'] },
  { name: 'Apewosika', aliases: ['apewosika', 'apewosica', 'apewosikaa'] },
  { name: 'Ayensu', aliases: ['ayensu', 'ayensoo'] },
  { name: 'Kokoado', aliases: ['kokoado', 'kokoedo'] },
  { name: 'Akotokyir', aliases: ['akotokyir', 'akotokye', 'akotokyire'] },
  { name: 'Amisano', aliases: ['amisano'] },
  { name: 'Essuekyir', aliases: ['essuekyir', 'esuekyir', 'essuekyire'] },
  { name: 'Nkanfoa', aliases: ['nkanfoa', 'nkanfua'] },
  { name: 'Ola', aliases: ['ola', 'ola estates'] },
  { name: 'Pedu', aliases: ['pedu'] },
  { name: 'Duakor', aliases: ['duakor', 'dwakor'] },
  { name: 'Adisadel', aliases: ['adisadel'] },
  { name: 'Bakaano', aliases: ['bakaano', 'bakanu'] },
  { name: 'Tantri', aliases: ['tantri', 'tantre'] },
];

export const STAFF_PERMISSIONS: Array<[string, string, string]> = [
  ['verification_review', 'Verification review', 'Review identity, authority and student verification requests.'],
  ['listing_moderation', 'Listing moderation', 'Approve, reject, pause or reinstate listings.'],
  ['case_handling', 'Case handling', 'Manage support cases, reports and disputes.'],
  ['payment_account_review', 'Payment account review', 'Verify manager payment accounts (dual control).'],
  ['user_management', 'User lists', 'View and manage student and manager accounts.'],
  ['reports', 'Reports', 'View operational reports and export data.'],
  ['settings', 'Settings', 'Change platform settings (service fee, windows, durations).'],
  ['impersonation', 'Impersonation monitoring', 'Record cloned listings and takedown requests.'],
];

async function seedBaseline(d: BaseDriver) {
  // Fast path for warm databases (serverless cold starts): baseline rows are
  // written once, and every statement below is ON CONFLICT DO NOTHING anyway.
  const hasBaseline = await d.get<{ x: number }>('SELECT 1 AS x FROM settings LIMIT 1');
  if (hasBaseline) return;
  for (const s of DEFAULT_SETTINGS) {
    await d.run(
      `INSERT INTO settings (key, value, value_type, category, label, description)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      s,
    );
  }
  for (const f of FACILITIES) {
    await d.run('INSERT INTO facilities (name, category, icon) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', f);
  }
  for (const c of COMMUNITIES) {
    await d.run('INSERT INTO communities (name, aliases) VALUES (?, ?) ON CONFLICT DO NOTHING', [c.name, JSON.stringify(c.aliases)]);
  }
  await d.run(
    `INSERT INTO institutions (name, short_name, latitude, longitude, reference_point)
     VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    ['University of Cape Coast', 'UCC', 5.1154, -1.2860, 'UCC Main Entrance'],
  );
  for (const p of STAFF_PERMISSIONS) {
    await d.run('INSERT INTO staff_permissions (key, label, description) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', p);
  }
}
