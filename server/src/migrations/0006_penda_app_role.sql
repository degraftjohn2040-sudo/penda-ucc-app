-- ---------------------------------------------------------------------------
-- PENDA migration 0006: least-privilege application role for the Vercel
-- serverless API. The role can read/write application tables but cannot
-- create roles, create databases, or alter the schema. (The password is NOT
-- stored here — set it out-of-band via the Supabase dashboard / migration and
-- pass it to Vercel as DATABASE_URL; see docs/DEPLOYMENT.md.)
--
-- This file is documentation + idempotent grants for environments that apply
-- the migrations themselves.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'penda_app') THEN
    CREATE ROLE penda_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO penda_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO penda_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO penda_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO penda_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO penda_app;
