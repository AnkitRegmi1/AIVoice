ALTER TABLE calls
  -- What the caller wants a person to do, and where to reach them.
  ADD COLUMN staff_request  TEXT,
  ADD COLUMN callback_phone TEXT,
  -- Set when someone has dealt with the call.
  ADD COLUMN handled_at     TIMESTAMPTZ,
  ADD COLUMN handled_by     TEXT;
CREATE INDEX idx_calls_open_requests ON calls(tenant_id) WHERE staff_request IS NOT NULL AND handled_at IS NULL;

ALTER TABLE business_info
  ADD COLUMN alert_phone    TEXT,
  ADD COLUMN text_customers BOOLEAN NOT NULL DEFAULT TRUE;

-- Texts waiting to be sent, and what became of them. The voice server sends them.
CREATE TABLE text_messages (
  id             SERIAL PRIMARY KEY,
  tenant_id      INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE CASCADE,
  call_id        INTEGER REFERENCES calls(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('booked', 'moved', 'cancelled', 'staff_request')),
  to_phone       TEXT NOT NULL,
  -- 'sent' means Twilio accepted it. Only 'delivered' means it arrived.
  state          TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent', 'delivered', 'failed', 'skipped')),
  attempts       INTEGER NOT NULL DEFAULT 0,
  send_after     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (CASE WHEN kind = 'staff_request' THEN call_id ELSE appointment_id END IS NOT NULL)
);
ALTER TABLE text_messages ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_text_messages_queue ON text_messages(send_after) WHERE state = 'pending';
CREATE INDEX idx_text_messages_appointment ON text_messages(appointment_id, id);
CREATE INDEX idx_text_messages_call ON text_messages(call_id, id);
CREATE INDEX idx_text_messages_tenant ON text_messages(tenant_id, created_at);

-- Queued here, like the calendar update, because the voice server and the dashboard both change appointments.
CREATE FUNCTION appointments_queue_text() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO text_messages (tenant_id, appointment_id, kind, to_phone)
  SELECT NEW.tenant_id, NEW.id, TG_ARGV[0], NEW.caller_phone
  FROM business_info b
  WHERE b.tenant_id = NEW.tenant_id AND b.text_customers AND NEW.caller_phone IS NOT NULL AND NEW.scheduled_at > NOW();
  RETURN NULL;
END $$;

CREATE TRIGGER appointments_text_booked AFTER INSERT ON appointments
  FOR EACH ROW WHEN (NEW.status = 'booked') EXECUTE FUNCTION appointments_queue_text('booked');
CREATE TRIGGER appointments_text_moved AFTER UPDATE OF scheduled_at, staff_id ON appointments
  FOR EACH ROW WHEN (NEW.status = 'booked' AND (OLD.scheduled_at, OLD.staff_id) IS DISTINCT FROM (NEW.scheduled_at, NEW.staff_id))
  EXECUTE FUNCTION appointments_queue_text('moved');
CREATE TRIGGER appointments_text_cancelled AFTER UPDATE OF status ON appointments
  FOR EACH ROW WHEN (OLD.status = 'booked' AND NEW.status = 'cancelled') EXECUTE FUNCTION appointments_queue_text('cancelled');
