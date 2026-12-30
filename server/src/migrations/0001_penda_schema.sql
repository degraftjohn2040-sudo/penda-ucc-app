-- PENDA PostgreSQL schema (derived from server/src/db/schema.sql by server/src/db/pgdialect.ts)
-- Target: Supabase project penda-ucc (PostgreSQL 17)
-- Apply via Supabase SQL editor, the migration runner (server/src/migrations/run.ts) or `npm run db:pg:migrate`.

CREATE TABLE IF NOT EXISTS users (
  id                SERIAL PRIMARY KEY,
  role              TEXT NOT NULL CHECK (role IN ('student','manager','admin','verification_officer','chief_admin')),
  full_name         TEXT NOT NULL,
  phone             TEXT NOT NULL UNIQUE,
  email             TEXT UNIQUE,
  password_hash     TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','sleeping','suspended','pending')),
  student_index     TEXT,
  student_verified  INTEGER NOT NULL DEFAULT 0,
  student_verified_method TEXT,               -- FR-005A: 'document_review' | 'manual_review' | 'ucc_data_sharing'
  student_status    TEXT NOT NULL DEFAULT 'unverified' CHECK (student_status IN ('unverified','pending','verified','rejected')),
  two_factor_enabled INTEGER NOT NULL DEFAULT 0,
  passkey_required  INTEGER NOT NULL DEFAULT 0,   -- FR-179 chief admin hardware key / passkey
  is_chief          INTEGER NOT NULL DEFAULT 0,
  is_break_glass    INTEGER NOT NULL DEFAULT 0,
  permissions       TEXT NOT NULL DEFAULT '[]',   -- JSON array for staff feature access (FR-179)
  added_by          INTEGER REFERENCES users(id),
  suspension_reason TEXT,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until      TEXT,
  last_sign_in_at   TEXT,
  created_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

CREATE TABLE IF NOT EXISTS sessions (
  id          SERIAL PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id   TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS consents (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,                  -- FR-052 D-29 privacy/consent
  version     TEXT NOT NULL,
  granted_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  revoked_at  TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  value_type  TEXT NOT NULL DEFAULT 'string',
  category    TEXT NOT NULL DEFAULT 'general',
  label       TEXT NOT NULL,
  description TEXT,
  updated_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_by  INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS settings_history (
  id          SERIAL PRIMARY KEY,
  key         TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT,
  changed_by  INTEGER REFERENCES users(id),
  changed_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  reason      TEXT
);

CREATE TABLE IF NOT EXISTS facilities (
  id        SERIAL PRIMARY KEY,
  name      TEXT NOT NULL UNIQUE,
  category  TEXT NOT NULL DEFAULT 'general',
  icon      TEXT
);

CREATE TABLE IF NOT EXISTS communities (
  id        SERIAL PRIMARY KEY,
  name      TEXT NOT NULL UNIQUE,
  aliases   TEXT NOT NULL DEFAULT '[]',       -- JSON array, spelling assistance FR-076
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS institutions (
  id        SERIAL PRIMARY KEY,
  name      TEXT NOT NULL UNIQUE,
  short_name TEXT,
  latitude  DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  reference_point TEXT,                       -- FR-123 / D-13 configurable campus reference
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS verification_requests (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('manager_identity','authority_to_manage','student_status','payment_account_change','liveness')),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','needs_info')),
  payload       TEXT NOT NULL DEFAULT '{}',   -- JSON (never shown in staff lists per FR-064)
  id_document_ref TEXT,                       -- opaque reference; images stay private
  submitted_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  reviewed_by   INTEGER REFERENCES users(id),
  reviewed_at   TEXT,
  reason        TEXT,
  face_match_score DOUBLE PRECISION,
  liveness_passed  INTEGER,
  is_relist     INTEGER NOT NULL DEFAULT 0    -- FR-139 fresh face check
);

CREATE INDEX IF NOT EXISTS idx_vreq_user ON verification_requests(user_id);

CREATE INDEX IF NOT EXISTS idx_vreq_type ON verification_requests(type, status);

CREATE TABLE IF NOT EXISTS hostels (
  id                SERIAL PRIMARY KEY,
  manager_id        INTEGER NOT NULL REFERENCES users(id),
  name              TEXT NOT NULL,
  slug              TEXT NOT NULL UNIQUE,
  description       TEXT NOT NULL DEFAULT '',
  accommodation_type TEXT NOT NULL DEFAULT 'standard_hostel'
                    CHECK (accommodation_type IN ('standard_hostel','homestel')),
  community         TEXT NOT NULL DEFAULT '',
  digital_address   TEXT NOT NULL DEFAULT '',
  address           TEXT NOT NULL DEFAULT '',
  latitude          DOUBLE PRECISION,
  longitude         DOUBLE PRECISION,
  rules             TEXT NOT NULL DEFAULT '',
  safety_checklist  TEXT NOT NULL DEFAULT '{}',   -- FR-032 structured items, declared vs verified
  caretaker_name    TEXT,
  caretaker_phone   TEXT,
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','pending_review','live','paused','rejected','expired')),
  verification_status TEXT NOT NULL DEFAULT 'unverified'
                    CHECK (verification_status IN ('unverified','pending','verified','rejected')),
  has_authority     INTEGER NOT NULL DEFAULT 0,
  authority_note    TEXT,
  rejection_reason  TEXT,
  total_capacity    INTEGER NOT NULL DEFAULT 0,
  published_at      TEXT,
  verified_at       TEXT,
  last_confirmed_at TEXT,                          -- FR-025 availability confirmation cadence
  validity_expires_at TEXT,                        -- FR-141
  created_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_hostels_manager ON hostels(manager_id);

CREATE INDEX IF NOT EXISTS idx_hostels_status ON hostels(status);

CREATE INDEX IF NOT EXISTS idx_hostels_community ON hostels(community);

CREATE TABLE IF NOT EXISTS hostel_facilities (
  hostel_id   INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  facility_id INTEGER NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  PRIMARY KEY (hostel_id, facility_id)
);

CREATE TABLE IF NOT EXISTS room_types (
  id                SERIAL PRIMARY KEY,
  hostel_id         INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  capacity_per_room INTEGER NOT NULL DEFAULT 1 CHECK (capacity_per_room > 0),
  price_amount      DOUBLE PRECISION NOT NULL DEFAULT 0,
  price_basis       TEXT NOT NULL DEFAULT 'academic_year'
                    CHECK (price_basis IN ('month','semester','term','academic_year')),
  deposit_amount    DOUBLE PRECISION NOT NULL DEFAULT 0,       -- caution deposit, part of total cost (FR-121)
  utilities_note    TEXT NOT NULL DEFAULT '',
  is_active         INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_roomtypes_hostel ON room_types(hostel_id);

CREATE TABLE IF NOT EXISTS rooms (
  id           SERIAL PRIMARY KEY,
  hostel_id    INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  floor        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_rooms_hostel ON rooms(hostel_id);

CREATE TABLE IF NOT EXISTS beds (
  id          SERIAL PRIMARY KEY,
  hostel_id   INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  room_id     INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  code        TEXT NOT NULL UNIQUE,
  label       TEXT NOT NULL DEFAULT 'Bed',
  bed_type    TEXT NOT NULL DEFAULT 'single'
              CHECK (bed_type IN ('single','top_bunk','bottom_bunk','bed')),
  status      TEXT NOT NULL DEFAULT 'available'
              CHECK (status IN ('available','held','reserved','occupied','offline')),
  updated_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_beds_hostel ON beds(hostel_id);

CREATE INDEX IF NOT EXISTS idx_beds_room ON beds(room_id);

CREATE INDEX IF NOT EXISTS idx_beds_status ON beds(status);

CREATE TABLE IF NOT EXISTS media (
  id          SERIAL PRIMARY KEY,
  hostel_id   INTEGER REFERENCES hostels(id) ON DELETE CASCADE,
  room_type_id INTEGER REFERENCES room_types(id) ON DELETE SET NULL,
  booking_id  INTEGER,
  kind        TEXT NOT NULL CHECK (kind IN ('photo','id_document','selfie','authority_doc','receipt','dispute_evidence')),
  visibility  TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private','verification_only')),
  filename    TEXT NOT NULL,
  original_name TEXT,
  mime        TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL DEFAULT 0,
  is_primary  INTEGER NOT NULL DEFAULT 0,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  uploaded_by INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  removed_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_media_hostel ON media(hostel_id, kind, visibility);

CREATE TABLE IF NOT EXISTS payment_accounts (
  id                SERIAL PRIMARY KEY,
  manager_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_type     TEXT NOT NULL CHECK (provider_type IN ('bank','momo')),
  account_name      TEXT NOT NULL,
  account_number    TEXT NOT NULL,
  bank_name         TEXT NOT NULL DEFAULT '',
  branch            TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','verified','rejected','superseded')),
  is_current        INTEGER NOT NULL DEFAULT 1,
  verified_by       INTEGER REFERENCES users(id),
  verified_at       TEXT,
  rejection_reason  TEXT,
  created_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_payacct_manager ON payment_accounts(manager_id, is_current);

CREATE TABLE IF NOT EXISTS payment_account_change_requests (
  id                SERIAL PRIMARY KEY,
  manager_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_account_id INTEGER REFERENCES payment_accounts(id) ON DELETE CASCADE,
  proposed_payload  TEXT NOT NULL,             -- JSON of proposed account
  reason            TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','approved','rejected','cancelled')),
  required_approvals INTEGER NOT NULL DEFAULT 2,
  approvals_count   INTEGER NOT NULL DEFAULT 0,
  first_approver_id INTEGER REFERENCES users(id),
  first_approved_at TEXT,
  decided_by        INTEGER REFERENCES users(id),
  decided_at        TEXT,
  decision_note     TEXT,
  created_at        TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS service_fee_payments (
  id           SERIAL PRIMARY KEY,
  reference    TEXT NOT NULL UNIQUE,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  hostel_id    INTEGER REFERENCES hostels(id),
  purpose      TEXT NOT NULL DEFAULT 'unlock' CHECK (purpose IN ('unlock')),
  amount       DOUBLE PRECISION NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'GHS',
  provider     TEXT NOT NULL DEFAULT 'simulated',
  provider_ref TEXT,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','paid','failed','abandoned')),
  paid_at      TEXT,
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  metadata     TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_sfp_user ON service_fee_payments(user_id);

CREATE TABLE IF NOT EXISTS unlock_entitlements (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hostel_id    INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  payment_id   INTEGER REFERENCES service_fee_payments(id),
  granted_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT
);

CREATE INDEX IF NOT EXISTS idx_ent_user_hostel ON unlock_entitlements(user_id, hostel_id);

CREATE TABLE IF NOT EXISTS unlock_events (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  hostel_id   INTEGER NOT NULL REFERENCES hostels(id),
  entitlement_id INTEGER,
  device_id   TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  flagged     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_unlock_events_user ON unlock_events(user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_unlock_events_device ON unlock_events(device_id, created_at);

CREATE TABLE IF NOT EXISTS bookings (
  id                  SERIAL PRIMARY KEY,
  reference           TEXT NOT NULL UNIQUE,
  hostel_id           INTEGER NOT NULL REFERENCES hostels(id),
  room_id             INTEGER NOT NULL REFERENCES rooms(id),
  room_type_id        INTEGER NOT NULL REFERENCES room_types(id),
  bed_id              INTEGER NOT NULL REFERENCES beds(id),
  booking_type        TEXT NOT NULL DEFAULT 'booking' CHECK (booking_type IN ('booking','reservation')),
  status              TEXT NOT NULL DEFAULT 'Pending Booking'
                      CHECK (status IN (
                        'Pending Booking','Booking Confirmed','Pending Reservation',
                        'Receipt Submitted','Reservation Confirmed','Checked In',
                        'Completed','Cancelled','Expired','Disputed')),
  booker_user_id      INTEGER NOT NULL REFERENCES users(id),

  occupant_is_self    INTEGER NOT NULL DEFAULT 1,
  occupant_name       TEXT NOT NULL,
  occupant_phone      TEXT NOT NULL DEFAULT '',
  occupant_email      TEXT NOT NULL DEFAULT '',
  occupant_index      TEXT NOT NULL DEFAULT '',
  occupant_relation   TEXT NOT NULL DEFAULT '',
  occupant_is_minor   INTEGER NOT NULL DEFAULT 0,
  consent_confirmed   INTEGER NOT NULL DEFAULT 0,

  price_amount        DOUBLE PRECISION NOT NULL DEFAULT 0,
  deposit_amount      DOUBLE PRECISION NOT NULL DEFAULT 0,
  amount_paid_declared DOUBLE PRECISION NOT NULL DEFAULT 0,
  balance_declared    DOUBLE PRECISION NOT NULL DEFAULT 0,
  balance_deadline    TEXT,
  manager_notes       TEXT NOT NULL DEFAULT '',
  receipt_status      TEXT NOT NULL DEFAULT 'none' CHECK (receipt_status IN ('none','submitted','reviewed')),

  payment_deadline    TEXT,
  hold_expires_at     TEXT,
  check_in_code       TEXT,
  arrival_date        TEXT,
  arrival_time        TEXT,
  arrival_notes       TEXT,
  terms_accepted_at   TEXT,
  terms_version       TEXT,

  renewal_of          INTEGER REFERENCES bookings(id),
  is_renewal          INTEGER NOT NULL DEFAULT 0,

  created_at          TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at          TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  confirmed_at        TEXT,
  checked_in_at       TEXT,
  completed_at        TEXT,
  cancelled_at        TEXT,
  cancelled_by        INTEGER REFERENCES users(id),
  cancellation_reason TEXT,
  expired_at          TEXT
);

CREATE INDEX IF NOT EXISTS idx_bookings_hostel ON bookings(hostel_id);

CREATE INDEX IF NOT EXISTS idx_bookings_bed ON bookings(bed_id);

CREATE INDEX IF NOT EXISTS idx_bookings_booker ON bookings(booker_user_id);

CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

CREATE TABLE IF NOT EXISTS booking_events (
  id          SERIAL PRIMARY KEY,
  booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT,
  action      TEXT NOT NULL DEFAULT '',
  actor_id    INTEGER REFERENCES users(id),
  actor_role  TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_booking_events ON booking_events(booking_id);

CREATE TABLE IF NOT EXISTS inspection_requests (
  id           SERIAL PRIMARY KEY,
  hostel_id    INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  student_id   INTEGER NOT NULL REFERENCES users(id),
  booking_id   INTEGER REFERENCES bookings(id),
  status       TEXT NOT NULL DEFAULT 'requested'
               CHECK (status IN ('requested','scheduled','completed','declined','cancelled')),
  preferred_date TEXT,
  scheduled_for TEXT,
  report       TEXT,
  handled_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS reviews (
  id           SERIAL PRIMARY KEY,
  hostel_id    INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  booking_id   INTEGER REFERENCES bookings(id),
  student_id   INTEGER NOT NULL REFERENCES users(id),
  rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title        TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected')),
  manager_reply TEXT,
  manager_reply_at TEXT,
  rejection_reason TEXT,
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  published_at TEXT
);

CREATE TABLE IF NOT EXISTS reports (
  id           SERIAL PRIMARY KEY,
  reporter_id  INTEGER REFERENCES users(id),
  hostel_id    INTEGER REFERENCES hostels(id) ON DELETE CASCADE,
  category     TEXT NOT NULL CHECK (category IN ('fake_listing','wrong_photos','impersonation','payment_account','safety','other')),
  description  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','under_review','resolved','dismissed')),
  resolution   TEXT,
  resolved_by  INTEGER REFERENCES users(id),
  resolved_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS disputes (
  id           SERIAL PRIMARY KEY,
  reference    TEXT NOT NULL UNIQUE,
  booking_id   INTEGER REFERENCES bookings(id),
  opened_by    INTEGER NOT NULL REFERENCES users(id),
  category     TEXT NOT NULL DEFAULT 'other',
  description  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open'
               CHECK (status IN ('open','awaiting_student','awaiting_manager','escalated','resolved','closed')),
  assigned_to  INTEGER REFERENCES users(id),
  resolution   TEXT,
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  resolved_at  TEXT
);

CREATE TABLE IF NOT EXISTS dispute_messages (
  id          SERIAL PRIMARY KEY,
  dispute_id  INTEGER NOT NULL REFERENCES disputes(id) ON DELETE CASCADE,
  sender_id   INTEGER NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS messages (
  id           SERIAL PRIMARY KEY,
  hostel_id    INTEGER REFERENCES hostels(id) ON DELETE CASCADE,
  booking_id   INTEGER REFERENCES bookings(id) ON DELETE CASCADE,
  sender_id    INTEGER NOT NULL REFERENCES users(id),
  recipient_id INTEGER NOT NULL REFERENCES users(id),
  body         TEXT NOT NULL,
  masked       INTEGER NOT NULL DEFAULT 0,     -- FR-113 pre-unlock masked messaging
  filtered     INTEGER NOT NULL DEFAULT 0,     -- anti-abuse contact-filter
  read_at      TEXT,
  created_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_id, read_at);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT 'info',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS waitlist (
  id          SERIAL PRIMARY KEY,
  hostel_id   INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  room_type_id INTEGER REFERENCES room_types(id),
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','notified','expired','cancelled')),
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  notified_at TEXT,
  UNIQUE(hostel_id, user_id, room_type_id)
);

CREATE TABLE IF NOT EXISTS availability_confirmations (
  id             SERIAL PRIMARY KEY,
  hostel_id      INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  manager_id     INTEGER NOT NULL REFERENCES users(id),
  beds_available INTEGER NOT NULL DEFAULT 0,
  note           TEXT NOT NULL DEFAULT '',
  confirmed_at   TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS saved_listings (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hostel_id  INTEGER NOT NULL REFERENCES hostels(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  PRIMARY KEY (user_id, hostel_id)
);

CREATE TABLE IF NOT EXISTS impersonation_reports (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('cloned_listing','fake_page','fake_app','fake_support','manager_impersonation')),
  reference   TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'reported'
              CHECK (status IN ('reported','takedown_requested','removed','rejected')),
  reported_by INTEGER REFERENCES users(id),
  warned_at   TEXT,
  outcome_note TEXT,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  updated_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          SERIAL PRIMARY KEY,
  actor_id    INTEGER REFERENCES users(id),
  actor_role  TEXT,
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  summary     TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '{}',
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id, created_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id         SERIAL PRIMARY KEY,
  identifier TEXT NOT NULL,
  user_id    INTEGER,
  success    INTEGER NOT NULL DEFAULT 0,
  ip         TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);

CREATE TABLE IF NOT EXISTS staff_permissions (
  key         TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);
