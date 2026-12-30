/**
 * Vercel serverless entry point.
 *
 * ALL routes (/api/* and the SPA fallback) are rewritten to this single
 * function by vercel.json. The Fastify instance is built once per warm
 * lambda and reused across invocations; the database driver connects lazily
 * to Supabase Postgres via DATABASE_URL.
 *
 * Local development does not use this file — `npm run dev:api` runs
 * src/server.ts on a normal Node server.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { buildApp, startRuntime } from './server.js';

let appPromise: Promise<FastifyInstance> | null = null;

function getApp(): Promise<FastifyInstance> {
  if (!appPromise) {
    appPromise = startRuntime().then(() => buildApp() as FastifyInstance).catch((err: unknown) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

/**
 * Vercel rewrites route every /api/* request to this file. Depending on the
 * routing mode the original path arrives in one of several headers (or is
 * preserved in req.url). Normalise so Fastify always sees the path the
 * client requested.
 */
function originalUrl(req: IncomingMessage): string {
  const h = req.headers as Record<string, string | string[] | undefined>;
  const pick = (k: string) => (typeof h[k] === 'string' ? (h[k] as string) : undefined);
  const candidate = pick('x-penda-original-url') || pick('x-vercel-original-url') || pick('x-forwarded-uri') || pick('x-original-url');
  const url = req.url || '/';
  const basis = candidate && candidate.startsWith('/') ? candidate : url;
  const [pathPart, query] = basis.split('?');
  if (pathPart === '/api/index' || pathPart === '/api/index.mjs' || pathPart === '/api/index.js' || pathPart === '/api') {
    // A misplaced internal route — treat as health probe so misconfiguration is visible.
    return '/api/health' + (query ? `?${query}` : '');
  }
  return basis;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await getApp();
    await app.ready();
    req.url = originalUrl(req);
    app.server.emit('request', req, res);
  } catch (err: any) {
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'Server initialisation failed', code: 'INIT_FAILED', detail: String(err?.message || err) }));
  }
}
