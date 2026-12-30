import { AsyncLocalStorage } from 'node:async_hooks';

export type Dialect = 'sqlite' | 'postgres';

export interface Queryable {
  all<T = any>(sql: string, params: any[]): Promise<T[]>;
  get<T = any>(sql: string, params: any[]): Promise<T | undefined>;
  run(sql: string, params: any[]): Promise<{ changes: number }>;
}

export interface TxClient extends Queryable {
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

/**
 * Base driver: a tiny async SQL abstraction shared by SQLite (local dev/tests)
 * and PostgreSQL (Supabase / Vercel / PGlite tests).
 *
 * Transactions are re-entrant through AsyncLocalStorage: helpers called inside
 * `tx(async () => { ... })` automatically run on the transaction's connection.
 */
export abstract class BaseDriver implements Queryable {
  abstract readonly dialect: Dialect;
  protected abstract readonly base: Queryable;
  protected readonly txStore = new AsyncLocalStorage<Queryable>();

  protected abstract begin(): Promise<TxClient>;
  abstract exec(sql: string): Promise<void>;
  abstract close(): Promise<void>;

  /** Translate a dialect-neutral statement into this driver's SQL. */
  protected abstract translate(sql: string): string;

  async all<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const q = this.txStore.getStore() ?? this.base;
    return q.all<T>(this.translate(sql), params);
  }
  async get<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
    const q = this.txStore.getStore() ?? this.base;
    return q.get<T>(this.translate(sql), params);
  }
  async run(sql: string, params: any[] = []): Promise<{ changes: number }> {
    const q = this.txStore.getStore() ?? this.base;
    return q.run(this.translate(sql), params);
  }

  /** Run `fn` inside a transaction. Nested calls join the outer transaction. */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txStore.getStore()) return fn();
    const client = await this.begin();
    try {
      const result = await this.txStore.run(client, fn);
      await client.commit();
      return result;
    } catch (err) {
      try { await client.rollback(); } catch { /* ignore rollback failure */ }
      throw err;
    }
  }
}

/** Minimal async mutex to serialise transactions on a single SQLite connection. */
export class Mutex {
  private chain: Promise<void> = Promise.resolve();
  async lock<R>(fn: () => Promise<R>): Promise<R> {
    const prev = this.chain;
    let release!: () => void;
    this.chain = new Promise<void>(r => { release = r; });
    await prev;
    try { return await fn(); } finally { release(); }
  }
}

/**
 * Convert `?` placeholders to `$1..$n` for PostgreSQL, skipping quoted strings.
 */
export function toPgParams(sql: string): string {
  let out = '';
  let n = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      out += c;
      if (c === quote) {
        if (sql[i + 1] === quote) { out += sql[++i]; } else { quote = null; }
      }
      continue;
    }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === '?') { out += `$${++n}`; continue; }
    out += c;
  }
  return out;
}

/** Convert a boolean parameter to SQLite's 0/1 representation. */
export function sqliteParam(v: unknown): unknown {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === undefined) return null;
  return v;
}
