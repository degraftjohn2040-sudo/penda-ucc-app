## Summary
<!-- What does this PR change and why? Link the FR IDs it touches. -->

## Verification
- [ ] `cd server && npx tsc --noEmit` clean
- [ ] `cd web && npx tsc --noEmit` clean
- [ ] `cd server && npm test` (SQLite) — all pass
- [ ] `cd server && npm run test:pg` (Postgres via PGlite) — all pass
- [ ] `cd web && npm run build` succeeds
- [ ] `node server/scripts/build-vercel.mjs && node server/scripts/verify-vercel-bundle.mjs`
- [ ] Live journey against a running API (`node scripts/live-journey.mjs`) — 52/52

## Direct-payment invariant (D-04)
- [ ] No code path collects, holds, transfers, escrows or settles accommodation money
- [ ] No status wording implies PENDA holds or verifies accommodation payment
- [ ] Unlock gating (FR-177) preserved before exact pin / contact / payment account
