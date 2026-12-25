-- Existing businesses must set their actual IANA zone before taking bookings.
ALTER TABLE business_info ADD COLUMN IF NOT EXISTS time_zone TEXT NOT NULL DEFAULT 'UTC';

CREATE EXTENSION IF NOT EXISTS btree_gist;
-- UTC timestamp ranges make the fixed 45-minute duration independent of DST.
-- Existing overlaps deliberately fail this migration; resolve them without deleting data here.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'appointments_no_overlap' AND conrelid = 'appointments'::regclass
  ) THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
    EXCLUDE USING gist (
      tenant_id WITH =,
      tsrange(scheduled_at AT TIME ZONE 'UTC',
              (scheduled_at AT TIME ZONE 'UTC') + INTERVAL '45 minutes', '[)') WITH &&
    );
  END IF;
END $$;
