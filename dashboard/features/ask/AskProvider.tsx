"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { MAX_MESSAGES, type AskAnswer, type AskMessage, type AskSource } from "@/features/ask/conversation";
import { request } from "@/lib/request";

type Message = AskMessage & { sources?: AskSource[] };

interface Conversation {
  messages: Message[];
  waiting: boolean;
  error: string | null;
  draft: string;
  setDraft: (draft: string) => void;
  send: (question: string) => Promise<void>;
  clear: () => void;
}

const AskContext = createContext<Conversation | null>(null);

/**
 * Lives in the frame, so the conversation survives opening one of its links and coming back. It is only in
 * memory: it names customers, so it should not outlast the tab.
 */
export function AskProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  async function send(question: string) {
    const text = question.trim();
    if (!text || waiting) return;
    const before = messages;
    const asked: Message[] = [...before, { from: "owner", text }];
    setMessages(asked);
    setDraft("");
    setError(null);
    setWaiting(true);
    try {
      const answer = await request<AskAnswer>("/api/ask", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: asked.slice(-MAX_MESSAGES).map(({ from, text }) => ({ from, text })) }),
      });
      setMessages([...asked, { from: "sarah", text: answer.text, sources: answer.sources }]);
    } catch (err) {
      setMessages(before);
      setDraft(text);
      setError((err as Error).message);
    } finally {
      setWaiting(false);
    }
  }

  function clear() {
    setMessages([]);
    setError(null);
  }

  return <AskContext value={{ messages, waiting, error, draft, setDraft, send, clear }}>{children}</AskContext>;
}

export function useAsk(): Conversation {
  const conversation = useContext(AskContext);
  if (!conversation) throw new Error("useAsk needs AskProvider");
  return conversation;
}
