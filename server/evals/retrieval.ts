/**
 * Measure how well search finds the right passage, using the real chunking, embeddings and SQL.
 * Needs OPENAI_API_KEY (a run costs well under a cent) and TEST_DATABASE_URL, where it creates and
 * drops its own database.
 *
 *   npm run eval:retrieval               compare search methods and settings
 *   npm run eval:retrieval -- --verbose  also list every miss
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { createDatabase } from "../src/data/database.ts";
import { createDocumentStore } from "../src/data/documents.ts";
import { createKnowledgeStore } from "../src/data/knowledge.ts";
import { INDEX_VERSION, KEYWORD_WEIGHT, MAX_RESULTS, MIN_SCORE } from "../src/domain/knowledge-service.ts";
import { errorMessage } from "../src/errors.ts";
import { createOpenAIEmbedder } from "../src/integrations/openai-embeddings.ts";
import { createDocumentIndexer } from "../src/workers/document-indexer.ts";
import { createTestDatabase } from "../tests/support/database.ts";
import { ANSWERABLE, DOCUMENTS, UNANSWERABLE } from "./retrieval-dataset.ts";

const TENANT_ID = 1;
const KEYWORD_WEIGHTS = [0.05, 0.2, 0.3, 0.5];
const MIN_SCORES = [0.1, 0.3, 0.4, 0.5, 0.6];
const { values: { verbose } } = parseArgs({ options: { verbose: { type: "boolean", default: false } } });

const apiKey = process.env.OPENAI_API_KEY?.trim();
if (!apiKey || !process.env.TEST_DATABASE_URL) {
  console.error("Set OPENAI_API_KEY and TEST_DATABASE_URL");
  process.exit(1);
}

const embedder = createOpenAIEmbedder({ apiKey, url: process.env.OPENAI_EMBEDDINGS_URL?.trim() || "https://api.openai.com/v1/embeddings" });
const failures: unknown[] = [];
const log = { info() {}, warn() {}, error: (details: { err?: unknown }) => { failures.push(details.err); }, child: () => log };
const database = await createTestDatabase();
const db = createDatabase({ url: database.url });

try {
  for (const { filename, text } of DOCUMENTS) {
    await db.query("INSERT INTO documents (tenant_id, filename, raw_text) VALUES ($1, $2, $3)", [TENANT_ID, filename, text]);
  }
  const indexer = createDocumentIndexer({ documents: createDocumentStore(db), embedder, log });
  while (await indexer.indexNext());
  if (failures.length) throw new Error(`Indexing failed: ${errorMessage(failures[0])}`);

  const questions = [...ANSWERABLE.map(({ question }) => question), ...UNANSWERABLE];
  const vectors = await embedder.embed(questions, { signal: AbortSignal.timeout(30_000) });
  const embeddingOf = new Map(questions.map((question, i) => [question, vectors[i]!]));
  const store = createKnowledgeStore(db);

  async function measure(label: string, keywordWeight: number, minScore: number, { useEmbeddings = true } = {}) {
    const search = (question: string) => store.search(TENANT_ID, {
      question, embedding: useEmbeddings ? embeddingOf.get(question)! : null,
      indexVersion: INDEX_VERSION, keywordWeight, minScore, limit: MAX_RESULTS,
    });
    const ranks = await Promise.all(ANSWERABLE.map(async ({ question, answer }) => {
      const matches = await search(question);
      return { question, rank: matches.findIndex(({ content }) => content.includes(answer)) + 1 };
    }));
    const offTopic = await Promise.all(UNANSWERABLE.map(async (question) => ({ question, matches: await search(question) })));
    const share = (count: number, total: number) => `${Math.round((100 * count) / total)}%`;
    return {
      row: {
        search: label,
        "found first": share(ranks.filter(({ rank }) => rank === 1).length, ranks.length),
        [`found in top ${MAX_RESULTS}`]: share(ranks.filter(({ rank }) => rank > 0).length, ranks.length),
        "mean reciprocal rank": (ranks.reduce((sum, { rank }) => sum + (rank ? 1 / rank : 0), 0) / ranks.length).toFixed(2),
        "off-topic rejected": share(offTopic.filter(({ matches }) => !matches.length).length, offTopic.length),
      },
      missed: ranks.filter(({ rank }) => !rank).map(({ question }) => question),
      admitted: offTopic.filter(({ matches }) => matches.length)
        .map(({ question, matches }) => `${question} -> ${matches[0]!.context} (${matches[0]!.similarity?.toFixed(2)})`),
    };
  }

  const { rows: [{ chunks }] } = await db.query("SELECT COUNT(*)::int AS chunks FROM document_chunks");
  console.log(`${chunks} chunks, ${ANSWERABLE.length} answerable and ${UNANSWERABLE.length} off-topic questions\n`);
  const current = await measure("hybrid (what callers get)", KEYWORD_WEIGHT, MIN_SCORE);
  const others = [
    await measure("keywords only", 1, 0, { useEmbeddings: false }),
    await measure("meaning only", 0, MIN_SCORE),
    ...await Promise.all(KEYWORD_WEIGHTS.map((weight) => measure(`hybrid, keyword weight ${weight}`, weight, MIN_SCORE))),
    ...await Promise.all(MIN_SCORES.map((score) => measure(`hybrid, minimum score ${score}`, KEYWORD_WEIGHT, score))),
  ];
  console.table([current, ...others].map(({ row }) => row));
  if (verbose) console.log("\nMissed:", current.missed, "\nOff topic but returned:", current.admitted);
} catch (err) {
  console.error(errorMessage(err));
  process.exitCode = 1;
} finally {
  await db.close();
  await database.drop();
}
