/** Tokens by the kinds that are priced differently. */
export interface TokenUsage {
  textIn: number;
  textCached: number;
  textOut: number;
  audioIn: number;
  audioCached: number;
  audioOut: number;
}

/** The parts of a Realtime `response.done` usage object that are billed. Any of them can be missing. */
export interface RealtimeUsage {
  input_token_details?: {
    text_tokens?: number;
    audio_tokens?: number;
    cached_tokens_details?: { text_tokens?: number; audio_tokens?: number };
  };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
}

export const USAGE_KINDS = ["textIn", "textCached", "textOut", "audioIn", "audioCached", "audioOut"] as const satisfies (keyof TokenUsage)[];

/** USD per 1M tokens, from developers.openai.com/api/docs/models/gpt-realtime-2.1 on 2026-12-24. */
const PRICES: Record<string, TokenUsage> = {
  "gpt-realtime-2.1": { textIn: 4, textCached: 0.4, textOut: 24, audioIn: 32, audioCached: 0.4, audioOut: 64 },
};

export const emptyUsage = (): TokenUsage => ({ textIn: 0, textCached: 0, textOut: 0, audioIn: 0, audioCached: 0, audioOut: 0 });

/** Add a response.done usage object to a running total. Cached tokens are a subset of input tokens. */
export function addUsage(total: TokenUsage, usage: RealtimeUsage | null | undefined): TokenUsage {
  const input = usage?.input_token_details ?? {};
  const cached = input.cached_tokens_details ?? {};
  const output = usage?.output_token_details ?? {};
  total.textCached += cached.text_tokens ?? 0;
  total.audioCached += cached.audio_tokens ?? 0;
  total.textIn += (input.text_tokens ?? 0) - (cached.text_tokens ?? 0);
  total.audioIn += (input.audio_tokens ?? 0) - (cached.audio_tokens ?? 0);
  total.textOut += output.text_tokens ?? 0;
  total.audioOut += output.audio_tokens ?? 0;
  return total;
}

/** Null for models without a recorded price: an unknown cost must not be reported as zero. */
export function estimateCostUsd(model: string, usage: TokenUsage): number | null {
  const price = PRICES[model];
  if (!price) return null;
  return USAGE_KINDS.reduce((sum, kind) => sum + (usage[kind] * price[kind]) / 1_000_000, 0);
}
