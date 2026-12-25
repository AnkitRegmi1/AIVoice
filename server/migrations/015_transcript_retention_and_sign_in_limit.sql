-- NULL keeps transcripts forever.
ALTER TABLE business_info ADD COLUMN transcript_days INTEGER CHECK (transcript_days BETWEEN 1 AND 3650);
ALTER TABLE business_info ALTER COLUMN transcript_days SET DEFAULT 90;
-- A business that already has calls must choose for itself: deleting its transcripts cannot be undone.
UPDATE business_info b SET transcript_days = 90 WHERE NOT EXISTS (SELECT 1 FROM calls c WHERE c.tenant_id = b.tenant_id);

ALTER TABLE calls ADD COLUMN transcript_deleted_at TIMESTAMPTZ;
CREATE INDEX idx_calls_transcript_age ON calls(created_at) WHERE transcript_deleted_at IS NULL;

-- Password guesses. In the database, so that restarting the dashboard or running two does not reset the count.
CREATE TABLE sign_in_attempts (
  id           BIGSERIAL PRIMARY KEY,
  email        TEXT NOT NULL,
  address      TEXT NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE sign_in_attempts ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_sign_in_attempts_time ON sign_in_attempts(attempted_at);
