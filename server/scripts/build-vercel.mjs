/**
 * Bundles the Vercel serverless function into api/index.js (repo root).
 * The bundle contains the Fastify app, all routes and the Postgres driver.
 * node:sqlite and @electric-sql/pglite are intentionally NOT bundled: the
 * serverless runtime only ever uses Postgres (DATABASE_URL).
 */
import { build } from 'esbuild';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverDir = resolve(__dirname, '..');
const rootDir = resolve(serverDir, '..');
const outDir = resolve(rootDir, 'api');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [resolve(serverDir, 'src/vercel.ts')],
  outfile: resolve(outDir, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: false,
  minify: false,
  external: [],
  logLevel: 'info',
  banner: { js: "import { createRequire as __pendaCreateRequire } from 'node:module'; const require = __pendaCreateRequire(import.meta.url);" },
  plugins: [{
    name: 'stub-local-only-deps',
    setup(b) {
      // Local-only modules that must never be pulled into the serverless bundle.
      // Local-only drivers (node:sqlite, PGlite WASM) must never enter the
      // serverless bundle. They are resolved to tiny stubs that throw if reached.
      b.onResolve({ filter: /^@electric-sql\/pglite/ }, () => ({ path: 'pglite-stub', namespace: 'penda-stub' }));
      b.onResolve({ filter: /^(\.\/|\.\.\/)*sqlite\.js$/ }, (args) => (args.importer.includes('db/connection') ? { path: 'sqlite-stub', namespace: 'penda-stub' } : undefined));
      b.onResolve({ filter: /^(\.\/|\.\.\/)*pglite\.js$/ }, (args) => (args.importer.includes('db/connection') ? { path: 'pglite-stub', namespace: 'penda-stub' } : undefined));
      b.onResolve({ filter: /^node:sqlite$/ }, () => ({ path: 'sqlite-stub', namespace: 'penda-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'penda-stub' }, () => ({
        contents: [
          'export class PGlite {};',
          'export const createPgConfig = () => ({});',
          'export class SqliteDriver { constructor() { throw new Error("SQLite driver is not available in the serverless runtime — configure DATABASE_URL."); } }',
          'export class PGliteDriver { static async memory() { throw new Error("PGlite is test-only."); } }',
          'export function loadSqliteSchema() { return ""; }',
          'export default {};',
        ].join('\n'),
      }));
    },
  }],
});

writeFileSync(resolve(outDir, 'index.js'), "export { default } from './index.mjs';\n");
console.log('Vercel function built → api/index.mjs');
