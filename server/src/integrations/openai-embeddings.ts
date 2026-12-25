import type { Embedder } from "../domain/knowledge-service.ts";

const MODEL = "text-embedding-3-small";
const DIMENSIONS = 1536;
const BATCH = 100;

interface EmbeddingsResponse {
  data: { index: number; embedding: number[] }[];
}

export function createOpenAIEmbedder({ apiKey, url }: { apiKey: string; url: string }): Embedder {
  async function embedBatch(input: string[], signal: AbortSignal): Promise<number[][]> {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODEL, dimensions: DIMENSIONS, input }),
      signal,
    });
    if (!response.ok) throw new Error(`Embedding request failed with ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const { data } = await response.json() as EmbeddingsResponse;
    if (data.length !== input.length) throw new Error(`Asked for ${input.length} embeddings, received ${data.length}`);
    return data.sort((a, b) => a.index - b.index).map(({ embedding }) => embedding);
  }

  return {
    async embed(texts, { signal }) {
      const embeddings: number[][] = [];
      for (let start = 0; start < texts.length; start += BATCH) {
        embeddings.push(...await embedBatch(texts.slice(start, start + BATCH), signal));
      }
      return embeddings;
    },
  };
}
