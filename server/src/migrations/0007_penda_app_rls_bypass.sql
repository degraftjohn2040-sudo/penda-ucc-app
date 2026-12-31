-- ---------------------------------------------------------------------------
-- PENDA migration 0007: let the application role read its own data.
--
-- The schema enables row-level security on every table (migration 0004) and
-- ships no permissive policies by design: Penda's authorisation is enforced in
-- the API layer (role checks + audit trail), and the Supabase anon /
-- authenticated roles must see nothing. A role that neither owns the tables
-- nor holds BYPASSRLS, however, sees zero rows on every table when RLS is on
-- — which is exactly what the serverless API ran into.
--
-- Granting BYPASSRLS to the dedicated penda_app login restores access for the
-- API only. anon/authenticated stay policy-less and read the public_* views
-- through the security_barrier views created in 0004/0005.
-- ---------------------------------------------------------------------------
ALTER ROLE penda_app BYPASSRLS;

GRANT USAGE ON SCHEMA public TO penda_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO penda_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO penda_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO penda_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO penda_app;
