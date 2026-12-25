import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";

/** Increase this when chunking or the embedding model changes: every document is then re-indexed. */
export const INDEX_VERSION = 1;

const QUERY_TIMEOUT_MS = 1_500;
export const MAX_RESULTS = 4;
/** Tune both with `npm run eval:retrieval`. They depend on the embedding model. */
export const KEYWORD_WEIGHT = 0.1;
export const MIN_SCORE = 0.2;

export interface KnowledgeMatch {
  filename: string;
  context: string;
  content: string;
  /** Null when the match came from keywords alone. */
  similarity: number | null;
}

export interface KnowledgeQuery {
  question: string;
  embedding: number[] | null;
  indexVersion: number;
  /** What containing every word of the question adds to a similarity between 0 and 1. */
  keywordWeight: number;
  /** Chunks scoring less are treated as off topic. */
  minScore: number;
  limit: number;
}

export interface KnowledgeStore {
  search(tenantId: number, query: KnowledgeQuery): Promise<KnowledgeMatch[]>;
}

export interface Embedder {
  embed(texts: string[], options: { signal: AbortSignal }): Promise<number[][]>;
}

export function createKnowledgeService({ store, embedder, log }: { store: KnowledgeStore; embedder: Embedder; log: Log }) {
  /** A caller is waiting, so a slow or failed embedding falls back to keyword search. */
  async function embedQuestion(question: string): Promise<number[] | null> {
    try {
      const [embedding] = await embedder.embed([question], { signal: AbortSignal.timeout(QUERY_TIMEOUT_MS) });
      return embedding ?? null;
    } catch (err) {
      log.warn({ error: errorMessage(err) }, "Question could not be embedded; using keyword search only");
      return null;
    }
  }

  return {
    async search(tenantId: number, question: string): Promise<KnowledgeMatch[]> {
      const started = performance.now();
      const embedding = await embedQuestion(question);
      const embedded = performance.now();
      const matches = await store.search(tenantId, {
        question, embedding, indexVersion: INDEX_VERSION, keywordWeight: KEYWORD_WEIGHT, minScore: MIN_SCORE, limit: MAX_RESULTS,
      });
      log.info({
        metric: "knowledge_search", tenantId, mode: embedding ? "hybrid" : "keyword", matches: matches.length,
        topSimilarity: Math.max(0, ...matches.map(({ similarity }) => similarity ?? 0)),
        embedMs: Math.round(embedded - started), searchMs: Math.round(performance.now() - embedded),
      }, "voice_metric");
      return matches;
    },
  };
}

export type KnowledgeService = ReturnType<typeof createKnowledgeService>;
