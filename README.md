# PENDA — UCC Student Hostel Finder

> **Find • Book • Stay**

PENDA is a student accommodation discovery, contact-unlocking and booking-facilitation platform for the University of Cape Coast (UCC), Cape Coast, Ghana, built from the **PENDA Software Requirements Specification and System Development Blueprint (v1.9)**.

It is implemented as a responsive **React progressive web app** (customer, hostel-manager, administrator and chief-administrator experiences in one installable app) backed by a **Fastify + TypeScript API** and a **relational SQLite database** (`node:sqlite`).

---

## The governing business model (non-negotiable)

PENDA **never collects, holds, transfers, escrows, refunds or guarantees** accommodation rent or deposits. Students pay the **verified manager directly, outside PENDA**. PENDA collects **only its own disclosed service fee**, which unlocks the exact location, verified manager contact and verified payment account for a configured access period.

This is enforced throughout the product:

- Free browsing/search; exact pin, manager contact and payment account are **masked until the fee is paid** (`FR-078/079/113/177`).
- Only **verified** payment accounts are ever displayed (`FR-144`).
- Manager payment confirmation is a **manager declaration**, never “verified by PENDA” (`FR-156/163`).
- No “awaiting payment / part-paid / refunded” status wording; the ten canonical statuses are the only ones used (`FR-159`).
- **No agent/intermediary role** exists (`D-19`).

---

## What is implemented

### Customer (student) journey
- Register / sign in / password recovery (`FR-001`–`003`), student-status verification labelled *document/manual review* (`FR-005A`).
- Free search by hostel name or community with **fuzzy spelling assistance** (`FR-076/172`), filters (type, price, availability, accessibility) and sorting (`FR-015/016/019`).
- Listing detail page: photos, facilities, rules, safety checklist, reviews, **room + bed inventory** with **top/bottom bunk** identification and per-bed availability (`FR-021/081/082`).
- **Service-fee unlock** (`FR-154/177`): amount, access period and what it unlocks are disclosed before payment; simulated provider by default, Paystack provider behind the same interface.
- **Book vs Reserve** as two clearly separate, stored actions (`FR-152`), on a specific bed, for self or **on behalf of another person** (`FR-090`), with the booker/payer captured separately from the occupant.
- Payment window countdown driven by an **administrator-configured default** (`FR-153`), holds and concurrency protection (`FR-026/054/083`).
- Receipt submission (`Receipt Submitted`), manager confirmation (`Booking Confirmed` / `Reservation Confirmed`), check-in with a live **check-in code** (`FR-075/185`), completion, cancellation, renewal of the same bed for next year (`FR-176`), and disputes on in-app confirmed bookings (`FR-040/041/044`).
- Notifications, in-app messaging with **pre-unlock contact masking** (`FR-113`), public “verify a hostel” lookup that never reveals account numbers (`FR-181`).

### Hostel manager portal
- Overview with listings by status, beds free/reserved/taken, requests awaiting action, deadlines and manager-declared balance owing (`FR-065/105/170`).
- Listing CRUD, photos, facilities, **room types and bulk room/bed creation**, pause/reactivate/submit/relist (relist requires a fresh face check) (`FR-066/135`–`139/169`).
- **Bookings & reservations register** with filters, search and a CSV export labelled a *confirmation record* (`FR-168/170`).
- Payment account submission; **changes require two different administrator approvals** (`FR-120/142`–`145`).
- Identity and authority document upload; availability confirmation cadence (`FR-025`).
- Only ever sees and manages **their own** listings.

### Administrator portal
- Dashboard with operational totals and pending tasks (`FR-045`).
- **Verification queue** with approve / reject / request-more-info and a required reason; ID numbers are withheld from lists (`FR-062`–`064`).
- Listing moderation with the **verification gate** before a listing may go live (`FR-012/013/046`).
- Payment-account verification (no self-review) and **dual-control** approval of account changes (`FR-120/143`–`145`).
- Users list, suspend/activate; cases, reports and an **impersonation / takedown tracker** (`FR-043/183`).
- **Settings** for every configurable value — service fee, access period, payment window, listing validity, reminder interval, sleeping-account period, stale-listing cadence, renewal window — all with **change history** (`FR-164`). Nothing is hard-coded.
- **Audit log** (`FR-048`).

### Chief administrator (super administrator)
- Staff & manager list with masked account numbers, 2FA state, last sign-in and who added them (`FR-178`).
- **Only the chief administrator** can add/remove staff and set **feature access**; removal ends sessions at once and keeps audit history; at least one chief administrator must always exist; break-glass account use raises an alert (`FR-179`).
- Verification officers are permission-gated (e.g. they can review verification but cannot moderate listings unless granted).

### Cross-cutting
- Role separation (`student`, `manager`, `admin`, `verification_officer`, `chief_admin`) with **feature permissions** on staff accounts (`FR-179`).
- Audit trail on sensitive actions; consent capture; password hashing (scrypt, per-user salt); session tokens; login throttling.
- Mobile-first responsive design in the approved **navy / white / gold** palette, with a bottom navigation bar on small screens, accessible labels and text-plus-colour statuses.
- PWA manifest + favicon so it installs like an app on Android/iOS.

---

## Architecture

```
penda-ucc-app/
  server/            Fastify + TypeScript API (node:sqlite)
    src/
      db/schema.sql          Relational schema (all SRS Section 8 entities)
      db/connection.ts       DB wrapper + baseline settings/master-data seed
      db/seed.ts             UCC pilot dataset (5 live hostels, managers, students)
      lib/                   security, settings, inventory (canonical states), payments, http
      routes/                auth, listings, unlock, bookings, manager, admin,
                             support, media, public
    tests/penda.test.ts      37 integration tests (vitest + Fastify inject)
  web/               React + Vite + TypeScript PWA
    src/                     api client, auth, design system, pages for every portal
  docs/              ERD, data dictionary, decisions, FR traceability, security & limitations
```

### Canonical booking states (`FR-159`)
`Pending Booking`, `Booking Confirmed`, `Pending Reservation`, `Receipt Submitted`, `Reservation Confirmed`, `Checked In`, `Completed`, `Cancelled`, `Expired`, `Disputed`.

Transitions are enforced in `server/src/lib/inventory.ts`; bed status is derived from active bookings in one place (`refreshBedStatus`), so inventory cannot drift.

---

## Running locally

### 1. API
```bash
cd server
npm install
npm run seed        # creates server/penda.db and seeds the UCC pilot data
npm run dev         # http://localhost:4000
```

### 2. Web app
```bash
cd web
npm install
npm run dev         # http://localhost:5173  (proxies /api and /uploads to :4000)
```
Open http://localhost:5173.

### Tests & checks
```bash
cd server && npm test        # 37 integration tests
cd server && npm run typecheck
cd web && npm run typecheck && npm run build
```

### Production-style single origin
`npm run build` in `web/` produces `web/dist`; the API serves it automatically when present (port 4000).

---

## Demo accounts (seeded)

| Role | Phone | Password |
|---|---|---|
| Chief administrator | `0240000001` | `Penda#Chief1` |
| Administrator | `0240000002` | `Penda#Admin1` |
| Verification officer | `0240000003` | `Penda#Officer1` |
| Hostel manager (Boatengs Lodge / Annex) | `0240000010` | `Penda#Manager1` |
| Hostel manager (Asante Hostel / Oasis) | `0240000011` | `Penda#Manager2` |
| Student | `0240000020` | `Penda#Student1` |
| Student | `0240000021` | `Penda#Student2` |

> The seeded break-glass chief account (`0240000009`) is intentionally **suspended** and disabled by default.

### Try the journey in 60 seconds
1. Sign in as the **student** (`0240000020`).
2. Search “Kwaprow”, open **Boatengs Lodge**, note that the map, manager contact and payment account are masked.
3. **Pay the service fee & unlock** (simulated — GH¢5). Exact location, verified manager contact and verified payment account appear, with the direct-payment and anti-impersonation notices.
4. Pick an **available bed** (top or bottom bunk), **Book this bed**, choose “Book for myself”, accept terms, and place the booking. Note the payment-window countdown.
5. Sign in as the **manager** (`0240000010`), open the **Bookings register**, confirm the booking and check the student in.
6. Back as the student, open **My bookings**, view the **check-in code**, and **Reserve this bed for next academic year**.

---

## Configuration & integrations

- **Service-fee provider:** set `PAYSTACK_SECRET_KEY` (and optionally `PAYSTACK_CALLBACK_URL`) and switch the admin setting `payment_provider` to `paystack` to use real Paystack. Default `simulated` completes instantly for demos/tests. Either way, only PENDA’s fee is processed.
- **Account settings:** all durations and thresholds are in the admin **Settings** page (`FR-164`), with history.
- **Maps:** listing detail embeds OpenStreetMap; the map area is approximate until unlock.
- **Environment variables:** `PORT` (API, default 4000), `PENDA_DB_PATH`, `NODE_ENV`, `PAYSTACK_SECRET_KEY`, `PENDA_EXPOSE_RESET_TOKEN` (dev only, exposes password-reset token for testing).

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design, ERD, data dictionary, booking state machine.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — D-01…D-33 resolutions and the configurable defaults chosen for the pilot.
- [`docs/FR_TRACEABILITY.md`](docs/FR_TRACEABILITY.md) — where each functional-requirement area is implemented and verified.
- [`docs/SECURITY.md`](docs/SECURITY.md) — security controls, threat notes and data-protection posture.
- [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) — what is simulated/stubbed and what needs owner-supplied production credentials.

---

## License

MIT © 2026 degraftjohn2040-sudo
