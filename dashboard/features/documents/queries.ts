import { query } from "@/lib/database";

export interface KnowledgeDocument {
  id: number;
  filename: string;
  uploaded_at: Date;
  status: "pending" | "ready" | "failed";
}

const COLUMNS = "id, filename, uploaded_at, index_state AS status";

export async function getDocuments(tenantId: number): Promise<KnowledgeDocument[]> {
  return query<KnowledgeDocument>(`SELECT ${COLUMNS} FROM documents WHERE tenant_id = $1 ORDER BY uploaded_at DESC`, [tenantId]);
}

/**
 * Queues the text for the voice server to index (see migration 012). A file with the same name is
 * replaced, and callers get answers from the old version until the new one is ready.
 */
export async function saveDocument(
  tenantId: number,
  { filename, mimeType, text }: { filename: string; mimeType: string | null; text: string }
): Promise<KnowledgeDocument> {
  const [document] = await query<KnowledgeDocument>(
    `INSERT INTO documents (tenant_id, filename, mime_type, raw_text) VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, filename) DO UPDATE SET
       mime_type = EXCLUDED.mime_type, raw_text = EXCLUDED.raw_text, uploaded_at = NOW(),
       revision = documents.revision + 1, index_state = 'pending', index_attempts = 0, index_after = NOW(), index_error = NULL
     RETURNING ${COLUMNS}`,
    [tenantId, filename, mimeType, text]
  );
  return document;
}

export async function deleteDocument(tenantId: number, id: number): Promise<boolean> {
  const rows = await query("DELETE FROM documents WHERE id = $1 AND tenant_id = $2 RETURNING id", [id, tenantId]);
  return rows.length > 0;
}
