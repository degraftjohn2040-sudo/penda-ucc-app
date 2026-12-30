-- ---------------------------------------------------------------------------
-- PENDA migration 0003: Supabase Auth linkage, media → Supabase Storage keys,
-- and helper indexes for the serverless runtime.
--
-- PENDA keeps its own role/permission model (D-19: Student, Hostel Manager,
-- Administrator — plus Verification officer and Chief administrator roles per
-- FR-179). Supabase Auth is used only as the identity provider: the API server
-- verifies the Supabase access token (JWT, aud = authenticated) and maps its
-- `sub` (auth.users.id) to users.auth_user_id. Phone/password sign-in can thus
-- be delegated to Supabase Auth (GoTrue) while all authorisation stays in the
-- PENDA API. Passwords for accounts created by the PENDA API directly (seeded
-- pilot data, chief-created staff) remain PBKDF2 hashes on users.password_hash.
-- ---------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE;
CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON public.users(auth_user_id);

-- Media stored in Supabase Storage (bucket/key) rather than local disk.
ALTER TABLE public.media ADD COLUMN IF NOT EXISTS storage_key TEXT;

-- Supabase Auth mapped sessions: `sessions.auth_user_id` records which
-- Supabase identity opened the session (nullable for password sessions).
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS auth_user_id UUID;

-- AI assistant conversation log (bounded, per-user, no contact details stored).
CREATE TABLE IF NOT EXISTS public.ai_messages (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (to_char((now() at time zone 'utc'), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_user ON public.ai_messages(user_id, id DESC);

-- Fair-use counters for the assistant are derived from ai_messages (user rows today).
CREATE INDEX IF NOT EXISTS idx_ai_messages_user_day ON public.ai_messages(user_id, created_at);

-- Verification of the fee-payment ledger by reference (webhook lookups).
CREATE INDEX IF NOT EXISTS idx_fee_payments_reference ON public.service_fee_payments(reference);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fee_payments_reference ON public.service_fee_payments(reference);

-- Listing moderation queries.
CREATE INDEX IF NOT EXISTS idx_hostels_status ON public.hostels(status, verification_status);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON public.bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_booker ON public.bookings(booker_user_id);

-- RLS: the two new tables are server-only.
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_messages FROM anon;
