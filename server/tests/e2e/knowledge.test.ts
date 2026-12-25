import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { needsDatabase } from "../support/database.ts";
import { commandBrain, type Brain } from "../support/fake-openai.ts";
import { startHarness } from "../support/harness.ts";

const brain: Brain = (input) => {
  const question = input.type === "caller" && input.text.startsWith("search|") ? input.text.slice("search|".length) : null;
  return question ? [{ tool: "search_knowledge", args: { question } }] : commandBrain(input);
};

test("a caller gets an answer from a document uploaded in the dashboard", needsDatabase, async (t) => {
  const h = await startHarness({ brain });
  t.after(() => h.close());
  await h.rows("INSERT INTO documents (tenant_id, filename, raw_text) VALUES (1, 'policies.md', $1)",
    ["# Cancellations\nGive 24 hours notice.\n\n# Parking\nFree behind the building."]);
  while ((await h.rows("SELECT index_state FROM documents"))[0]?.index_state !== "ready") {
    await h.documentIndexer.indexNext();
    await sleep(5);
  }

  const call = await h.dial();
  await call.hears(/AI assistant\./);
  const found = await call.ask("search|Can I call off my visit?");
  assert.deepEqual(found.excerpts, [{ source: "policies.md", section: "policies > Cancellations", content: "Give 24 hours notice." }]);
  assert.equal((await call.ask("search|Do you have wifi?")).status, "no_match");
  call.hangUp();
  await h.settled();
});
