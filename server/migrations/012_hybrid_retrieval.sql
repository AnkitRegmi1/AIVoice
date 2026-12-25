CREATE EXTENSION IF NOT EXISTS vector;

-- Uploading a file again replaces it. Files already uploaded twice are all kept, under distinct names.
UPDATE documents d SET filename = d.filename || ' (older copy ' || d.id || ')'
WHERE EXISTS (
  SELECT 1 FROM documents newer
  WHERE newer.tenant_id = d.tenant_id AND newer.filename = d.filename AND newer.id > d.id
);
CREATE UNIQUE INDEX idx_documents_tenant_filename ON documents(tenant_id, filename);

-- The dashboard stores text; the voice server splits and embeds it. This table is the queue between them.
ALTER TABLE documents
  ADD COLUMN revision       INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN index_state    TEXT NOT NULL DEFAULT 'pending' CHECK (index_state IN ('pending', 'ready', 'failed')),
  ADD COLUMN index_version  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN index_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN index_after    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN index_error    TEXT;

-- Existing chunks have no embedding, but keyword search still finds them until they are re-indexed.
ALTER TABLE document_chunks
  ADD COLUMN context   TEXT NOT NULL DEFAULT '',
  ADD COLUMN embedding vector(1536),
  ADD COLUMN search    tsvector NOT NULL GENERATED ALWAYS AS (
    setweight(to_tsvector('english', content), 'A') || setweight(to_tsvector('english', context), 'B')
  ) STORED;

-- No HNSW index on purpose: every search is limited to one business, and scanning its few hundred
-- chunks is fast and exact. An approximate index would lose matches to the business filter.
DROP INDEX IF EXISTS idx_document_chunks_search;
CREATE INDEX idx_document_chunks_search ON document_chunks USING GIN (search);
