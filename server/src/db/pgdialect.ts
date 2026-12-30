import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** UTC ISO-8601 timestamp expression that works in both SQLite and PostgreSQL. */
export const PG_NOW = `to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/**
 * Translate a dialect-neutral (SQLite-flavoured) statement to PostgreSQL.
 * Keeps the application SQL in one portable style.
 */
export function translatePg(sql: string): string {
  let out = sql;

  // datetime('now', '+N days') and datetime('now')
  out = out.replace(/datetime\('now'\s*,\s*'\+(\d+)\s*(days?|hours?|minutes?)'\)/g, (_m, n, unit) => {
    const u = String(unit).replace(/s$/, '');
    return `to_char(((now() at time zone 'utc') + interval '${n} ${u}'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
  });
  out = out.replace(/datetime\('now'\)/g, PG_NOW);
  out = out.replace(/\bdate\('now'\)/g, `to_char((now() at time zone 'utc'), 'YYYY-MM-DD')`);

  // INSERT OR IGNORE → ON CONFLICT DO NOTHING
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(out)) {
    out = out.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
    if (!/ON\s+CONFLICT/i.test(out)) out = out.trimEnd() + ' ON CONFLICT DO NOTHING';
  }

  // Placeholders ? → $n
  out = toPgPlaceholders(out);
  return out;
}

/** Replace `?` placeholders with `$1..$n`, skipping quoted literals/identifiers. */
export function toPgPlaceholders(sql: string): string {
  let out = '';
  let n = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      out += c;
      if (c === quote) {
        if (sql[i + 1] === quote) out += sql[++i];
        else quote = null;
      }
      continue;
    }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === '?') { out += `$${++n}`; continue; }
    out += c;
  }
  return out;
}

/** Convert schema.sql (SQLite dialect) into PostgreSQL DDL. */
export function schemaToPg(sqliteSchema: string): string[] {
  const statements = sqliteSchema
    .split(/;\s*\n/)
    .map(s => s.trim())
    .filter(s => s.length > 0 && !/^PRAGMA/i.test(s) && !/^--/.test(s.replace(/^\s+/, '')) === false ? true : s.length > 0)
    .map(s => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(s => s.length > 0 && /^(CREATE|INSERT|ALTER|DROP)/i.test(s))
    .filter(s => !/^PRAGMA/i.test(s));

  return statements.map(s => {
    let out = s;
    out = out.replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'SERIAL PRIMARY KEY');
    out = out.replace(/\bREAL\b/g, 'DOUBLE PRECISION');
    out = out.replace(/DEFAULT\s+\(datetime\('now'\)\)/gi, `DEFAULT (${PG_NOW})`);
    out = out.replace(/datetime\('now'\)/gi, PG_NOW);
    out = out.replace(/DEFAULT\s+\('pending'\)/gi, "DEFAULT 'pending'");
    return out;
  });
}

export function loadSqliteSchema(): string {
  return readFileSync(resolve(__dirname, 'schema.sql'), 'utf8');
}
