-- ---------------------------------------------------------------------------
-- PENDA migration 0004: row-level security hardening for the Supabase project.
--
-- The PENDA API server connects with the service role and bypasses RLS, so all
-- business rules (unlock entitlement before exact pin/contact/payment account,
-- booking holds, dual-control payment account changes, etc.) are enforced in
-- the API. For the public anon key every table is fully closed: RLS is enabled,
-- no policies exist, and all privileges are revoked. The only anon-readable
-- objects are the filtered views created in 0005.
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.tables
           WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- Drop every existing policy on public tables (leftovers from the retired
-- prototype); 0004/0005 define the only policies the project needs.
DO $$
DECLARE pol record;
BEGIN
  FOR pol IN SELECT schemaname, tablename, policyname FROM pg_policies WHERE schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END $$;

DROP VIEW IF EXISTS public.hostel_directory CASCADE;
DROP VIEW IF EXISTS public.profiles_public CASCADE;
