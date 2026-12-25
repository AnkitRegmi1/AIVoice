import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer, type WebSocket } from "ws";
import type { ToolOutput } from "../../src/call/tools.ts";
import type { buildSessionUpdate } from "../../src/integrations/openai-realtime.ts";
import { portOf } from "./helpers.ts";

/** What the assistant has to react to. */
export type BrainInput =
  | { type: "greeting" }
  | { type: "caller"; text: string; toolResults?: ToolOutput[] }
  | { type: "tools"; results: ToolOutput[] };

/** One thing the assistant does. */
export interface BrainAction {
  say?: string;
  tool?: string;
  args?: Record<string, unknown>;
  fail?: boolean;
}

export type Brain = (input: BrainInput, session: FakeSession) => BrainAction[];

type SessionSettings = ReturnType<typeof buildSessionUpdate>["session"];

/** An event as the server under test sent it. */
interface ClientEvent {
  type: string;
  session?: SessionSettings;
  audio?: string;
  item?: { output: string };
  response_id?: string;
  audio_end_ms?: number;
}

interface FakeResponse {
  id: string;
  cancelled: boolean;
}

/**
 * A stand-in for the OpenAI Realtime API, speaking its protocol over a real WebSocket.
 *
 * Audio is replaced by text: with AUDIO_FORMAT=pcmu the server passes bytes through untouched, so a
 * "spoken" sentence survives the trip and both ends can read what the other said.
 *
 * `brain(input)` decides what the assistant does. Input is {type: "greeting"}, {type: "caller", text}
 * or {type: "tools", results}. It returns a list of {say}, {tool, args} or {fail: true}.
 */
export async function startFakeOpenAI({ brain, wordDelayMs = 0 }: { brain: Brain; wordDelayMs?: number }) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const connections: FakeSession[] = [];
  server.on("connection", (socket) => connections.push(new FakeSession(socket, brain, wordDelayMs)));
  return {
    url: `ws://127.0.0.1:${portOf(server)}`,
    connections,
    /** Protocol mistakes the real API would have rejected. */
    get protocolErrors() { return connections.flatMap((connection) => connection.protocolErrors); },
    async close() {
      for (const client of server.clients) client.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

let ids = 0;
const nextId = (prefix: string) => `${prefix}_${++ids}`;

export class FakeSession {
  received: ClientEvent[] = [];
  protocolErrors: string[] = [];
  session: SessionSettings | null = null;
  active: FakeResponse | null = null;
  pendingInput: BrainInput | null = { type: "greeting" };
  toolResults: ToolOutput[] = [];
  private readonly socket: WebSocket;
  private readonly brain: Brain;
  private readonly wordDelayMs: number;

  constructor(socket: WebSocket, brain: Brain, wordDelayMs: number) {
    this.socket = socket;
    this.brain = brain;
    this.wordDelayMs = wordDelayMs;
    socket.on("message", (raw) => this.#receive(JSON.parse(raw.toString())));
  }

  drop() { this.socket.terminate(); }

  #send(event: object) {
    if (this.socket.readyState === 1) this.socket.send(JSON.stringify(event));
  }

  #receive(event: ClientEvent): void {
    this.received.push(event);
    switch (event.type) {
      case "session.update":
        this.session = event.session ?? null;
        return this.#send({ type: "session.updated", session: event.session });
      case "input_audio_buffer.append":
        return void this.#hear(Buffer.from(event.audio ?? "", "base64").toString());
      case "conversation.item.create":
        this.toolResults.push(JSON.parse(event.item?.output ?? ""));
        return;
      case "response.create":
        if (this.active) return this.#reject("conversation_already_has_active_response");
        return void this.#respond();
      case "response.cancel":
        if (!this.active || this.active.id !== event.response_id) return this.#reject("response_cancel_not_active");
        this.active.cancelled = true;
        return;
      case "conversation.item.truncate":
        return;
      default:
        return this.#reject(`unknown event ${event.type}`);
    }
  }

  #reject(code: string) {
    this.protocolErrors.push(code);
    this.#send({ type: "error", error: { code } });
  }

  /** Server-side voice detection: one media frame is one complete sentence from the caller. */
  async #hear(text: string) {
    const itemId = nextId("item");
    this.#send({ type: "input_audio_buffer.speech_started", item_id: itemId });
    this.#send({ type: "input_audio_buffer.speech_stopped", item_id: itemId });
    this.#send({ type: "conversation.item.input_audio_transcription.completed", item_id: itemId, transcript: text });
    this.pendingInput = { type: "caller", text };
    while (this.active) await sleep(1);
    this.#respond();
  }

  async #respond() {
    const response: FakeResponse = { id: nextId("resp"), cancelled: false };
    this.active = response;
    this.#send({ type: "response.created", response: { id: response.id } });

    const input: BrainInput = this.pendingInput ?? { type: "tools", results: this.toolResults };
    if (input.type === "caller") input.toolResults = this.toolResults;
    this.pendingInput = null;
    this.toolResults = [];

    let status = "completed";
    for (const action of this.brain(input, this)) {
      if (response.cancelled) break;
      if (action.fail) status = "failed";
      if (action.say) await this.#say(response, action.say);
      if (action.tool) {
        this.#send({
          type: "response.function_call_arguments.done", response_id: response.id,
          call_id: nextId("call"), name: action.tool, arguments: JSON.stringify(action.args ?? {}),
        });
      }
    }
    this.active = null;
    this.#send({
      type: "response.done",
      response: {
        id: response.id, status: response.cancelled ? "cancelled" : status,
        usage: {
          input_token_details: { text_tokens: 1000, audio_tokens: 100, cached_tokens_details: { text_tokens: 900, audio_tokens: 50 } },
          output_token_details: { text_tokens: 20, audio_tokens: 80 },
        },
      },
    });
  }

  async #say(response: FakeResponse, sentence: string) {
    const item = { id: nextId("item"), type: "message", role: "assistant" };
    this.#send({ type: "response.output_item.added", response_id: response.id, item });
    for (const word of sentence.split(/(?<= )/)) {
      if (this.wordDelayMs) await sleep(this.wordDelayMs);
      if (response.cancelled) return;
      this.#send({
        type: "response.output_audio.delta", response_id: response.id, item_id: item.id,
        delta: Buffer.from(word).toString("base64"),
      });
    }
    this.#send({ type: "response.output_audio_transcript.done", response_id: response.id, item_id: item.id, transcript: sentence });
  }
}

/** A receptionist for tests that obeys exact commands, so a test controls every tool call. */
export function commandBrain(input: BrainInput): BrainAction[] {
  if (input.type === "greeting") return [{ say: "Hello, this is Sarah, the AI assistant." }];
  if (input.type === "tools") {
    const last = input.results.at(-1);
    if (last?.status === "saved") return [{ tool: "end_call" }];
    return [{ say: `RESULT ${JSON.stringify(last)}` }];
  }
  const [command, ...rest] = input.text.split("|");
  switch (command) {
    case "check": return [{ tool: "check_availability", args: { date: rest[0], service: rest[1], staff: rest[2] } }];
    case "book": return [{ say: "One sec." }, { tool: "book_appointment", args: { full_name: rest[0], starts_at: rest[1], service: rest[2], staff: rest[3] } }];
    case "list": return [{ tool: "find_my_appointments" }];
    case "cancel": return [{ tool: "cancel_appointment", args: { appointment_id: Number(rest[0]) } }];
    case "move": return [{ tool: "reschedule_appointment", args: { appointment_id: Number(rest[0]), starts_at: rest[1], staff: rest[2] } }];
    case "message": return [{ tool: "take_message", args: { message: rest[0], caller_name: rest[1], callback_number: rest[2] } }];
    case "both": return [{ tool: "find_my_appointments" }, { tool: "check_availability", args: { date: rest[0] } }];
    case "bye": return [{ say: "Have a good day!" }, { tool: "save_call_summary", args: { caller_name: "Test", summary: "Test call." } }];
    case "fail": return [{ fail: true }];
    default: return [{ say: `You said: ${input.text}` }];
  }
}
