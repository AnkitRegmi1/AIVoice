import type { IndexQueue, QueuedDocument } from "../data/documents.ts";
import { chunkDocument } from "../domain/chunking.ts";
import { INDEX_VERSION, type Embedder } from "../domain/knowledge-service.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import { createPoller } from "./poller.ts";

const MAX_ATTEMPTS = 12;
const LEASE_MS = 300_000;
const TIMEOUT_MS = 240_000;
const BASE_RETRY_MS = 15_000;
const MAX_RETRY_MS = 3_600_000;

/** Splits and embeds uploaded documents in the background, so an OpenAI outage delays indexing but loses nothing. */
export function createDocumentIndexer({ documents, embedder, log, intervalMs = 5_000 }: {
  documents: IndexQueue; embedder: Embedder; log: Log; intervalMs?: number;
}) {
  const stopping = new AbortController();

  async function index(document: QueuedDocument) {
    const chunks = chunkDocument(document.filename, document.text);
    const embeddings = await embedder.embed(
      chunks.map(({ context, content }) => `${context}\n\n${content}`),
      { signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(TIMEOUT_MS)]) }
    );
    await documents.saveIndex(document, chunks.map((chunk, i) => ({ ...chunk, embedding: embeddings[i]! })), INDEX_VERSION);
    log.info({ documentId: document.id, tenantId: document.tenantId, chunks: chunks.length }, "Document indexed");
  }

  /** Returns whether there was a document to index. */
  async function indexNext(): Promise<boolean> {
    const document = await documents.claimForIndexing({ indexVersion: INDEX_VERSION, leaseMs: LEASE_MS });
    if (!document) return false;
    try {
      await index(document);
    } catch (err) {
      const giveUp = document.attempts >= MAX_ATTEMPTS;
      log.error({ err, documentId: document.id, attempt: document.attempts, giveUp }, "document_index_failed");
      await documents.recordFailure(document, {
        error: errorMessage(err).slice(0, 500), giveUp,
        retryInMs: Math.min(BASE_RETRY_MS * 2 ** (document.attempts - 1), MAX_RETRY_MS),
      });
    }
    return true;
  }

  const poller = createPoller(indexNext, {
    intervalMs, onError: (err) => log.error({ err }, "Document indexer could not read its queue"),
  });
  return {
    start: poller.start,
    indexNext,
    /** Gives up on the document in progress; it is picked up again after a restart. */
    async stop() {
      stopping.abort(new Error("Server is stopping"));
      await poller.stop();
    },
  };
}
