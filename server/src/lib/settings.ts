import { all, get, run, driver } from '../db/connection.js';

/**
 * Typed access to administrator-configurable settings (FR-164).
 *
 * Reads are served from an in-memory cache that is loaded once when the
 * database initialises and refreshed whenever a setting changes. This keeps
 * settings access synchronous for callers while remaining database-backed and
 * fully auditable (settings_history).
 */
const cache = new Map<string, string>();
let loaded = false;

export async function refreshSettingsCache(): Promise<void> {
  const rows = await all<{ key: string; value: string }>('SELECT key, value FROM settings');
  cache.clear();
  for (const r of rows) cache.set(r.key, r.value);
  loaded = true;
}

export async function ensureSettingsLoaded(): Promise<void> {
  if (!loaded) await refreshSettingsCache();
}

export function getSetting(key: string, fallback?: string): string {
  const v = cache.get(key);
  if (v === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Unknown setting: ${key}`);
  }
  return v;
}

export function getNumber(key: string, fallback?: number): number {
  const raw = getSetting(key, fallback !== undefined ? String(fallback) : undefined);
  const n = Number(raw);
  return Number.isFinite(n) ? n : (fallback ?? 0);
}

export function getBool(key: string, fallback = false): boolean {
  const raw = getSetting(key, String(fallback));
  return raw === 'true' || raw === '1';
}

export function getJson<T>(key: string, fallback: T): T {
  try { return JSON.parse(getSetting(key, JSON.stringify(fallback))) as T; }
  catch { return fallback; }
}

export interface SettingRow {
  key: string; value: string; value_type: string; category: string;
  label: string; description: string | null; updated_at: string;
}

export async function listSettings(category?: string): Promise<SettingRow[]> {
  if (category) return all<SettingRow>('SELECT * FROM settings WHERE category = ? ORDER BY key', category);
  return all<SettingRow>('SELECT * FROM settings ORDER BY category, key');
}

export async function updateSetting(key: string, value: string, actorId: number, reason?: string) {
  const old = await get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  if (!old) throw new Error(`Unknown setting: ${key}`);
  await run('UPDATE settings SET value = ?, updated_at = datetime(\'now\'), updated_by = ? WHERE key = ?', value, actorId, key);
  await run('INSERT INTO settings_history (key, old_value, new_value, changed_by, reason) VALUES (?, ?, ?, ?, ?)',
    key, old.value, value, actorId, reason ?? null);
  cache.set(key, value);
  return old.value;
}

export async function settingsHistory(key?: string) {
  if (key) {
    return all(
      `SELECT h.*, u.full_name AS changed_by_name FROM settings_history h
       LEFT JOIN users u ON u.id = h.changed_by WHERE h.key = ? ORDER BY h.id DESC LIMIT 100`, key);
  }
  return all(
    `SELECT h.*, u.full_name AS changed_by_name FROM settings_history h
     LEFT JOIN users u ON u.id = h.changed_by ORDER BY h.id DESC LIMIT 200`);
}

/** Called by connection init once the baseline is seeded. */
export async function initSettings(): Promise<void> {
  await driver();
  await refreshSettingsCache();
}
