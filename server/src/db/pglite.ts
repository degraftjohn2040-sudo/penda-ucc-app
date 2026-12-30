import { BaseDriver, Queryable, TxClient } from './driver.js';
import { translatePg } from './pgdialect.js';

/**
 * In-process PostgreSQL (PGlite) driver used for tests, so the PostgreSQL SQL
 * translation is verified for real without needing a network database.
 */
export class PGliteDriver extends BaseDriver {
  readonly dialect = 'postgres' as const;
  private db: any;
  protected readonly base: Queryable;

  constructor(db: any) {
    super();
    this.db = db;
    this.base = {
      all: async <T>(sql: string, params: any[]) => (await this.db.query(this.translate(sql), params)).rows as T[],
      get: async <T>(sql: string, params: any[]) => (await this.db.query(this.translate(sql), params)).rows[0] as T | undefined,
      run: async (sql: string, params: any[]) => {
        const r = await this.db.query(this.translate(sql), params);
        return { changes: r.affectedRows ?? r.rowCount ?? 0 };
      },
    };
  }

  protected translate(sql: string): string { return translatePg(sql); }

  async exec(sql: string): Promise<void> { await this.db.exec(sql); }

  protected async begin(): Promise<TxClient> {
    await this.db.query('BEGIN');
    return {
      all: this.base.all,
      get: this.base.get,
      run: this.base.run,
      commit: async () => { await this.db.query('COMMIT'); },
      rollback: async () => { await this.db.query('ROLLBACK'); },
    };
  }

  override async tx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txStore.getStore()) return fn();
    // PGlite is a single connection: serialise transactions with a promise chain.
    const runTx = async () => {
      const client = await this.begin();
      try {
        const result = await this.txStore.run(client, fn);
        await client.commit();
        return result;
      } catch (err) {
        try { await client.rollback(); } catch { /* ignore */ }
        throw err;
      }
    };
    const prev = this.chain;
    let release!: () => void;
    this.chain = new Promise<void>(r => { release = r; });
    await prev;
    try { return await runTx(); } finally { release(); }
  }
  private chain: Promise<void> = Promise.resolve();

  async close(): Promise<void> { await this.db.close(); }

  static async memory(): Promise<PGliteDriver> {
    const mod: any = await import('@electric-sql/pglite');
    const PGlite = mod.PGlite ?? mod.default?.PGlite;
    const db = new PGlite();
    await db.waitReady;
    return new PGliteDriver(db);
  }
}
