# PENDA — Decision Register (D-01 … D-33)

The SRS lists decision items marked **“To be agreed”**. The project owner approved my recommended defaults so the pilot could be built. Every value below that is a number or duration is **administrator-configurable at runtime** (admin → Settings), not hard-coded, so the owner can change it without a code change.

## Confirmed owner decisions (from the blueprint)

| ID | Decision | Resolution |
|---|---|---|
| D-04 | Direct payment outside PENDA | Implemented as the core model: PENDA never collects, holds, transfers, escrows, settles or refunds accommodation money. |
| D-05 | Holds are independent of payment | A bed is held when the student selects it; the hold and payment window are separate from payment. |
| D-19 | Only Student / Hostel Manager / Administrator roles | No agent/intermediary role, dashboard, workflow or commission exists. |
| D-24 | Recipient-change safeguards | Payment-account changes require a fresh verification plus **two different administrator approvals** (dual control). |
| D-27 | Manager-declared receipt only | Manager confirmation is a declaration; UI and exports label amounts “manager-declared, not verified by PENDA”. |

## “To be agreed” items — pilot resolutions

| ID | Item | Pilot resolution (configurable where numeric) |
|---|---|---|
| D-01 | Launch platforms | Responsive **PWA** (Android, iOS, desktop from one codebase) + installable manifest. |
| D-02 | Pilot communities | Seeded UCC-area communities (Kwaprow, Amamoma, Apewosika, Kokoado, Akotokyir, Amisano, Ayensu, Nkanfoa, Ola, Pedu, Duakor, Adisadel, Bakaano, Tantri, Essuekyir) with spelling aliases. Editable in the `communities` table. |
| D-03 | Identity documents / inspection | Manager uploads identity + authority documents; review is **document/manual review**; face match score recorded. Inspection requests are supported by the data model. |
| D-07 | Cancellation rules | Student or manager may cancel a non-completed booking with a reason; the bed is released. Detailed fee/cancellation policy is a business rule to confirm before launch. |
| D-08 | Price basis / deposits | Support per **month / semester / term / academic_year**, plus a caution deposit and utilities note; the listing shows “from” price. |
| D-09 | Reviews | Reviews require a confirmed stay (Checked In / Completed); held for moderation before publishing; manager may reply. |
| D-10 | Support | In-app messaging + disputes (cases) handled by administrators. |
| D-11 | Budget | Out of code scope — hosting/provider budget is an owner decision. |
| D-12 | Legal | Policy/consent artefacts and accurate labelling are built; a Ghanaian lawyer must review before launch. |
| D-13 | Campus reference point | Configurable; default **UCC Main Entrance** (5.1154, −1.2860), labelled in-app. |
| D-15 | Room-sharing rules | Configurable room capacity (1–12) and bed types per room. |
| D-16 | Homestel definition | `homestel` is a supported accommodation type with its own label; Standard Hostel + Homestel are the active pilot types (no Apartment/Residential in the pilot). |
| D-17 | Contact disclosure | Manager contact + exact location + verified payment account are disclosed only after the service fee is paid; pre-unlock messages mask contact details. |
| D-18 | Identity method | Provider-agnostic document/manual review; labelled accurately (never “official UCC verification” without a formal arrangement). |
| D-20 | Service fee amount | Default **GH¢5.00** (setting `service_fee_amount`). |
| D-21 | Access duration | Default **30 days** (setting `access_period_days`). |
| D-22 | Community list | See D-02. |
| D-23 | Fee payment provider | **Simulated** by default; **Paystack** available behind the same interface (set `PAYSTACK_SECRET_KEY` + switch setting). Either way only PENDA’s fee is processed. |
| D-25 | Availability cadence | Default **7 days** (`availability_cadence_days`); manager “Confirm availability today”. |
| D-26 | Hold / booking limits | Default **3 active holds** per account (`hold_limit_active`). |
| D-28 | Role separation / dual control | Distinct admin roles + **per-staff feature permissions**; dual control for account changes; chief administrator manages staff. |
| D-29 | Privacy / consent | Consent captured at registration; ID documents kept private; masking of sensitive values; DPC checklist to be reviewed by counsel. |
| D-30 | Numeric performance targets | Design targets: 500 concurrent users, p95 search < 800 ms, 99.5% uptime, < 1% error rate — to be validated under load before launch. |
| D-31 | Photos / pin verification | Listing photos and pin are reviewed at moderation; verification gate prevents unverified listings going live. |
| D-32 | Safety checklist | Structured declared checklist per listing (`safety_checklist` JSON: fire extinguisher, CCTV, gated, warden, pest control). |
| D-33 | Waitlist / lite caretaker | Waitlist table + `POST /api/waitlist`; caretaker contact per listing with an SMS reminder stub. |

## How to change a value
Sign in as an administrator → **Settings** → edit → **Save**. Each change is written to `settings_history` with the old value, new value, who changed it, when and (optionally) a reason. No code change or redeploy is needed.
