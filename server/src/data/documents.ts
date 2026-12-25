import type { Chunk } from "../domain/chunking.ts";
import type { Database } from "./database.ts";

const INSERT_BATCH = 100;

export interface QueuedDocument {
  id: number;
  tenantId: number;
  filename: string;
  text: string;
  revision: number;
  attempts: number;
}

export interface EmbeddedChunk extends Chunk {
  embedding: number[];
}

type Claimed = Pick<QueuedDocument, "id" | "tenantId" | "revision">;

/** What the document indexer needs from the store. */
export interface IndexQueue {
  claimForIndexing(options: { indexVersion: number; leaseMs: number }): Promise<QueuedDocument | null>;
  saveIndex(document: Claimed, chunks: EmbeddedChunk[], indexVersion: number): Promise<void>;
  recordFailure(document: Claimed, failure: { error: string; giveUp: boolean; retryInMs: number }): Promise<void>;
}

export function createDocumentStore(db: Database) {
  return {
    /** Lease one document that is new, changed, or indexed by an older version. The lease expires by itself. */
    async claimForIndexing({ indexVersion, leaseMs }) {
      const { rows } = await db.query(
        `UPDATE documents
         SET index_after = NOW() + make_interval(secs => $2), index_attempts = index_attempts + 1
         WHERE id = (
           SELECT id FROM documents
           WHERE (index_state = 'pending' OR (index_state = 'ready' AND index_version < $1)) AND index_after <= NOW()
           ORDER BY index_after LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         RETURNING id, tenant_id AS "tenantId", filename, raw_text AS text, revision, index_attempts AS attempts`,
        [indexVersion, leaseMs / 1000]
      );
      return rows[0] ?? null;
    },

    /** Old chunks stay searchable until the new ones replace them. Skipped if the file changed meanwhile. */
    async saveIndex({ id, tenantId, revision }, chunks, indexVersion) {
      await db.transaction(async (tx) => {
        const { rowCount } = await tx.query(
          `UPDATE documents SET index_state = 'ready', index_version = $3, index_attempts = 0, index_after = NOW(), index_error = NULL
           WHERE id = $1 AND revision = $2`,
          [id, revision, indexVersion]
        );
        if (!rowCount) return;
        await tx.query("DELETE FROM document_chunks WHERE document_id = $1", [id]);
        for (let start = 0; start < chunks.length; start += INSERT_BATCH) {
          const batch = chunks.slice(start, start + INSERT_BATCH);
          await tx.query(
            `INSERT INTO document_chunks (document_id, tenant_id, chunk_index, context, content, embedding)
             SELECT $1, $2, $3 + position - 1, context, content, embedding::vector
             FROM UNNEST($4::text[], $5::text[], $6::text[]) WITH ORDINALITY AS t(context, content, embedding, position)`,
            [id, tenantId, start, batch.map((c) => c.context), batch.map((c) => c.content), batch.map((c) => JSON.stringify(c.embedding))]
          );
        }
      });
    },

    async recordFailure({ id, revision }, { error, giveUp, retryInMs }) {
      await db.query(
        `UPDATE documents SET index_state = $3, index_after = NOW() + make_interval(secs => $4), index_error = $5
         WHERE id = $1 AND revision = $2`,
        [id, revision, giveUp ? "failed" : "pending", retryInMs / 1000, error]
      );
    },
  } satisfies IndexQueue;
}
