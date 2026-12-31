import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = '/home/user/penda-ucc-app';
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
await server.start();
const conn = server.getServerConn();
const [host, port] = conn.split(':');
process.env.DATABASE_URL = `postgres://postgres:postgres@${host}:${port}/postgres?sslmode=disable`;
process.env.PENDA_PG_NO_SSL = 'true';
console.log('pg on', conn);

function splitSql(sql: string) {
  const out: string[] = []; let buf = '', i = 0, dollar: string | null = null, quote: string | null = null, lc = false;
  while (i < sql.length) {
    const ch = sql[i], nx = sql[i + 1];
    if (lc) { if (ch === '\n') lc = false; i++; continue; }
    if (dollar) { if (sql.startsWith(dollar, i)) { buf += dollar; i += dollar.length; dollar = null; continue; } buf += ch; i++; continue; }
    if (quote) { buf += ch; if (ch === quote) { if (nx === quote) { buf += nx; i += 2; continue; } quote = null; } i++; continue; }
    if (ch === '-' && nx === '-') { lc = true; i += 2; continue; }
    if (ch === "'" || ch === '"') { quote = ch; buf += ch; i++; continue; }
    if (ch === '$') { const m = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i)); if (m) { dollar = m[0]; buf += dollar; i += dollar.length; continue; } }
    if (ch === ';') { const s = buf.trim(); if (s) out.push(s); buf = ''; i++; continue; }
    buf += ch; i++;
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(s => s.replace(/--.*$/gm, '').trim().length > 0);
}
const migDir = resolve(root, 'server/src/migrations');
for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) {
  for (const stmt of splitSql(readFileSync(resolve(migDir, f), 'utf8'))) {
    try { await db.exec(stmt + ';'); } catch (e: any) {
      if (/role "anon"|role "authenticated"/.test(String(e.message))) continue;
      console.log('MIGERR', f, String(e.message).slice(0, 160));
    }
  }
}
console.log('migrations applied');

const { seed } = await import(resolve(root, 'server/src/db/seed.ts'));
const { driver, closeDb } = await import(resolve(root, 'server/src/db/connection.ts'));
await driver();
try {
  await seed();
  console.log('SEED OK');
} catch (e: any) {
  console.log('SEED FAILED:', e?.message);
  console.log(e?.stack?.split('\n').slice(0, 6).join('\n'));
}
await closeDb();
await server.stop();
await db.close();
process.exit(0);
