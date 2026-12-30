# PENDA — Architecture & Data Model

## 1. System overview

```
                ┌───────────────────────────────────────────────┐
                │            React PWA (web/)                   │
                │  Customer · Manager · Admin · Chief admin     │
                │  Vite + TypeScript, mobile-first, installable │
                └───────────────┬───────────────────────────────┘
                                │  HTTPS JSON  (Bearer session token)
                ┌───────────────▼───────────────────────────────┐
                │         Fastify + TypeScript API (server/)    │
                │  routes/ · lib/ (security, inventory,         │
                │  settings, payments, http) · audit            │
                └───────────────┬───────────────────────────────┘
                                │  node:sqlite (relational, FK, WAL)
                ┌───────────────▼───────────────────────────────┐
                │   PENDA relational database (server/penda.db) │
                │   users · hostels · rooms · beds · bookings · │
                │   payment_accounts · verification · audit …   │
                └───────────────────────────────────────────────┘
      Integrations (behind interfaces): service-fee provider (simulated/Paystack),
      OpenStreetMap embeds, file storage for photos/documents.
```

Single-origin deployment is supported: when `web/dist` exists the API serves it, so the whole product runs from one port.

## 2. Layering

| Layer | Files | Responsibility |
|---|---|---|
| Transport / HTTP | `routes/*`, `lib/http.ts`, `lib/errors.ts` | Parse & validate (zod), map errors to consistent JSON, set status codes |
| Auth & authorisation | `lib/security.ts` | scrypt password hashing, session tokens (hashed at rest), role + feature-permission guards, audit helper |
| Domain | `lib/inventory.ts`, `lib/settings.ts` | Canonical booking state machine, atomic bed holds, availability computation, configuration access |
| Payments | `lib/payments.ts` | PENDA service-fee provider abstraction (simulated + Paystack). **Fee only.** |
| Persistence | `db/connection.ts`, `db/schema.sql` | `node:sqlite` wrapper, transaction helper, baseline settings & master data, schema |

## 3. Entity-relationship model (ERD)

```
users ──1:N── sessions
users ──1:N── verification_requests
users ──1:N── consents
users ──1:N── payment_accounts ──1:N── payment_account_change_requests
users ──1:N── unlock_entitlements ──N:1── hostels
users ──1:N── service_fee_payments
users ──1:N── notifications
users ──1:N── messages (sender/recipient)
users ──1:N── reviews
users ──1:N── reports / disputes

hostels ──N:1── users (manager_id)
hostels ──N:M── facilities            (hostel_facilities)
hostels ──1:N── room_types ──1:N── rooms ──1:N── beds
hostels ──1:N── media                 (photo | id_document | …)
hostels ──1:N── availability_confirmations
hostels ──1:N── waitlist
hostels ──1:N── reviews
hostels ──1:N── reports

bookings ──N:1── hostels, room_types, rooms, beds, users (booker)
bookings ──1:N── booking_events
bookings ──1:N── disputes ──1:N── dispute_messages
bookings ──N:1── bookings (renewal_of, self-reference)
```

### Data dictionary (key tables)

**users** — `role` ∈ {student, manager, admin, verification_officer, chief_admin}; `status` ∈ {active, sleeping, suspended, pending}; `student_status` ∈ {unverified, pending, verified, rejected}; `permissions` JSON array of staff feature keys; `two_factor_enabled`, `is_chief`, `is_break_glass`, `passkey_required`.

**hostels** — `accommodation_type` ∈ {standard_hostel, homestel}; `status` ∈ {draft, pending_review, live, paused, rejected, expired}; `verification_status` ∈ {unverified, pending, verified, rejected}; `has_authority`, `safety_checklist` JSON (declared), `validity_expires_at`, `last_confirmed_at`.

**room_types** — `capacity_per_room`, `price_amount`, `price_basis` ∈ {month, semester, term, academic_year}, `deposit_amount`, `utilities_note`.

**beds** — unique `code`, `bed_type` ∈ {single, top_bunk, bottom_bunk, bed}, `status` ∈ {available, held, reserved, occupied, offline}.

**bookings** — `reference`, `booking_type` ∈ {booking, reservation}, `status` (the ten canonical states), occupant fields (separate from booker), manager-declared `amount_paid_declared` / `balance_declared` / `balance_deadline`, `payment_deadline`, `hold_expires_at`, `check_in_code`, `terms_accepted_at`, `renewal_of` / `is_renewal`.

**payment_accounts** — `provider_type` ∈ {bank, momo}, `account_number`, `status` ∈ {pending, verified, rejected, superseded}, `is_current`, `verified_by`.

**verification_requests** — `type` ∈ {manager_identity, authority_to_manage, student_status, payment_account_change, liveness}, `status` ∈ {pending, approved, rejected, needs_info}, `reason`, `face_match_score`, `is_relist`.

**audit_log** — actor, role, action, entity type/id, summary, JSON detail, timestamp.

## 4. Canonical booking state machine (FR-159)

```
                 ┌──────────────► Cancelled / Expired
                 │
Pending Booking ─┼─► Receipt Submitted ─► Booking Confirmed ─► Checked In ─► Completed
                 │                       └► Receipt Submitted (manager back to pending)
Pending Reservation ─► Receipt Submitted ─► Reservation Confirmed ─► Checked In / Booking Confirmed
                                          
Any active state ─► Disputed ─► (resolved) Pending/Confirmed/Cancelled/Completed
```

- Allowed transitions are centralised in `ALLOWED_TRANSITIONS`.
- **Bed status is derived**, not hand-edited: `refreshBedStatus(bedId)` recomputes it from active bookings (Checked In/Disputed → occupied; Confirmed/Reservation Confirmed → reserved; Pending*/Receipt Submitted → held; otherwise available unless offline).
- Holds auto-expire: `expireStaleHolds()` moves elapsed `Pending *` bookings to `Expired` and frees the bed.
- **No payment wording** appears in any status (contract test asserts this).

## 5. Availability engine

- `availabilityForHostel(id)` returns counts and a customer label: `Available`, `N spaces remaining`, `1 space remaining`, `Fully booked`.
- Search, listing detail and the manager dashboard all read **the same engine**, so counts cannot diverge.
- `holdBedForBooking` is executed inside a transaction with a status check to prevent double-booking (`409 BED_UNAVAILABLE` on race).

## 6. Configuration (nothing hard-coded)

`settings` table + `settings_history`. Defaults are inserted on first boot; every value is editable from the admin **Settings** page and every change is recorded. Includes service fee, currency, access period, payment provider, unlock limits, payment window, hold limit, listing validity, availability cadence, reminder interval, sleeping-account period, renewal window, stale-listing cadence, campus reference point, terms version, official channels.

## 7. Security architecture

- Passwords: `scrypt` with per-user salt; never returned by any endpoint.
- Sessions: 32-byte random tokens, stored as SHA-256 hashes, 14-day expiry, revocable individually or all at once (used on staff removal / suspension).
- Login throttling: failed-attempt counter, temporary lock after repeated failures.
- Authorisation: role guard on every protected route plus **feature-permission** check for staff features; managers are scoped to their own hostels; students to their own bookings.
- Sensitive data: ID numbers/document references are redacted from staff lists; payment-account numbers are masked to last 4 in the chief-admin list; account numbers are shown to a student only after a paid unlock.
- Audit: `audit()` writes actor, role, action, entity, summary, detail and IP for registrations, listings, bookings, payments, verification decisions, settings changes, staff changes and break-glass use.
