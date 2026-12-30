/**
 * Postgres migration runner for the Supabase/Vercel deployment.
 *
 * Applies every `*.sql` file in this directory, in lexical order, exactly once.
 * Applied files are recorded in `penda_migrations`. Each statement is run in its
 * own implicit transaction (the files are idempotent: CREATE ... IF NOT EXISTS).
 *
 * Usage:  DATABASE_URL=postgres://... npm run db:pg:migrate
 * Or, with a Supabase connection string, add ?sslmode=require.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Split a SQL file into statements, respecting $$-quoted blocks and quoted strings. */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let buf = '';
  let i = 0;
  let dollarTag: string | null = null;
  let quote: string | null = null;
  let lineComment = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      i++; continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) { buf += dollarTag; i += dollarTag.length; dollarTag = null; continue; }
      buf += ch; i++; continue;
    }
    if (quote) {
      buf += ch;
      if (ch === quote) { if (next === quote) { buf += next; i += 2; continue; } quote = null; }
      i++; continue;
    }
    if (ch === '-' && next === '-') { lineComment = true; i += 2; continue; }
    if (ch === "'" || ch === '"') { quote = ch; buf += ch; i++; continue; }
    if (ch === '$') {
      const m = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (m) { dollarTag = m[0]; buf += dollarTag; i += dollarTag.length; continue; }
    }
    if (ch === ';') { const s = buf.trim(); if (s) statements.push(s); buf = ''; i++; continue; }
    buf += ch; i++;
  }
  if (buf.trim()) statements.push(buf.trim());
  return statements.filter(s => s.replace(/--.*$/gm, '').trim().length > 0);
}

export async function runMigrations(databaseUrl: string, log: (m: string) => void = console.log) {
  const client = new Client({ connectionString: databaseUrl, ssl: /localhost|127\.0\.0\.1/.test(databaseUrl) ? false : { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS penda_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const applied = new Set((await client.query('SELECT filename FROM penda_migrations')).rows.map(r => r.filename));
    const files = readdirSync(__dirname).filter(f => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) { log(`= ${file} already applied`); continue; }
      const sql = readFileSync(resolve(__dirname, file), 'utf8');
      const statements = splitSqlStatements(sql);
      log(`→ applying ${file} (${statements.length} statements)`);
      for (const stmt of statements) {
        try { await client.query(stmt); }
        catch (err: any) { log(`  ! ${String(err.message).split('\n')[0]}`); throw err; }
      }
      await client.query('INSERT INTO penda_migrations (filename) VALUES ($1)', [file]);
      log(`✓ ${file}`);
    }
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is required (PostgreSQL connection string).'); process.exit(1); }
  runMigrations(url).then(() => console.log('Migrations complete.')).catch(err => { console.error(err); process.exit(1); });
}
