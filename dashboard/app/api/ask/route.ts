import { NextResponse } from "next/server";
import { ask } from "@/features/ask/ask";
import { MAX_QUESTION, parseConversation } from "@/features/ask/conversation";
import { AskError, isAskConfigured } from "@/features/ask/openai";
import { mayAsk } from "@/features/ask/question-limit";
import { withUser } from "@/lib/auth/current-user";

export const POST = withUser(async (request, { tenantId, email }) => {
  if (!isAskConfigured()) return NextResponse.json({ error: "Questions are switched off. Set OPENAI_API_KEY for the dashboard." }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { messages?: unknown } | null;
  const messages = parseConversation(body?.messages);
  if (!messages) return NextResponse.json({ error: `Ask a question of up to ${MAX_QUESTION} characters.` }, { status: 400 });
  if (!mayAsk(email)) return NextResponse.json({ error: "That is a lot of questions at once. Wait a few minutes, then ask again." }, { status: 429 });
  try {
    return NextResponse.json(await ask(tenantId, messages));
  } catch (err) {
    if (err instanceof AskError) return NextResponse.json({ error: err.message }, { status: 502 });
    throw err;
  }
});
