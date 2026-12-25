import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import twilio from "twilio";
import WebSocket from "ws";
import { must, portOf } from "./helpers.ts";

/** What a tool returned, as read back by commandBrain. Each tool fills in the fields it has. */
export interface ToolReply {
  status: string;
  reason?: string;
  guidance?: string;
  name?: string;
  weekday?: string;
  time?: string;
  excerpts?: { source: string; section: string; content: string }[];
  appointment_id?: number;
  appointments?: { appointment_id: number; time: string }[];
  staff?: string;
  options?: string[];
}

/** A text the server asked Twilio to send. */
export interface SentText {
  from: string;
  to: string;
  body: string;
  statusUrl: string;
}

/** A message the server under test sent to Twilio. */
type ServerMessage = { event: "media"; media: { payload: string } } | { event: "mark"; mark: { name: string } } | { event: "clear" };

export interface DialOptions {
  from?: string;
  to?: string;
  playbackMs?: number;
}

/** Plays Twilio's part: signed webhooks, the media stream, playback marks and the REST call to hang up. */
export async function startFakeTwilio({ publicUrl, authToken }: { publicUrl: string; authToken: string }) {
  const calls = new Map<string, FakeCaller>();
  const endedByApi: string[] = [];
  const texts: SentText[] = [];
  let textRefusal: { status: number; code: number } | null = null;

  function acceptText(form: URLSearchParams, response: ServerResponse) {
    if (textRefusal) {
      response.statusCode = textRefusal.status;
      return response.end(JSON.stringify({ code: textRefusal.code, message: "Refused" }));
    }
    texts.push({ from: form.get("From") ?? "", to: form.get("To") ?? "", body: form.get("Body") ?? "", statusUrl: form.get("StatusCallback") ?? "" });
    response.statusCode = 201;
    response.end("{}");
  }

  const api = createServer((request, response) => {
    if (request.url?.endsWith("/Messages.json")) {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => acceptText(new URLSearchParams(body), response));
      return;
    }
    const callSid = must(request.url?.match(/\/Calls\/(.+)\.json$/)?.[1], `unexpected Twilio API request ${request.url}`);
    endedByApi.push(callSid);
    request.resume();
    // The delay matters: a server that closes the stream without waiting for this gets caught.
    request.on("end", () => setTimeout(() => {
      calls.get(callSid)?.endedByTwilio();
      response.end("{}");
    }, 30));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");

  const sign = (url: string, params: Record<string, string> = {}) => twilio.getExpectedTwilioSignature(authToken, url, params);

  return {
    apiUrl: `http://127.0.0.1:${portOf(api)}`,
    endedByApi,
    sign,
    texts,
    /** Make Twilio refuse texts from now on, or accept them again. */
    refuseTexts(refusal: { status: number; code: number } | null) { textRefusal = refusal; },

    /** Twilio's later report about a text it accepted. */
    reportText(server: string, { statusUrl }: SentText, report: Record<string, string>): Promise<Response> {
      return fetch(statusUrl.replace(publicUrl, server), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": sign(statusUrl, report) },
        body: new URLSearchParams(report),
      });
    },

    /** Place a call. `server` is where the app really listens; `publicUrl` is what Twilio signs. */
    async dial(server: string, { from = "+15550001111", to = "+15559990000", playbackMs = 0 }: DialOptions = {}): Promise<FakeCaller> {
      const callSid = `CA${randomUUID().replaceAll("-", "")}`;
      const params = { CallSid: callSid, From: from, To: to };
      const webhook = await fetch(`${server}/voice`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": sign(`${publicUrl}/voice`, params) },
        body: new URLSearchParams(params),
      });
      const twiml = await webhook.text();
      if (webhook.status !== 200) throw new Error(`Webhook returned ${webhook.status}: ${twiml}`);
      const caller = new FakeCaller({ callSid, twiml, playbackMs });
      calls.set(callSid, caller);
      await caller.connect(server.replace(/^http/, "ws"), sign(`${publicUrl}/stream`));
      return caller;
    },

    hangUpAll() {
      for (const call of calls.values()) if (!call.ended) call.hangUp();
    },

    async close() {
      for (const call of calls.values()) call.socket?.terminate();
      await new Promise((resolve) => api.close(resolve));
    },
  };
}

interface QueuedMark {
  name: string;
  timer?: NodeJS.Timeout;
}

export class FakeCaller {
  /** Everything heard so far, as text (see fake-openai.ts). */
  heard = "";
  clears = 0;
  /** "stream_closed" means Twilio plays the apology. */
  ended: "hung_up" | "api" | "stream_closed" | null = null;
  readonly callSid: string;
  readonly streamSid: string;
  readonly twiml: string;
  readonly playbackMs: number;
  socket: WebSocket | undefined;
  #unplayed: QueuedMark[] = [];
  #watchers = new Set<() => void>();

  constructor({ callSid, twiml, playbackMs }: { callSid: string; twiml: string; playbackMs: number }) {
    this.callSid = callSid;
    this.twiml = twiml;
    this.playbackMs = playbackMs;
    this.streamSid = callSid.replace("CA", "MZ");
  }

  /** The stream token the server put in its TwiML. */
  get token(): string {
    return must(this.twiml.match(/name="token" value="([^"]+)"/)?.[1], "the TwiML has no token");
  }

  async connect(wsUrl: string, signature: string): Promise<void> {
    const socket = new WebSocket(`${wsUrl}/stream`, { headers: { "X-Twilio-Signature": signature } });
    this.socket = socket;
    socket.on("message", (raw) => this.#receive(JSON.parse(raw.toString())));
    socket.on("close", () => {
      this.ended ??= "stream_closed";
      this.#changed();
    });
    await once(socket, "open");
    this.#send({ event: "connected" });
    this.#send({
      event: "start",
      start: {
        streamSid: this.streamSid, callSid: this.callSid, customParameters: { token: this.token },
        mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 },
      },
    });
  }

  say(text: string): void {
    this.#send({ event: "media", media: { track: "inbound", payload: Buffer.from(text).toString("base64") } });
  }

  hangUp(): void {
    this.ended ??= "hung_up";
    this.#send({ event: "stop" });
    this.socket?.close();
  }

  endedByTwilio(): void {
    this.ended ??= "api";
    this.socket?.close();
  }

  /** Wait until something has been heard since `from`, and return that text. */
  async hears(pattern: RegExp, { from = 0 } = {}): Promise<string> {
    await this.#until(() => pattern.test(this.heard.slice(from)), `to hear ${pattern}`);
    return this.heard.slice(from);
  }

  /** Wait, like a polite caller, until everything sent so far has been played. */
  finishesListening() {
    return this.#until(() => !this.#unplayed.length, "for playback to finish");
  }

  /** Say something and return the JSON result commandBrain reads back. */
  async ask(command: string): Promise<ToolReply> {
    const from = this.heard.length;
    this.say(command);
    const reply = await this.hears(/RESULT \{.*\}$/s, { from });
    return JSON.parse(reply.slice(reply.indexOf("RESULT ") + 7));
  }

  callEnds() {
    return this.#until(() => this.ended, "the call to end");
  }

  #receive(message: ServerMessage) {
    if (message.event === "media") this.heard += Buffer.from(message.media.payload, "base64").toString();
    if (message.event === "clear") {
      this.clears += 1;
      for (const { timer, name } of this.#unplayed.splice(0)) {
        clearTimeout(timer);
        this.#mark(name); // Twilio reports discarded marks too.
      }
    }
    if (message.event === "mark") {
      const entry: QueuedMark = { name: message.mark.name };
      const delay = this.playbackMs * (this.#unplayed.length + 1);
      if (!delay) this.#mark(entry.name);
      else {
        entry.timer = setTimeout(() => {
          this.#unplayed.splice(this.#unplayed.indexOf(entry), 1);
          this.#mark(entry.name);
          this.#changed();
        }, delay);
        this.#unplayed.push(entry);
      }
    }
    this.#changed();
  }

  #mark(name: string) { this.#send({ event: "mark", mark: { name } }); }
  #send(message: object) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }
  #changed() { for (const check of this.#watchers) check(); }

  #until(condition: () => unknown, description: string, timeoutMs = 20_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#watchers.delete(check);
        reject(new Error(`${this.callSid} timed out waiting ${description}. Heard: ${JSON.stringify(this.heard)}, ended: ${this.ended}`));
      }, timeoutMs);
      const check = () => {
        if (!condition()) return;
        clearTimeout(timer);
        this.#watchers.delete(check);
        resolve();
      };
      this.#watchers.add(check);
      check();
    });
  }
}
