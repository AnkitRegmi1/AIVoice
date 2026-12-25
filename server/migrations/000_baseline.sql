-- Businesses that use the voice agent, matched to calls by the Twilio number that was dialled.
CREATE TABLE IF NOT EXISTS tenants (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  twilio_phone TEXT UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS calls (
  id          SERIAL PRIMARY KEY,
  tenant_id   INTEGER NOT NULL REFERENCES tenants(id),
  call_sid    TEXT,
  caller_name TEXT,
  summary     TEXT,
  transcript  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE calls ADD COLUMN IF NOT EXISTS caller_name TEXT;
CREATE INDEX IF NOT EXISTS idx_calls_tenant_id ON calls(tenant_id);
CREATE INDEX IF NOT EXISTS idx_calls_created_at ON calls(created_at DESC);

CREATE TABLE IF NOT EXISTS appointments (
  id           SERIAL PRIMARY KEY,
  tenant_id    INTEGER NOT NULL REFERENCES tenants(id),
  caller_name  TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  call_sid     TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_appointments_tenant_id ON appointments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_appointments_scheduled_at ON appointments(tenant_id, scheduled_at);

INSERT INTO tenants (id, name) VALUES (1, 'Default Clinic') ON CONFLICT (id) DO NOTHING;
-- The explicit id above does not advance the sequence; without this the next tenant insert collides.
SELECT setval(pg_get_serial_sequence('tenants', 'id'), (SELECT MAX(id) FROM tenants));
