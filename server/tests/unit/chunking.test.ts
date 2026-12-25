import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkDocument } from "../../src/domain/chunking.ts";

test("a chunk knows which document and headings it came from", () => {
  const text = "Intro.\n\n# Policies\n\n## Late fees\nTen dollars.\n\n### Waivers\nAsk us.\n\n## Parking\nFree.\n\n# Prices\n\n## Empty\n";
  assert.deepEqual(chunkDocument("clinic-info_2030.md", text), [
    { context: "clinic info 2030", content: "Intro." },
    { context: "clinic info 2030 > Policies > Late fees", content: "Ten dollars." },
    { context: "clinic info 2030 > Policies > Late fees > Waivers", content: "Ask us." },
    { context: "clinic info 2030 > Policies > Parking", content: "Free." },
  ]);
});

test("long text is cut between sentences, and neighbouring chunks overlap", () => {
  const sentences = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} says something about massage.`);
  const chunks = chunkDocument("a.txt", sentences.join(" ")).map(({ content }) => content);
  assert.ok(chunks.length > 3);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 800, `${chunk.length}`);
    assert.match(chunk, /^Sentence number .*massage\.$/s);
  }
  for (const [i, chunk] of chunks.slice(1).entries()) {
    assert.ok(chunks[i]!.includes(chunk.slice(0, chunk.indexOf(".") + 1)), "starts with a sentence the previous chunk ends with");
  }
  for (const sentence of sentences) assert.ok(chunks.some((chunk) => chunk.includes(sentence)), sentence);
});

test("paragraphs stay whole when they fit, and unbroken text is still limited", () => {
  const paragraphs = ["a", "b", "c"].map((letter) => `${letter.repeat(9)} `.repeat(50).trim());
  assert.deepEqual(chunkDocument("a.txt", paragraphs.join("\n\n")).map(({ content }) => content), paragraphs);
  const unbroken = chunkDocument("a.txt", "🙂".repeat(3_000)).map(({ content }) => content);
  assert.ok(unbroken.every((chunk) => chunk.length <= 800 && !/\ufffd/.test(Buffer.from(chunk).toString())));
  assert.deepEqual(chunkDocument("a.txt", " \n\n "), []);
});
