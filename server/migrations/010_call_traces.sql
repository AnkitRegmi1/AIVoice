ALTER TABLE calls
  ADD COLUMN caller_phone TEXT,
  ADD COLUMN status       TEXT NOT NULL DEFAULT 'ended' CHECK (status IN ('in_progress', 'ended')),
  ADD COLUMN end_reason   TEXT,
  ADD COLUMN outcome      TEXT,
  ADD COLUMN duration_ms  INTEGER;

-- One row per call from now on. Older code could save a call twice: keep every row, but let only
-- the newest hold the real SID.
UPDATE calls c SET call_sid = c.call_sid || ':duplicate:' || c.id
WHERE EXISTS (
  SELECT 1 FROM calls newer
  WHERE newer.tenant_id = c.tenant_id AND newer.call_sid = c.call_sid AND newer.id > c.id
);
CREATE UNIQUE INDEX idx_calls_tenant_call_sid ON calls(tenant_id, call_sid);

-- What the assistant heard, said and did, and how long each step took.
CREATE TABLE call_events (
  call_id INTEGER NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  at_ms   INTEGER NOT NULL,
  type    TEXT NOT NULL,
  data    JSONB NOT NULL DEFAULT '{}',
  PRIMARY KEY (call_id, seq)
);
