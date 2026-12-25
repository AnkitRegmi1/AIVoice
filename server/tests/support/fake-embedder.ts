import type { Embedder } from "../../src/domain/knowledge-service.ts";

/** Texts about the same topic get the same vector, whatever words they use. */
const TOPICS = [/cancel|call off/i, /park|leave my car/i, /pric|cost|\$/i];

function embedText(text: string): number[] {
  const vector = new Array<number>(1536).fill(0);
  TOPICS.forEach((topic, i) => { if (topic.test(text)) vector[i] = 1; });
  if (!vector.includes(1)) vector[1535] = 1;
  return vector;
}

export const fakeEmbedder: Embedder = { embed: async (texts) => texts.map(embedText) };
