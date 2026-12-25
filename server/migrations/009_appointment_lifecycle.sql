-- Cancelling keeps the row (history, and the Google event still has to be removed) and frees the slot.
ALTER TABLE appointments
  ADD COLUMN caller_phone      TEXT,
  ADD COLUMN status            TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  ADD COLUMN updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN revision          INTEGER NOT NULL DEFAULT 1,
  -- Chosen here, not by Google, so retrying a sync can never create a second event.
  ADD COLUMN calendar_event_id TEXT NOT NULL DEFAULT REPLACE(gen_random_uuid()::text, '-', ''),
  -- Existing rows are left alone ('synced'); only new and changed ones enter the queue.
  ADD COLUMN sync_state        TEXT NOT NULL DEFAULT 'synced'
    CHECK (sync_state IN ('pending', 'synced', 'not_connected', 'failed')),
  ADD COLUMN sync_attempts     INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN sync_after        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN sync_error        TEXT;
ALTER TABLE appointments ALTER COLUMN sync_state SET DEFAULT 'pending';

CREATE INDEX idx_appointments_sync_queue ON appointments(sync_after) WHERE sync_state = 'pending';
CREATE INDEX idx_appointments_caller ON appointments(tenant_id, caller_phone) WHERE status = 'booked';

-- Same rule as 007, but a cancelled appointment no longer blocks its slot.
ALTER TABLE appointments DROP CONSTRAINT appointments_no_overlap;
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    tsrange(scheduled_at AT TIME ZONE 'UTC',
            (scheduled_at AT TIME ZONE 'UTC') + INTERVAL '45 minutes', '[)') WITH &&
  ) WHERE (status = 'booked');

-- The voice server and the dashboard both change appointments. Queueing the calendar update here
-- means neither can forget to. sync_after is left alone: it may be a lease held by a running sync.
CREATE FUNCTION appointments_queue_calendar_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision      := OLD.revision + 1;
  NEW.updated_at    := NOW();
  NEW.sync_state    := 'pending';
  NEW.sync_attempts := 0;
  NEW.sync_error    := NULL;
  RETURN NEW;
END $$;

CREATE TRIGGER appointments_queue_calendar_sync
  BEFORE UPDATE OF status, scheduled_at, caller_name ON appointments
  FOR EACH ROW
  WHEN ((OLD.status, OLD.scheduled_at, OLD.caller_name) IS DISTINCT FROM (NEW.status, NEW.scheduled_at, NEW.caller_name))
  EXECUTE FUNCTION appointments_queue_calendar_sync();
