/** Shared by the browser and the server. */

export interface AskSource {
  label: string;
  href: string;
}

export interface AskMessage {
  from: "owner" | "sarah";
  text: string;
}

export interface AskAnswer {
  text: string;
  sources: AskSource[];
}

export const MAX_QUESTION = 500;
const MAX_ANSWER = 4_000;
/** Older messages are dropped, which keeps the cost of a long conversation flat. */
export const MAX_MESSAGES = 11;

/** Returns the conversation, which ends with a question, or null if it is malformed. */
export function parseConversation(value: unknown): AskMessage[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_MESSAGES) return null;
  const messages: AskMessage[] = [];
  for (const item of value as (Partial<AskMessage> | null)[]) {
    if ((item?.from !== "owner" && item?.from !== "sarah") || typeof item.text !== "string") return null;
    const text = item.text.trim();
    if (!text || text.length > (item.from === "owner" ? MAX_QUESTION : MAX_ANSWER)) return null;
    messages.push({ from: item.from, text });
  }
  return messages.at(-1)?.from === "owner" ? messages : null;
}
