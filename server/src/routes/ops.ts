import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, run } from '../db/connection.js';
import { driver, currentDialect, STAFF_PERMISSIONS, FACILITIES, COMMUNITIES, DEFAULT_SETTINGS } from '../db/connection.js';
import { ok, fail } from '../lib/http.js';
import { sha256 } from '../lib/security.js';
import { refreshSettingsCache } from '../lib/settings.js';
import { seed } from '../db/seed.js';

/**
 * Operational routes for the hosted (serverless) deployment.
 *
 * Vercel's serverless filesystem has no shell, so the pilot dataset is seeded
 * over HTTPS with a single-use provisioning key:
 *
 *   POST /api/ops/seed
 *   x-penda-provision-key: <sha256(PENDA_PROVISION_KEY)>
 *
 * The route is disabled (404) when PENDA_PROVISION_KEY is not configured, and
 * seeding is skipped when pilot data already exists.
 */
export async function opsRoutes(app: FastifyInstance) {
  app.post('/api/ops/seed', async (req, reply) => {
    const configured = process.env.PENDA_PROVISION_KEY;
    if (!configured) return fail(reply, 404, 'NOT_FOUND', 'Not found.');
    const provided = (req.headers['x-penda-provision-key'] as string) || '';
    if (!provided || sha256(provided) !== sha256(configured)) {
      return fail(reply, 401, 'INVALID_PROVISION_KEY', 'Invalid provisioning key.');
    }
    await driver();
    try {
      await seed();
    } catch (err: any) {
      // Surface the cause to the operator running the provision request (the
      // route is key-protected, and a failed seed leaves no other trace in
      // the serverless runtime).
      return fail(reply, 500, 'SEED_FAILED', String(err?.message || err).slice(0, 500));
    }
    await refreshSettingsCache();
    return ok(reply, {
      ok: true,
      dialect: currentDialect(),
      users: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM users'))?.n ?? 0,
      hostels: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM hostels'))?.n ?? 0,
      beds: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM beds'))?.n ?? 0,
      settings: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM settings'))?.n ?? 0,
    });
  });

  /** Deployment self-check (no secrets): confirms schema, seed and settings state. */
  app.get('/api/ops/status', async (_req, reply) => {
    await driver();
    return ok(reply, {
      dialect: currentDialect(),
      storage_mode: process.env.SUPABASE_URL ? 'supabase' : 'local',
      supabase_auth: !!(process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)),
      counts: {
        users: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM users'))?.n ?? 0,
        hostels: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM hostels'))?.n ?? 0,
        live_listings: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM hostels WHERE status = \'live\''))?.n ?? 0,
        settings: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM settings'))?.n ?? 0,
        facilities: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM facilities'))?.n ?? 0,
        communities: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM communities'))?.n ?? 0,
        staff_permissions: (await get<{ n: number }>('SELECT COUNT(*) AS n FROM staff_permissions'))?.n ?? 0,
      },
      baseline_catalogues: { facilities: FACILITIES.length, communities: COMMUNITIES.length, settings: DEFAULT_SETTINGS.length, staff_permissions: STAFF_PERMISSIONS.length },
      seeded: ((await get<{ n: number }>('SELECT COUNT(*) AS n FROM users'))?.n ?? 0) > 0,
    });
  });
}
