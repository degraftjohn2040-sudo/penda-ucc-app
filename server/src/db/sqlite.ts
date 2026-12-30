import { DatabaseSync } from 'node:sqlite';
import { BaseDriver, Mutex, Queryable, TxClient } from './driver.js';

/** node:sqlite does not accept boolean parameters, so coerce 0/1. */
function coerce(params: any[]): any[] {
  return params.map(p => {
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p === undefined) return null;
    return p;
  });
}

/**
 * Local development / default runtime driver using Node's built-in SQLite.
 * A single connection exists, so transactions are serialised with a mutex and
 * re-entrant through AsyncLocalStorage (nested tx join the outer one).
 */
export class SqliteDriver extends BaseDriver {
  readonly dialect = 'sqlite' as const;
  private db: DatabaseSync;
  private mutex = new Mutex();
  protected readonly base: Queryable;

  constructor(path: string) {
    super();
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    this.base = {
      all: async <T>(sql: string, params: any[]) => this.db.prepare(sql).all(...coerce(params)) as unknown as T[],
      get: async <T>(sql: string, params: any[]) => this.db.prepare(sql).get(...coerce(params)) as unknown as T | undefined,
      run: async (sql: string, params: any[]) => ({ changes: Number(this.db.prepare(sql).run(...coerce(params)).changes) }),
    };
  }

  protected translate(sql: string): string { return sql; }

  async exec(sql: string): Promise<void> { this.db.exec(sql); }

  protected async begin(): Promise<TxClient> {
    this.db.exec('BEGIN IMMEDIATE');
    return {
      all: this.base.all,
      get: this.base.get,
      run: this.base.run,
      commit: async () => { this.db.exec('COMMIT'); },
      rollback: async () => { this.db.exec('ROLLBACK'); },
    };
  }

  override async tx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txStore.getStore()) return fn();
    return this.mutex.lock(async () => {
      const client = await this.begin();
      try {
        const result = await this.txStore.run(client, fn);
        await client.commit();
        return result;
      } catch (err) {
        try { await client.rollback(); } catch { /* ignore */ }
        throw err;
      }
    });
  }

  async close(): Promise<void> { this.db.close(); }
}
