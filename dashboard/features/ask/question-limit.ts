const WINDOW_MS = 10 * 60_000;
export const MAX_QUESTIONS = 30;

const asked = new Map<string, number[]>();

/**
 * Keeps a stuck browser tab or a stolen session from running up the OpenAI bill. Counted in memory:
 * a restart forgets it, and each copy of the dashboard counts for itself.
 */
export function mayAsk(email: string, now = Date.now()): boolean {
  const recent = (asked.get(email) ?? []).filter((at) => at > now - WINDOW_MS);
  const allowed = recent.length < MAX_QUESTIONS;
  if (allowed) recent.push(now);
  asked.set(email, recent);
  return allowed;
}
