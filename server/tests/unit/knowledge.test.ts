import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createKnowledgeService, type KnowledgeQuery } from "../../src/domain/knowledge-service.ts";
import { createOpenAIEmbedder } from "../../src/integrations/openai-embeddings.ts";
import { createPoller } from "../../src/workers/poller.ts";

const signal = AbortSignal.timeout(20_000);

test("a failed embedding falls back to keyword search and says so in the log", async () => {
  const queries: KnowledgeQuery[] = [];
  const logged: object[] = [];
  const record = (details: object) => { logged.push(details); };
  const log = { info: record, warn: record, error: record, child: () => log };
  const store = { search: async (_tenantId: number, query: KnowledgeQuery) => { queries.push(query); return []; } };

  await createKnowledgeService({ store, log, embedder: { embed: async () => { throw new Error("503"); } } }).search(1, "Parking?");
  assert.equal(queries[0]!.embedding, null);
  assert.deepEqual(logged[0], { error: "503" });
  assert.equal((logged[1] as { mode: string }).mode, "keyword");

  await createKnowledgeService({ store, log, embedder: { embed: async () => [[1, 0]] } }).search(1, "Parking?");
  assert.deepEqual(queries[1]!.embedding, [1, 0]);
});

test("embeddings are requested in batches and returned in the order asked", async (t) => {
  const batches: number[] = [];
  let status = 200;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const { input } = JSON.parse(body) as { input: string[] };
    batches.push(input.length);
    const data = input.map((text, index) => ({ index, embedding: [Number(text)] })).reverse();
    response.writeHead(status).end(status === 200 ? JSON.stringify({ data }) : "rate limited");
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const embedder = createOpenAIEmbedder({ apiKey: "k", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });

  const texts = Array.from({ length: 250 }, (_, i) => String(i));
  assert.deepEqual(await embedder.embed(texts, { signal }), texts.map((text) => [Number(text)]));
  assert.deepEqual(batches, [100, 100, 50]);
  assert.deepEqual(await embedder.embed([], { signal }), []);

  status = 429;
  await assert.rejects(embedder.embed(["1"], { signal }), /429: rate limited/);
});

test("a poller never overlaps itself, survives errors, and stops after the work in progress", async () => {
  let active = 0;
  let runs = 0;
  let errors = 0;
  const poller = createPoller(async () => {
    assert.equal(++active, 1);
    await sleep(2);
    active -= 1;
    runs += 1;
    if (runs === 1) throw new Error("database down");
    return runs < 4;
  }, { intervalMs: 60_000, onError: () => { errors += 1; } });
  poller.start();
  poller.nudge();
  while (runs < 4) await sleep(1);
  poller.nudge();
  await poller.stop();
  assert.deepEqual([active, errors], [0, 1]);
  const stoppedAt = runs;
  poller.nudge();
  await sleep(10);
  assert.equal(runs, stoppedAt);
});
