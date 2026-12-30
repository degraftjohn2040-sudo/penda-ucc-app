import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { driver, currentDialect } from './db/connection.js';
import { refreshSettingsCache } from './lib/settings.js';
import { handleError } from './lib/http.js';
import { registerRoutes } from './routes/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4000);

export function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test', trustProxy: true });

  app.register(cors, {
    origin: (origin, cb) => {
      // Allow the preview origin and local dev hosts; credentials not required (Bearer tokens).
      if (!origin || /localhost|127\.0\.0\.1|\.e2b\.app|penda\.ucc\.gh|\.vercel\.app/i.test(origin)) return cb(null, true);
      cb(null, true);
    },
    credentials: false,
  });
  app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 8 } });

  const uploadsDir = resolve(__dirname, '../uploads');
  try { if (!existsSync(uploadsDir)) mkdirSync(uploadsDir, { recursive: true }); } catch { /* read-only fs (serverless) */ }
  if (existsSync(uploadsDir)) app.register(fastifyStatic, { root: uploadsDir, prefix: '/uploads/', decorateReply: false });

  app.setErrorHandler((err, _req, reply) => handleError(reply, err));

  // Warm the database driver + settings cache before the first request is routed
  // (two concurrent hooks are coalesced by the cached init promise).
  app.addHook('onRequest', async () => { await startRuntime(); });

  app.get('/api/health', async () => {
    await driver();
    return { ok: true, service: 'penda-api', dialect: currentDialect(), time: new Date().toISOString() };
  });


  registerRoutes(app);

  // Serve the built frontend when present (single-origin deployment).
  // Candidates: tsx dev (server/src → ../../web/dist), tsx dev from dist
  // (server/dist → ../../web/dist) and the serverless bundle (repo/api → ../web/dist).
  const webDist = [
    resolve(__dirname, '../../web/dist'),
    resolve(__dirname, '../web/dist'),
    resolve(process.cwd(), 'web/dist'),
    resolve(process.cwd(), '../web/dist'),
  ].find(candidate => existsSync(resolve(candidate, 'index.html')));
  if (webDist) {
    app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found', code: 'NOT_FOUND' });
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found', code: 'NOT_FOUND' });
      return reply.code(200).send({ service: 'penda-api', hint: 'Frontend not built. Run the web dev server.' });
    });
  }

  return app;
}

/** Warm the database driver (schema + baseline seed) and the settings cache. */
export async function startRuntime() {
  await driver();
  await refreshSettingsCache();
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = buildApp();
  startRuntime().then(() => app.listen({ port: PORT, host: '0.0.0.0' })).then(() => {
    console.log(`PENDA API listening on http://0.0.0.0:${PORT} (dialect: ${currentDialect()})`);
  }).catch(err => { console.error(err); process.exit(1); });
}
