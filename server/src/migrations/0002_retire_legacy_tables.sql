-- ---------------------------------------------------------------------------
-- PENDA migration 0002: retire the legacy prototype tables that pre-dated the
-- current schema (created by an earlier attempt in the penda-ucc project).
--
-- The authoritative schema (0001_penda_schema.sql) replaces them with:
--   hostels, bookings, rooms, beds, unlocks      -> normalised tables (uuid -> serial ids,
--                                                   unlock_entitlements + unlock_events,
--                                                   service_fee_payments, booking_events)
--   hostel_directory, profiles_public            -> listingPublic() / public verify endpoints
--   platform_settings                            -> settings + settings_history
--   profiles                                     -> users (+ Supabase Auth linkage via auth_user_id)
--   saved_list                                   -> saved_listings
--   messages, notifications, payment_accounts    -> same names, current structure
--   reports, reviews, waitlist, audit_log        -> same names, current structure
--
-- The legacy prototype used uuid primary keys; the current schema uses serial
-- integer ids. A table is therefore legacy iff its `id` column is of type uuid
-- (or it has no `id` column at all, e.g. saved_list/waitlist). This makes the
-- drop precise and idempotent and never touches a table created by 0001.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  legacy text;
  legacy_id_type text;
BEGIN
  FOREACH legacy IN ARRAY ARRAY[
    'audit_log', 'beds', 'bookings', 'hostel_directory', 'hostels', 'messages',
    'notifications', 'payment_accounts', 'platform_settings', 'profiles',
    'profiles_public', 'reports', 'reviews', 'rooms', 'saved_list', 'unlocks', 'waitlist'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = legacy AND table_type = 'BASE TABLE'
    ) THEN
      CONTINUE;
    END IF;

    SELECT data_type INTO legacy_id_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = legacy AND column_name = 'id';

    IF legacy_id_type IS NULL OR legacy_id_type = 'uuid' THEN
      EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', legacy);
    END IF;
  END LOOP;
END $$;
