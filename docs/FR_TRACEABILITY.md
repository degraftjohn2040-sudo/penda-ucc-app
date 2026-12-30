# PENDA — Functional Requirement Traceability

The blueprint contains **167 numbered functional requirements** (`FR-001`–`FR-185`, with gaps in numbering). FR-131, FR-132 and FR-133 are **deferred to a later phase** per Appendix A. All other areas are implemented below. “Tests” references `server/tests/penda.test.ts` and the live-journey verification run.

## Accounts, authentication, roles
| FR | Requirement | Endpoint(s) / UI | Verification |
|---|---|---|---|
| 001 | Customer registration | `POST /api/auth/register`, `/register` | test: registers new student |
| 002 | Login & logout | `POST /api/auth/login`, `/api/auth/logout` | test: rejects bad creds |
| 003 | Password recovery | `POST /api/auth/password/forgot`, `/reset`, `/forgot-password` | flow implemented |
| 004 | Role separation | role guards in `lib/security.ts`, all routes | tests: student cannot use manager endpoints; officer lacks moderation |
| 005A | Student verification | `POST /api/auth/student-verification`, admin review | labelled document/manual review |
| 005B | Platforms (Android/iPhone/web; portals usable on mobile) | PWA manifest + responsive portals | build + manifest |
| 179 | Chief admin adds/removes staff, sets feature access; passkey; break-glass | `POST /api/chief/staff`, `/access`, `/remove`, `cloud/web /chief` | tests: add/access/remove; non-chief denied; last-chief guard |

## Listings, rooms, media, bed types
| FR | Requirement | Implementation | Verification |
|---|---|---|---|
| 006–011 | Listing details, photos, facilities, rules | `manager.ts` listing CRUD, `media.ts` photo upload | live journey |
| 135–139 | Bulk beds, room types, relist fresh face check | `/room-types`, `/rooms` (bulk beds), `/status relist` | live create-room+beds |
| 171 | Relist / manage listings | `/api/manager/listings/:id/status` | — |

## Verification & authority
| FR | Requirement | Implementation | Verification |
|---|---|---|---|
| 012–014 | Identity, authority, verification status | `verification_requests`, `media.ts` upload | gate blocks unverified listing |
| 140/141 | Verification review, listing validity | admin verification decision; `validity_expires_at` | live 409 on unverified approve |
| 062–064 | ID privacy (IDs withheld from staff lists) | `redact()`, verification list omits ID numbers | code review |
| 119/120 | Authority & dual control | `has_authority`, `payment_account_change_requests` two approvals | test: dual-control two approvers |
| 126 | Data protection / consent | `consents` table | code review |

## Search, filters, map
| FR | Requirement | Implementation | Verification |
|---|---|---|---|
| 015 | Location search | `GET /api/search` | test: filters |
| 016 | Filters (budget, type, facilities, availability, bed type, accessibility) | `/api/search?...` | test: community + max_price |
| 017 | Map results (approximate before unlock) | `map_area.exact=false` + radius | test: masked before unlock |
| 019 | Sort (price, distance, recent) | `/api/search?sort=` | tests: asc/desc sorted |
| 076/172 | Community / hostel-name fuzzy search | `similar()` Levenshtein | test: Kwapra→Kwaprow |
| 174 | Compare / saved | `/api/saved` (compare client-side) | — |
| 021 | Listing detail page | `GET /api/listings/:slug`, `ListingDetail.tsx` | live journey |

## Availability, booking, holds, statuses
| FR | Requirement | Implementation | Verification |
|---|---|---|---|
| 024/026–029 | Capacity, concurrency, references | `inventory.ts`, `bookings.reference` | test: reference + concurrency 409 |
| 049–052 | Capacity & individual bed booking | `beds`, `availabilityForHostel` | live: available beds list |
| 054–056 | Holds, receipt, confirmation | `holdBedForBooking`, `/receipt`, `/confirm` | live journey |
| 068–070 | Live availability labels, clear occupancy | `availabilityForHostel().label` | live search labels |
| 081/082 | Select specific bed; top/bottom bunk | `ListingDetail` bed tiles, `beds.bed_type` | live: beds with bunk types |
| 095–098 | Reservation/booking lifecycle | state machine | live journey |
| 152/153 | Reserve vs Book; payment window | `booking_type`, `payment_deadline` | tests + live countdown |
| 159 | Canonical statuses, no payment wording | `BOOKING_STATUSES`, `ALLOWED_TRANSITIONS` | test: no payment wording |
| 176 | Renewal of same bed | `POST /api/bookings/:id/renew` | test + live eligible path |
| 177 | Book button gating (fee → unlock → guide → Reserve/Book) | `UNLOCK_REQUIRED` 402 guard | test: blocked without unlock |
| 185 | Benefits tied to in-app confirmation | check-in code only when confirmed | live check-in code |

## Inspection, reviews, reports, disputes, notifications
| FR | Requirement | Implementation |
|---|---|---|
| 037/038 | Reviews (moderated, manager reply) | `/api/listings/:id/reviews`, manager reply |
| 040–044 | Disputes / cases | `/disputes/mine`, `/api/admin/cases` |
| 042/043 | Reports | `POST /api/reports`, admin reports list |
| 122 | Notifications | `/api/notifications` + UI |

## Admin, moderation, audit, reports
| FR | Requirement | Implementation | Verification |
|---|---|---|---|
| 045 | Admin dashboard | `GET /api/admin/overview`, `AdminOverview.tsx` | live: totals |
| 046/047 | Listing moderation, user list | `/api/admin/listings*`, `/api/admin/users*` | live + tests |
| 048 | Audit log | `audit()` + `/api/admin/audit` | code review |

## Navigation, identity, owner tools
| FR | Requirement | Implementation |
|---|---|---|
| 057–061, 123 | Distance, walking time, campus reference | `haversineKm`, `walkingMinutes`, campus setting |
| 065–067 | Owner/manager dashboard, listing/room/price management, bookings register | `manager.ts`, `ManagerPortal.tsx` |
| 105/161–163/167–170/175 | Owner dashboard screens, live inventory, register, overview, export | `ManagerOverview`, `ManagerBookings`, CSV export |
| 110–112 | Sold offline, live inventory, caretaker | `/sold-offline`, `/caretaker/notify` |
| 142–147 | Manager payment account, verified recipient, warning | `payment_accounts`, `ManagerPaymentAccount`, warning text |
| 148–158 | Student tools, unlock, receipts | `unlock.ts`, `bookings.ts` |
| 164 | Admin settings with history | `/api/admin/settings` | test: setting + history |
| 178 | Chief admin staff/manager list | `/api/chief/staff`, `ChiefPortal` | test: masked account numbers |

## Anti-abuse, safety, transparency
| FR | Requirement | Implementation | Verification |
|---|---|---|---|
| 073–075 | Messaging, check-in | `support.ts`, `/check-in` | live check-in |
| 113–115 | Contact masking, anti-impersonation | `maskContactDetails`, notices | code review |
| 121 | Total cost shown (rent + deposit) | listing/checkout summary | code review |
| 124/125 | Safety & transparency | safety checklist, direct-payment notices | code review |
| 180 | Single official channel + anti-impersonation notice | `/api/config`, footer/receipt notices | test: config notice |
| 181 | Verified share link + public verify | `/api/verify`, `PublicVerify.tsx` | test: verify hides account no. |
| 182 | Unlock limits / anti-harvesting | unlock limit setting + `unlock_events` | limits code |
| 183 | Impersonation monitoring & takedown | `/api/admin/impersonation*` | code review |
| 184 | Liveness assurance | verification `face_match_score`, `liveness_passed`, relist face check | data model |
| 186– | (none beyond 185) | — | — |

## Deferred (Appendix A)
- **FR-131** owner reliability score — deferred.
- **FR-132** UCC partnership / official student verification — deferred.
- **FR-133** roommate-preference matching — deferred.

## Test summary
- `server/tests/penda.test.ts` — **37 integration tests passing** (auth, search/masking, service fee, bed-level booking, Reserve vs Book, concurrency, receipt/confirm/check-in, renewal, register + CSV, payment account dual control, admin permissions, settings history, chief-admin staff management, public verify, anti-impersonation config).
- Live running stack confirmed: search → mask → unlock → book → receipt → manager confirm → check-in code → my bookings; verification gate blocks unverified approval; officer blocked from moderation; chief-admin staff list; public verify hides account number.
