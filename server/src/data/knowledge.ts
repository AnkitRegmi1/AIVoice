import type { KnowledgeMatch, KnowledgeQuery, KnowledgeStore } from "../domain/knowledge-service.ts";
import type { Queryable } from "./database.ts";

export function createKnowledgeStore(db: Queryable) {
  return {
    /**
     * Ranks by similarity in meaning, plus a bonus for the share of the question's words a chunk
     * contains. Rare words weigh more, so a billing code or a name counts and "massage" barely does.
     * Without an embedding, the words alone decide.
     */
    async search(tenantId: number, { question, embedding, indexVersion, keywordWeight, minScore, limit }: KnowledgeQuery): Promise<KnowledgeMatch[]> {
      const { rows } = await db.query(
        `WITH terms AS MATERIALIZED (
           SELECT quote_literal(lexeme)::tsquery AS term
           FROM unnest(tsvector_to_array(to_tsvector('english', $2))) AS lexeme
         ), hits AS MATERIALIZED (
           SELECT c.id, term FROM document_chunks c JOIN terms ON c.search @@ term WHERE c.tenant_id = $1
         ), weights AS MATERIALIZED (
           SELECT term, LN(1 + (SELECT COUNT(*) FROM document_chunks WHERE tenant_id = $1)::float / (1 + COUNT(hits.id))) AS weight
           FROM terms LEFT JOIN hits USING (term)
           GROUP BY term
         ), keywords AS (
           SELECT id, SUM(weight) / (SELECT SUM(weight) FROM weights) AS share
           FROM hits JOIN weights USING (term)
           GROUP BY id
         ), similarities AS (
           SELECT c.id, 1 - (c.embedding <=> $4::vector) AS similarity
           FROM document_chunks c
           JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
           WHERE c.tenant_id = $1 AND d.index_version = $3
         ), candidates AS (
           -- A join would be quadratic here: Postgres cannot estimate how many chunks match.
           SELECT id, MAX(similarity) AS similarity, COALESCE(MAX(share), 0) AS share
           FROM (SELECT id, similarity, NULL AS share FROM similarities UNION ALL SELECT id, NULL, share FROM keywords) AS both_searches
           GROUP BY id
         )
         SELECT d.filename, c.context, c.content, similarity
         FROM candidates
         JOIN document_chunks c USING (id)
         JOIN documents d ON d.id = c.document_id
         WHERE CASE WHEN similarity IS NULL THEN share > 0 ELSE similarity + $5 * share >= $6 END
         ORDER BY COALESCE(similarity, 0) + $5 * share DESC, c.id
         LIMIT $7`,
        [tenantId, question, indexVersion, embedding && JSON.stringify(embedding), keywordWeight, minScore, limit]
      );
      return rows;
    },
  } satisfies KnowledgeStore;
}
