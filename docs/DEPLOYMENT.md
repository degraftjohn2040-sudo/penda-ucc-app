# PENDA — Deployment Guide (Supabase · Vercel · GitHub · Mobile)

This document covers how the pilot is deployed and operated.

---

## 1. Components

| Component | Where | Notes |
|---|---|---|
| Web app (PWA) | Vercel — `web/` → `web/dist` | React + Vite, installable |
| API | Vercel serverless function — `api/index.mjs` (built from `server/src/vercel.ts`) | Fastify mounted into one function; all `/api/*` rewritten to it |
| Database | Supabase Postgres (`penda-ucc`, eu-west-1) | Migrations in `server/src/migrations/0001…0007` |
| Object storage | Supabase Storage — `hostel-photos` (public), `identity-docs` + `payment-proofs` (private) | Used automatically when `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are set |
| Identity bridge | Supabase Auth (GoTrue) | Optional; PENDA roles stay in `users` |
| Mobile shell | Capacitor 9 project in `mobile/` wrapping the built PWA | See section 6 |
| Source | GitHub `degraftjohn2040-sudo/penda-ucc-app` | Branch `main` + this working branch |

**Dialect abstraction:** the API talks to SQLite locally (`node:sqlite`) and to
PostgreSQL in production (`pg` Pool). SQL is written in one portable style and
translated by `server/src/db/pgdialect.ts` (`datetime('now')` → UTC ISO string,
`?` → `$n`, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`).

---

## 2. Environment variables (Vercel project)

Set on the Vercel project (`ucc-penda-app`, team `team_uY0yF9r5JoA7mCCG5HB9DG9P`),
for **production** (and preview if desired):

| Key | Value | Required | Notes |
|---|---|---|---|
| `DATABASE_URL` | `postgresql://penda_app.<project-ref>:<password>@aws-1-eu-west-1.pooler.supabase.com:6543/postgres` (the **transaction pooler**, port 6543) | **yes** | Least-privilege `penda_app` role (migrations 0006/0007) with `BYPASSRLS`. The pooler host prefix (`aws-0-` vs `aws-1-`) is project-specific — the wrong one fails with `tenant/user … not found`; check Supabase → Connect → Transaction pooler. Do **not** append `?sslmode=require`: `pg-connection-string` v2 treats `require` as `verify-full` and rejects the pooler certificate chain (`self-signed certificate in certificate chain`). The driver strips any `ssl*` query params and passes TLS settings explicitly (still encrypted, chain not pinned — same mode as Supabase's own snippets). |
| `PENDA_PG_NO_SSL` | `false` | no | Leave unset; TLS is used to Supabase by default (`sslmode` through the pooler). |
| `PENDA_PG_POOL_MAX` | `3` | no | Small per-lambda pool (serverless). |
| `SUPABASE_URL` | `https://zfmovxwtyafamcwlgjvw.supabase.co` | recommended | Enables Storage + Supabase Auth bridge. |
| `SUPABASE_ANON_KEY` | publishable/anon key | recommended | For Supabase Auth token verification. |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key | recommended | Server-side only (Storage uploads, Auth admin). **Never** in `web/`. |
| `SUPABASE_PUBLIC_BUCKET` | `hostel-photos` | no | Default matches the provisioned bucket. |
| `SUPABASE_PRIVATE_BUCKET` | `identity-docs` | no | Default matches the provisioned bucket. |
| `PENDA_PROVISION_KEY` | a long random string | **once** | Enables `POST /api/ops/seed` (single-use provisioning of pilot data over HTTPS). **Removed after seeding** — the route then returns 404. Send the POST **without** a `content-type: application/json` header (an empty JSON body is rejected as 400). |
| `PAYSTACK_SECRET_KEY` / `PAYSTACK_CALLBACK_URL` | Paystack secret | no | Fee collection only. Without it `payment_provider` stays `simulated`. |
| `AI_PROVIDER`-related: `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | — | no | Only when `ai_provider` setting is `openai-compatible`. |

> **Verified live (2026-12-31):** `GET https://ucc-penda-app.vercel.app/api/health`
> returns `{"ok":true,"dialect":"postgres"}`, `GET /api/ops/status` reports
> `storage_mode:"supabase"`, `supabase_auth:true`, `seeded:true` and the home page
> lists 5 live hostels. If health ever fails, it now answers **200** with
> `{ok:false, code:"INIT_FAILED", detail:"<redacted cause>"}` so the cause is
> readable without log access (set `PENDA_HEALTH_DIAG=false` to disable).
>
> The bundle is also verified end-to-end against a real PostgreSQL wire protocol
> locally (`server/scripts/verify-vercel-bundle.mjs`, PGlite socket server) —
> 12/12 checks.

---

## 3. Database migration layout

| File | Purpose | Applied to `penda-ucc` |
|---|---|---|
| `0001_penda_schema.sql` | Full PENDA schema (38 tables: users, sessions, settings, hostels, room_types, rooms, beds, media, payment_accounts, payment_account_change_requests, service_fee_payments, unlock_entitlements, bookings, booking_events, reviews, disputes, messages, notifications, waitlist, audit_log, …) | ✓ |
| `0002_retire_legacy_tables.sql` | Drops the earlier prototype's UUID tables/views/functions | ✓ (via SQL) |
| `0003_auth_link_and_enrichment.sql` | `users.auth_user_id`, `media.storage_key`, `sessions.auth_user_id`, `ai_messages` | ✓ |
| `0004_rls_hardening.sql` | Enables RLS on every table, revokes `anon`/`authenticated` grants, clears prototype policies | ✓ |
| `0005_penda_public_views.sql` | Grants `SELECT` on safe views `public_listings`, `public_media`, `public_room_types`, `public_beds`, `public_listing_facilities` to `anon` | ✓ |
| `0006_penda_app_role.sql` | Creates least-privilege `penda_app` role + grants | ✓ |
| `0007_penda_app_rls_bypass.sql` | `ALTER ROLE penda_app BYPASSRLS` + re-grants | ✓ (via `penda_app_bypass_rls` migration) |

Current Supabase state (verified via the Supabase connector):
- 38 base tables, 5 views, **RLS enabled on all 38**, 0 policies.
- **RLS and the API role:** with no policies, a non-owner role reads zero rows.
  `penda_app` therefore holds `BYPASSRLS` (migration 0007) — authorisation is
  enforced in the API layer. Without it the API boots fine but every count
  reads `0` and the baseline seed looks like it was skipped.
- `anon` can SELECT **only** the 5 filtered views; raw table access is revoked.
  In particular `users`, `sessions`, `payment_accounts`, `unlock_entitlements`,
  `service_fee_payments`, `bookings` and the exact coordinates/contacts on
  `hostels` are never readable with the public key.

For a fresh environment run `server/src/migrations/run.ts` (`npm run db:pg:migrate`)
with `DATABASE_URL` set, or paste the files into the Supabase SQL editor.

---

## 4. Deployment steps

1. **Code** — push `main` (or merge the working branch). Vercel's Git integration
   builds on push using `vercel.json`:
   - `installCommand`: `npm install && cd web && npm install && cd ../server && npm install`
   - `buildCommand`: `cd web && npm run build && cd .. && node server/scripts/build-vercel.mjs`
   - `outputDirectory`: `web/dist`
   - `rewrites`: `/api/(.*)` → `/api/index.mjs`; everything else → `/index.html`
2. **Env** — add the variables in section 2 (at minimum `DATABASE_URL` + the three Supabase keys + `PENDA_PROVISION_KEY`).
3. **Deploy** — trigger a production deployment (Vercel dashboard, Git push, or the connector's `create_deployment` with `deployment_id` redeploy).
4. **Seed** — once, over HTTPS:
   ```bash
   curl -X POST https://ucc-penda-app.vercel.app/api/ops/seed \
        -H "x-penda-provision-key: $PENDA_PROVISION_KEY"
   ```
   The response reports counts (`{"ok":true,"dialect":"postgres","users":10,"hostels":6,"beds":39,"settings":23}`).
   Seed is idempotent — it skips if `0240000001` exists. A failure comes back as
   `{code:"SEED_FAILED", error:"<cause>"}` (the route is key-protected).
   Do not send `content-type: application/json` with an empty body — Fastify
   rejects it with 400 before the route runs.
5. **Verify** — `node scripts/live-journey.mjs` with `PENDA_API_URL=https://ucc-penda-app.vercel.app`
   (52 checks), and `GET /api/ops/status`.
6. **Harden** — remove `PENDA_PROVISION_KEY` from Vercel after seeding.

---

## 5. Demo accounts (pilot)

| Role | Phone | Password |
|---|---|---|
| Chief administrator | 0240000001 | `Penda#Chief1` |
| Administrator | 0240000002 | `Penda#Admin1` |
| Verification officer | 0240000003 | `Penda#Officer1` |
| Hostel manager ×3 | 0240000010 / 11 / 12 | `Penda#Manager1/2/3` |
| Student ×3 | 0240000020 / 21 / 22 | `Penda#Student1/2/3` |
| Sealed break-glass chief | 0240000009 | (suspended) |

Seeded booking reference: `PENDA-BKG-DEMO01`.

> **Security:** these are pilot credentials. Before any public launch, rotate
> every password through the API (`/api/auth/password/reset`) and unset
> `PENDA_PROVISION_KEY`.

---

## 6. Mobile app (Capacitor 9)

`mobile/` is a Capacitor 9 shell that wraps the built web app for Android and iOS:

```
mobile/capacitor.config.json   appId gh.penda.ucc, appName PENDA, webDir ../web/dist
mobile/package.json            @capacitor/core, cli, android, ios
```

Build flow (requires the Android SDK / Xcode, which are not installed in this
sandbox — the platform projects must be generated on a developer machine):

```bash
cd web && npm run build
cd ../mobile && npm install
npx cap add android && npx cap add ios
npx cap sync
npx cap open android   # or: cd android && ./gradlew assembleDebug
```

Production mobile builds point `server.url` at the Vercel deployment (the PWA
is already installable today; the Capacitor shell adds native packaging and
store distribution).

---

## 7. Rollback

- Vercel keeps every deployment; promote a previous one from the dashboard
  (or redeploy via the connector).
- Database migrations are additive (`IF NOT EXISTS` / guarded drops); to roll
  back a schema change, restore the Supabase point-in-time backup.

---

## 8. Operations runbook

- `GET /api/health` — liveness + active dialect.
- `GET /api/ops/status` — no-secret diagnostics: row counts, seeded flag,
  storage mode, Supabase Auth bridge, baseline catalogue sizes.
- `GET /api/admin/audit` (admin) — every privileged action (FR-048).
- `POST /api/admin/settings` (admin, permission `settings`) — tune fee,
  windows, validity and cadence at runtime; history in `settings_history`.
