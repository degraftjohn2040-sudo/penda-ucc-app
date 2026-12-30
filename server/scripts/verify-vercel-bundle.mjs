#!/usr/bin/env node
/**
 * Verifies the BUILT Vercel serverless bundle (api/index.mjs) end-to-end against
 * a real PostgreSQL wire protocol (PGlite Socket Server on a local TCP port).
 *
 * This proves the production code path — the bundled Fastify app, the Postgres
 * driver with `pg`, the migration SQL, and the serverless request handler — works
 * without needing network access to Supabase from the sandbox.
 *
 * Run:  node server/scripts/verify-vercel-bundle.mjs
 */
import http from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

// 1) Start an in-process Postgres reachable over TCP.
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
await server.start();
const [host, port] = server.getServerConn().split(':');
const databaseUrl = `postgres://postgres:postgres@${host}:${port}/postgres?sslmode=disable`;
console.log(`PGlite socket server on ${host}:${port}`);

// 2) Apply the exact migration files shipped in server/src/migrations (0001..0005).
const migDir = resolve(root, 'server/src/migrations');
const files = readdirSync(migDir).filter(f => f.endsWith('.sql')).sort();
// Use the runner's own statement splitter via a dynamic import of the TS source?
// The bundle is plain JS, so split here with the same rules ($ tags, quotes, -- comments).
function splitSql(sql) {
  const out = []; let buf = '', i = 0, dollar = null, quote = null, lineComment = false;
  while (i < sql.length) {
    const ch = sql[i], next = sql[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; i++; continue; }
    if (dollar) { if (sql.startsWith(dollar, i)) { buf += dollar; i += dollar.length; dollar = null; continue; } buf += ch; i++; continue; }
    if (quote) { buf += ch; if (ch === quote) { if (next === quote) { buf += next; i += 2; continue; } quote = null; } i++; continue; }
    if (ch === '-' && next === '-') { lineComment = true; i += 2; continue; }
    if (ch === "'" || ch === '"') { quote = ch; buf += ch; i++; continue; }
    if (ch === '$') { const m = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i)); if (m) { dollar = m[0]; buf += dollar; i += dollar.length; continue; } }
    if (ch === ';') { const s = buf.trim(); if (s) out.push(s); buf = ''; i++; continue; }
    buf += ch; i++;
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(s => s.replace(/--.*$/gm, '').trim().length > 0);
}
let applied = 0, skipped = 0;
for (const f of files) {
  const stmts = splitSql(readFileSync(resolve(migDir, f), 'utf8'));
  for (const stmt of stmts) {
    try { await db.exec(stmt + ';'); applied++; }
    catch (err) {
      const msg = String(err.message || err);
      // PGlite (single-user) has no `anon` role; role grants are expected to be skipped locally.
      if (/role "anon"|role "authenticated"/.test(msg)) { skipped++; continue; }
      console.log(`  ! ${f}: ${msg.slice(0, 140)}`);
      throw err;
    }
  }
  console.log(`  applied ${f}`);
}
console.log(`migration statements: ${applied} applied, ${skipped} role-specific statements skipped`);

// 3) Point the production bundle at this database and load it.
process.env.DATABASE_URL = databaseUrl;
process.env.PENDA_PG_NO_SSL = 'true';
process.env.NODE_ENV = 'test';
process.env.PENDA_PROVISION_KEY = 'verify-vercel-bundle-key';
delete process.env.PENDA_DB_PATH;
const { default: handler } = await import(resolve(root, 'api/index.mjs'));

const httpServer = http.createServer((req, res) => handler(req, res));
await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${httpServer.address().port}`;

let passed = 0, failed = 0;
async function api(path, opts = {}) {
  const res = await fetch(base + path, {
    ...opts,
    headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} — ${detail}`); }
}

console.log('\nServerless bundle over real Postgres wire protocol');
const health = await api('/api/health');
check('health reports postgres dialect', health.status === 200 && health.json.dialect === 'postgres', JSON.stringify(health.json));

const ops0 = await api('/api/ops/status');
check('ops status before seed', ops0.status === 200 && ops0.json.dialect === 'postgres');
check('settings baseline auto-created on first boot', ops0.json.counts.settings >= 20, `settings=${ops0.json.counts.settings}`);

const seedBad = await api('/api/ops/seed', { method: 'POST' });
check('provisioning requires the key', seedBad.status === 401);
const seed = await api('/api/ops/seed', { method: 'POST', headers: { 'x-penda-provision-key': 'verify-vercel-bundle-key' } });
check('seeding over HTTPS provisions the pilot dataset', seed.status === 200 && seed.json.users >= 10 && seed.json.hostels >= 4, JSON.stringify(seed.json));

const search = await api('/api/search?q=kwaprow');
check('public search returns live verified listings', search.status === 200 && search.json.count >= 1, `count=${search.json.count}`);
const listing = search.json.results?.[0];
check('pre-unlock listing hides contact + payment account', listing && listing.manager === null && listing.payment_account === null);

const login = await api('/api/auth/login', { method: 'POST', body: { identifier: '0240000020', password: 'Penda#Student1' } });
check('student login on Postgres', login.status === 200 && !!login.json.token, JSON.stringify(login.json).slice(0, 120));
const token = login.json.token;
const h = { Authorization: `Bearer ${token}` };
const unlock = await api('/api/unlock/start', { method: 'POST', headers: h, body: { hostel_id: listing.id } });
check('unlock grant (service fee) on Postgres', unlock.status === 200 && unlock.json.unlocked === true);
const detail = await api(`/api/listings/${listing.slug}`, { headers: h });
check('unlocked detail reveals exact pin + manager + verified payment account', detail.json.unlocked && !!detail.json.exact_location && !!detail.json.manager && detail.json.payment_account?.verified === true);
const ai = await api('/api/assistant/chat', { method: 'POST', headers: h, body: { message: 'Find me a hostel in Kwaprow' } });
check('AI assistant grounded reply on Postgres', ai.status === 200 && /Boatengs Lodge/.test(ai.json.reply));
const spa = await fetch(`${base}/login`);
const spaText = await spa.text();
check('SPA fallback serves index.html', spa.status === 200 && /<div id="root">/.test(spaText));

console.log(`\nPASSED ${passed}  FAILED ${failed}`);
httpServer.close();
try { await server.stop(); } catch {}
try { await db.close(); } catch {}
process.exit(failed ? 1 : 0);
