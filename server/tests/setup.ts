import { beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Each test run gets a fresh isolated database file.
const dir = mkdtempSync(join(tmpdir(), 'penda-test-'));
process.env.PENDA_DB_PATH = join(dir, 'test.db');
process.env.NODE_ENV = 'test';
process.env.PENDA_EXPOSE_RESET_TOKEN = 'true';

beforeAll(async () => {
  const { setDriverForTests } = await import('../src/db/connection.js');
  const { refreshSettingsCache } = await import('../src/lib/settings.js');

  if (process.env.PENDA_TEST_DIALECT === 'postgres') {
    // Real PostgreSQL dialect via in-process PGlite (WASM build of Postgres).
    const { PGliteDriver } = await import('../src/db/pglite.js');
    const { schemaToPg, loadSqliteSchema } = await import('../src/db/pgdialect.js');
    const d = await PGliteDriver.memory();
    for (const stmt of schemaToPg(loadSqliteSchema())) await d.exec(`${stmt};`);
    await setDriverForTests(d);
  }
  const { seed } = await import('../src/db/seed.js');
  await seed();
  await refreshSettingsCache();
});

afterAll(async () => {
  const { closeDb } = await import('../src/db/connection.js');
  await closeDb();
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
});
