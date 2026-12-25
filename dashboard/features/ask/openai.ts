/** The same account the voice server uses for calls. Nothing sent here is stored by the API (`store: false`). */

const DEFAULT_MODEL = "gpt-6-luna";
const DEFAULT_URL = "https://api.openai.com/v1/responses";
/** Includes the reasoning that is never shown. */
const MAX_OUTPUT_TOKENS = 8_000;

/** Its message is for the person asking. */
export class AskError extends Error {}

export interface FunctionTool {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: true;
}

export interface FunctionCall {
  type: "function_call";
  call_id: string;
  name: string;
  /** JSON */
  arguments: string;
}

/** Reasoning items and others are passed back untouched, so only their type matters here. */
export type OutputItem = FunctionCall | { type: "message"; content: { type: string; text?: string }[] } | { type: "reasoning" };
export type InputItem = OutputItem | { role: "user" | "assistant"; content: string } | { type: "function_call_output"; call_id: string; output: string };

export const isFunctionCall = (item: OutputItem): item is FunctionCall => item.type === "function_call";

export const isAskConfigured = () => Boolean(process.env.OPENAI_API_KEY?.trim());

interface ApiError { code?: string; type?: string; message?: string }

function explain(status: number, { code = "", type }: ApiError): string {
  if (status === 401 || status === 403) return "OpenAI refused the API key. Check OPENAI_API_KEY for the dashboard.";
  if (/_limit_exceeded$/.test(code) && code !== "rate_limit_exceeded") return "The OpenAI account has reached its spending or usage limit. Raise it at platform.openai.com, then ask again.";
  if (code === "credit_balance_exhausted" || code === "insufficient_quota" || type === "insufficient_quota") return "The OpenAI account has no credit left. Add some at platform.openai.com, then ask again.";
  if (status === 429) return "OpenAI is busy right now. Wait a moment, then ask again.";
  if (code === "model_not_found") return "The OpenAI account cannot use this model. Set OPENAI_CHAT_MODEL to one it can.";
  return "I could not think that through just now. Please ask again.";
}

export async function respond({ instructions, input, tools, schema, mustAnswer, signal }: {
  instructions: string;
  input: InputItem[];
  tools: FunctionTool[];
  /** What the final answer looks like. */
  schema: Record<string, unknown>;
  /** No more looking things up. */
  mustAnswer: boolean;
  signal: AbortSignal;
}): Promise<OutputItem[]> {
  let response: Response;
  try {
    response = await fetch(process.env.OPENAI_RESPONSES_URL?.trim() || DEFAULT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY?.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OPENAI_CHAT_MODEL?.trim() || DEFAULT_MODEL,
        instructions, input, tools,
        tool_choice: mustAnswer ? "none" : "auto",
        reasoning: { effort: "low" },
        text: { format: { type: "json_schema", name: "answer", strict: true, schema } },
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false,
        include: ["reasoning.encrypted_content"],
      }),
      signal,
    });
  } catch (err) {
    console.error("OpenAI could not be reached:", (err as Error).message);
    throw new AskError((err as Error).name === "TimeoutError" ? "That took too long. Try a shorter question." : "I could not reach OpenAI. Please ask again.");
  }
  const body = (await response.json().catch(() => null)) as { output?: OutputItem[]; error?: ApiError | null } | null;
  if (!response.ok || !body?.output) {
    console.error(`OpenAI answered ${response.status}: ${body?.error?.code ?? ""} ${body?.error?.message?.slice(0, 300) ?? ""}`);
    throw new AskError(explain(response.status, body?.error ?? {}));
  }
  return body.output;
}
