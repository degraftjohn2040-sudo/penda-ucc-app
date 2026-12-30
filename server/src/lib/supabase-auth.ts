/**
 * Supabase Auth bridge.
 *
 * PENDA keeps its own role/permission model (D-19 + FR-179): Student, Hostel
 * Manager, Administrator, Verification officer, Chief administrator. Supabase
 * Auth (GoTrue) is used as the *identity provider* only:
 *
 *  - When SUPABASE_URL + SUPABASE_ANON_KEY are configured, the API accepts a
 *    Supabase access token (Bearer JWT, aud = "authenticated") in addition to
 *    its own session tokens. The token's `sub` is mapped to users.auth_user_id
 *    (falling back to a verified email/phone match, which is then linked).
 *  - Registration can provision a Supabase Auth user for the same phone/email
 *    so the same account can sign in through Supabase on the mobile app.
 *  - Passwords for accounts created directly through the PENDA API (seeded
 *    pilot data, chief-created staff) remain scrypt hashes on
 *    users.password_hash; those accounts sign in with the PENDA endpoint.
 *
 * Nothing here ever grants a role: authorisation always comes from the PENDA
 * `users` table.
 */
import { createHash } from 'node:crypto';
import { get, run } from '../db/connection.js';

export function supabaseConfigured(): boolean {
  return !!(process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY));
}

interface SupabaseUser {
  id: string;
  email?: string | null;
  phone?: string | null;
}

/** Verify a Supabase access token with GoTrue's /auth/v1/user endpoint. */
export async function verifySupabaseToken(accessToken: string): Promise<SupabaseUser | null> {
  if (!supabaseConfigured()) return null;
  // Quick structural check: a JWT has three dot-separated segments.
  if (accessToken.split('.').length !== 3) return null;
  try {
    const res = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '',
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (!data?.id) return null;
    return { id: data.id, email: data.email ?? null, phone: data.phone ?? null };
  } catch {
    return null;
  }
}

function normaliseSupaPhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const cleaned = p.replace(/[\s-]/g, '');
  if (/^\+233\d{9}$/.test(cleaned)) return '0' + cleaned.slice(4);
  if (/^233\d{9}$/.test(cleaned)) return '0' + cleaned.slice(3);
  if (/^0\d{9}$/.test(cleaned)) return cleaned;
  return cleaned;
}

/**
 * Map a verified Supabase identity to a PENDA user row. Returns null if no
 * PENDA account exists (a Supabase signup alone never creates a PENDA role).
 */
export async function resolvePendaUserFromSupabase(su: SupabaseUser): Promise<any | null> {
  let row = await get<any>('SELECT * FROM users WHERE auth_user_id = ?', su.id);
  if (row) return row;
  // First sign-in with a Supabase token: link by verified email or phone.
  const email = su.email ? su.email.toLowerCase() : null;
  const phone = normaliseSupaPhone(su.phone);
  if (email) row = await get<any>('SELECT * FROM users WHERE lower(email) = ? AND auth_user_id IS NULL', email);
  if (!row && phone) row = await get<any>('SELECT * FROM users WHERE phone = ? AND auth_user_id IS NULL', phone);
  if (!row) return null;
  await run('UPDATE users SET auth_user_id = ? WHERE id = ?', su.id, row.id);
  return { ...row, auth_user_id: su.id };
}

/**
 * Provision a Supabase Auth user for a PENDA account (best effort).
 * Returns the Supabase user id, or null when not configured / not created.
 */
export async function provisionSupabaseUser(opts: { email?: string | null; phone?: string | null; password: string }): Promise<string | null> {
  if (!supabaseConfigured() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  if (!opts.email && !opts.phone) return null;
  try {
    const body: Record<string, unknown> = { email_confirm: true, phone_confirm: true, password: opts.password };
    if (opts.email) body.email = opts.email;
    if (opts.phone) body.phone = opts.phone.startsWith('0') ? '+233' + opts.phone.slice(1) : opts.phone;
    const res = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    return data?.id ?? null;
  } catch {
    return null;
  }
}

/** Stable opaque device fingerprint hash (never the raw header). */
export function deviceHash(raw: string | undefined): string | null {
  if (!raw) return null;
  return createHash('sha256').update(raw).digest('hex').slice(0, 32);
}
