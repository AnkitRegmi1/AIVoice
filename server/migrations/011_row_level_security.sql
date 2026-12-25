-- Supabase exposes every table in "public" through its REST API to anyone with the anon key, unless
-- row level security is on. Without this, call transcripts and Google refresh tokens are readable.
-- With RLS on and no policies, only the table owner (the role in DATABASE_URL) can read or write.
ALTER TABLE tenants              ENABLE ROW LEVEL SECURITY;
ALTER TABLE calls                ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_events          ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments         ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_info        ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_google_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents            ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks      ENABLE ROW LEVEL SECURITY;
