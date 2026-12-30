import { BaseDriver, Queryable, TxClient } from './driver.js';

export interface PgPoolLike {
  query(sql: string, params?: any[]): Promise<{ rows: any[]; rowCount?: number | null }>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}
export interface PgClientLike {
  query(sql: string, params?: any[]): Promise<{ rows: any[]; rowCount?: number | null }>;
  release(): void;
}

/** PostgreSQL driver used for Supabase (production) and Vercel serverless. */
export class PostgresDriver extends BaseDriver {
  readonly dialect = 'postgres' as const;
  private pool: PgPoolLike;
  protected readonly base: Queryable;

  constructor(pool: PgPoolLike) {
    super();
    this.pool = pool;
    this.base = {
      all: async <T>(sql: string, params: any[]) => {
        const r = await this.pool.query(this.translate(sql), params);
        return r.rows as T[];
      },
      get: async <T>(sql: string, params: any[]) => {
        const r = await this.pool.query(this.translate(sql), params);
        return r.rows[0] as T | undefined;
      },
      run: async (sql: string, params: any[]) => {
        const r = await this.pool.query(this.translate(sql), params);
        return { changes: r.rowCount ?? 0 };
      },
    };
  }

  protected translate(sql: string): string { return translatePg(sql); }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  protected async begin(): Promise<TxClient> {
    const client = await this.pool.connect();
    await client.query('BEGIN');
    return {
      all: async <T>(sql: string, params: any[]) => (await client.query(this.translate(sql), params)).rows as T[],
      get: async <T>(sql: string, params: any[]) => (await client.query(this.translate(sql), params)).rows[0] as T | undefined,
      run: async (sql: string, params: any[]) => ({ changes: (await client.query(this.translate(sql), params)).rowCount ?? 0 }),
      commit: async () => { await client.query('COMMIT'); client.release(); },
      rollback: async () => { await client.query('ROLLBACK'); client.release(); },
    };
  }

  async close(): Promise<void> { await this.pool.end(); }
}

import { translatePg } from './pgdialect.js';

/** Build a PostgresDriver from a connection string (Supabase pooler / direct). */
export async function createPostgresDriver(connectionString: string, opts: { ssl?: boolean; max?: number } = {}): Promise<PostgresDriver> {
  const pg = await import('pg');
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const pool = new Pool({
    connectionString,
    ssl: opts.ssl === false ? false : { rejectUnauthorized: false },
    max: opts.max ?? 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  return new PostgresDriver(pool as unknown as PgPoolLike);
}
