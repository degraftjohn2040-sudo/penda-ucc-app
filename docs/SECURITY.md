# PENDA — Security & Data-Protection Posture

## Authentication
- Passwords hashed with **scrypt** (random per-user salt, 64-byte key). Password hashes are never returned by any endpoint.
- Sessions use **32-byte random tokens**; only the SHA-256 hash is stored. Sessions have a 14-day expiry and can be revoked individually (`logout`) or all at once (`revokeAllSessions`, used on staff removal and suspension).
- **Login throttling**: failed attempts are counted; the account is temporarily locked after repeated failures.
- **Password recovery** issues a reset token; the response never reveals whether an account exists. In the sandbox a reset token can be surfaced for testing via `PENDA_EXPOSE_RESET_TOKEN=true` (disabled in production).
- Chief-administrator sign-in and **break-glass** use are recorded as security audit events.

## Authorisation
- Every protected route is wrapped with `authenticate(req, reply, roles[])`.
- Staff accounts carry a **JSON permission list** enforced by `requirePermission(...)`; the chief administrator is the only role that can bypass it (and only the chief administrator can change permissions or add/remove staff).
- **Scoping**: managers can only read/modify their own hostels and bookings; students only their own bookings; `canViewBooking` centralises the rule.
- **No self-approval**: a staff member cannot verify their own payment account, and an account change requires **two different** approvers.

## Direct-payment integrity (fraud protection)
- Exact location, manager contact and payment account are returned **only** when the student holds a valid, unexpired unlock entitlement.
- Only **verified** accounts are ever displayed (`status='verified' AND is_current=1`).
- Public listing JSON never contains the account number, and the public `/api/verify` endpoint explicitly reports `payment_account_hidden: true`.
- Every surface that shows an account also shows the warning: pay only to the verified account shown inside PENDA, directly to the manager, outside PENDA.
- Pre-unlock messages mask phone numbers, emails and mobile-money details (`maskContactDetails`).
- Account changes go through `payment_account_change_requests` with `required_approvals = 2`.

## Data protection / privacy
- ID document numbers, Ghana Card numbers and document references are redacted from list responses (`redact`), and `id_document_ref` / `id_number` are explicitly omitted from staff lists.
- Payment-account numbers are masked to the last four digits in the chief-administrator manager list (`maskValue`).
- Private media (`id_document`, `selfie`, `authority_doc`) uses `visibility = 'verification_only'`, separate from public listing photos.
- Consent is recorded at registration (`consents` table).
- Student-status verification is honestly labelled **document / manual review** — the platform never claims official UCC verification.

## Auditability
`audit()` records actor, role, action, entity type/id, human summary, JSON detail and IP for: registration, verification submission/decision, listing create/update/moderate/pause, booking create/receipt/confirm/check-in/complete/cancel/renew, unlock granted, service-fee events, payment-account submission/review/change approvals, settings changes, user status changes, staff add/access/remove/role transfer, impersonation records, break-glass use and chief sign-in. The audit log is viewable in the admin portal.

## Input validation & error handling
- All request bodies are validated with **zod**; validation failures return `422` with field-level detail.
- Database uses `PRAGMA foreign_keys = ON` and `CHECK` constraints (e.g. allowed booking statuses, price basis, account types).
- Errors are mapped to consistent JSON `{ error, code }`; internal messages are hidden in production.

## Known hardening items for production
- Add a Content-Security-Policy and security headers (helmet) at the edge.
- Add rate limiting per IP/account on auth and unlock endpoints.
- Replace the simulated Paystack path with live keys + webhook signature verification (currently the webhook trusts `charge.success`; verify the HMAC signature before go-live).
- Enrol real WebAuthn/passkey for the chief administrator (the schema marks `passkey_required`; a full WebAuthn ceremony is a production step).
- Serve over HTTPS only and set `Secure`, `HttpOnly`, `SameSite` on any cookie if cookie sessions are adopted.

Risk note: these are standard hardening steps, not gaps in the core requirements; they should be completed before public launch.
