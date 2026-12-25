import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createDatabase, type Database } from "../../src/data/database.ts";
import { createDocumentStore } from "../../src/data/documents.ts";
import { createKnowledgeStore } from "../../src/data/knowledge.ts";
import { createKnowledgeService, INDEX_VERSION, type Embedder } from "../../src/domain/knowledge-service.ts";
import { createDocumentIndexer } from "../../src/workers/document-indexer.ts";
import { createTestDatabase, needsDatabase } from "../support/database.ts";
import { fakeEmbedder } from "../support/fake-embedder.ts";

const log = { info() {}, warn() {}, error() {}, child: () => log };
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
let beforeEmbedding: () => Promise<void>;
const embedder: Embedder = { embed: async (texts, options) => { await beforeEmbedding(); return fakeEmbedder.embed(texts, options); } };

before(async () => {
  if (needsDatabase.skip) return;
  database = await createTestDatabase();
  db = createDatabase({ url: database.url });
  await db.query("INSERT INTO tenants (id, name) VALUES (27, 'Other')");
});
beforeEach(async () => {
  beforeEmbedding = async () => {};
  await db?.query("DELETE FROM documents");
});
after(async () => {
  await db?.close();
  await database?.drop();
});

const upload = async (filename: string, text: string, tenantId = 1): Promise<number> =>
  (await db.query("INSERT INTO documents (tenant_id, filename, raw_text) VALUES ($1, $2, $3) RETURNING id", [tenantId, filename, text])).rows[0].id;
const documentRow = async (id: number) => (await db.query("SELECT * FROM documents WHERE id = $1", [id])).rows[0];
const indexer = () => createDocumentIndexer({ documents: createDocumentStore(db), embedder, log });
const indexAll = async () => { while (await indexer().indexNext()); };
const search = (question: string, tenantId = 1) =>
  createKnowledgeService({ store: createKnowledgeStore(db), embedder, log }).search(tenantId, question);

test("an uploaded document is found by meaning, by exact words, and never by another business", needsDatabase, async () => {
  await upload("policies.md", "# Cancellations\nGive 24 hours notice.\n\n# Parking\nFree spaces behind the building.\n\n# Codes\nWe bill sports massage as 97124.");
  await upload("private.txt", "Our secret cancellation rule and code 97124.", 27);
  await indexAll();

  const [byMeaning] = await search("Can I call off my visit?");
  assert.equal(byMeaning!.content, "Give 24 hours notice.");
  assert.equal(byMeaning!.context, "policies > Cancellations");
  assert.equal(byMeaning!.similarity, 1);
  assert.equal((await search("Where can I leave my car?"))[0]!.context, "policies > Parking");
  assert.equal((await search("What does 97124 mean?"))[0]!.context, "policies > Codes");
  assert.ok([...await search("cancel"), ...await search("97124")].every(({ filename }) => filename === "policies.md"));
});

test("shared filler words do not make an off-topic chunk a match", needsDatabase, async () => {
  await upload("prices.txt", "Prices for your visit: $90.");
  await indexAll();
  assert.deepEqual(await search("Can I park at your building during my visit?"), []);
});

test("keyword search works while embeddings are down, and on chunks from before migration 012", needsDatabase, async () => {
  await upload("parking.txt", "Parking is free");
  await indexAll();
  beforeEmbedding = async () => { throw new Error("OpenAI is down"); };
  const [match] = await search("Is parking free?");
  assert.deepEqual([match!.content, match!.similarity], ["Parking is free", null]);
  assert.deepEqual(await search("?!"), []);

  beforeEmbedding = async () => {};
  const old = await upload("old.txt", "-");
  await db.query("INSERT INTO document_chunks (document_id, tenant_id, chunk_index, content) VALUES ($1, 1, 0, 'Gift vouchers never expire')", [old]);
  assert.equal((await search("Do vouchers expire?"))[0]!.content, "Gift vouchers never expire");
});

test("replacing a document while it is being indexed never leaves the old text in place", needsDatabase, async () => {
  const id = await upload("policy.txt", "Cancel 24 hours ahead.");
  await indexAll();
  const replace = (text: string) =>
    db.query("UPDATE documents SET raw_text = $2, revision = revision + 1, index_state = 'pending', index_after = NOW() WHERE id = $1", [id, text]);
  await replace("Cancel 36 hours ahead.");
  assert.equal((await search("cancel"))[0]!.content, "Cancel 24 hours ahead.", "the old version answers until the new one is ready");

  beforeEmbedding = async () => { beforeEmbedding = async () => {}; await replace("Cancel 48 hours ahead."); };
  await indexer().indexNext();
  assert.equal((await documentRow(id)).index_state, "pending", "the stale result was dropped");
  await indexAll();
  assert.deepEqual((await search("cancel")).map(({ content }) => content), ["Cancel 48 hours ahead."]);
});

test("an embedding outage is retried later, and given up on visibly", needsDatabase, async () => {
  const id = await upload("policy.txt", "Cancel 24 hours ahead.");
  beforeEmbedding = async () => { throw new Error("503"); };
  await indexAll();
  const waiting = await documentRow(id);
  assert.deepEqual([waiting.index_state, waiting.index_attempts, waiting.index_error], ["pending", 1, "503"]);
  assert.ok(waiting.index_after > new Date());

  await db.query("UPDATE documents SET index_after = NOW(), index_attempts = 11");
  await indexAll();
  assert.equal((await documentRow(id)).index_state, "failed");
});

test("documents indexed by an older version are indexed again, and once is enough", needsDatabase, async () => {
  const id = await upload("policy.txt", "Cancel 24 hours ahead.");
  await indexAll();
  assert.equal(await indexer().indexNext(), false);
  await db.query("UPDATE documents SET index_version = $1", [INDEX_VERSION - 1]);
  assert.equal(await indexer().indexNext(), true);
  assert.equal((await documentRow(id)).index_version, INDEX_VERSION);
});

test("several servers share the queue, and long documents are stored whole and in order", needsDatabase, async () => {
  const lines = Array.from({ length: 2_500 }, (_, i) => `Line ${i} is about something quite ordinary that fills the page.`);
  const id = await upload("long.txt", lines.join("\n"));
  for (let i = 0; i < 5; i++) await upload(`${i}.txt`, `Parking note ${i}`);
  let embedded = 0;
  beforeEmbedding = async () => { embedded += 1; };
  await Promise.all([indexAll(), indexAll(), indexAll()]);
  assert.equal(embedded, 6, "no document was embedded twice");
  const { rows } = await db.query("SELECT chunk_index, content FROM document_chunks WHERE document_id = $1 ORDER BY chunk_index", [id]);
  assert.ok(rows.length > 100);
  assert.deepEqual(rows.map((row) => row.chunk_index), rows.map((_, i) => i));
  assert.match(rows.at(-1).content, /Line 2499/);
});
