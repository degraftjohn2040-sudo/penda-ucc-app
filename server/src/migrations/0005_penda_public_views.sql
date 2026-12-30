-- ---------------------------------------------------------------------------
-- PENDA migration 0005: safe read-only views for the public anon key.
--
-- Design: the anon key has NO direct table access (RLS is enabled with no
-- anon policies and all table privileges are revoked in 0004). Public read
-- access is granted ONLY on the four views below, which run with the view
-- owner's privileges (security_invoker = false) and deliberately omit exact
-- coordinates, addresses, manager contact, caretaker contact and payment
-- account details. An unlocked entitlement is checked and disclosed by the
-- API server (service role), never by a raw Supabase query.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.public_listings AS
SELECT h.id, h.name, h.slug, h.description, h.accommodation_type, h.community,
       h.verification_status, h.status, h.rules, h.last_confirmed_at, h.verified_at,
       (h.caretaker_phone IS NOT NULL) AS caretaker_available,
       (SELECT MIN(rt.price_amount) FROM public.room_types rt WHERE rt.hostel_id = h.id AND rt.is_active = 1) AS price_from,
       (SELECT MAX(rt.price_amount) FROM public.room_types rt WHERE rt.hostel_id = h.id AND rt.is_active = 1) AS price_to,
       (SELECT COUNT(*) FROM public.beds b WHERE b.hostel_id = h.id AND b.status = 'available') AS available_beds
FROM public.hostels h
WHERE h.status = 'live' AND h.verification_status = 'verified';

CREATE OR REPLACE VIEW public.public_media AS
SELECT id, hostel_id, filename, original_name, mime, is_primary, sort_order, storage_key, created_at
FROM public.media
WHERE kind = 'photo' AND visibility = 'public' AND removed_at IS NULL;

CREATE OR REPLACE VIEW public.public_room_types AS
SELECT id, hostel_id, name, capacity_per_room, price_amount, price_basis, deposit_amount, utilities_note
FROM public.room_types WHERE is_active = 1;

CREATE OR REPLACE VIEW public.public_beds AS
SELECT id, hostel_id, room_id, code, label, bed_type, status FROM public.beds WHERE status != 'offline';

CREATE OR REPLACE VIEW public.public_listing_facilities AS
SELECT hf.hostel_id, f.name AS facility, f.category
FROM public.hostel_facilities hf JOIN public.facilities f ON f.id = hf.facility_id
WHERE EXISTS (SELECT 1 FROM public.hostels h WHERE h.id = hf.hostel_id AND h.status = 'live' AND h.verification_status = 'verified');

GRANT SELECT ON public.public_listings, public.public_media, public.public_room_types, public.public_beds, public.public_listing_facilities TO anon;

-- Views run as owner (not security_invoker) so they can read the tables the
-- anon role itself cannot. Only the safe columns listed above are exposed.
ALTER VIEW public.public_listings SET (security_invoker = false);
ALTER VIEW public.public_media SET (security_invoker = false);
ALTER VIEW public.public_room_types SET (security_invoker = false);
ALTER VIEW public.public_beds SET (security_invoker = false);
ALTER VIEW public.public_listing_facilities SET (security_invoker = false);
