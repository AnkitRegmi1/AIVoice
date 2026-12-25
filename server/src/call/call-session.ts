import WebSocket from "ws";
import { openAIToTwilio, twilioToOpenAI } from "./audio.ts";
import { Playback } from "./playback.ts";
import { CallRecorder } from "./recorder.ts";
import { buildInstructions } from "./prompt.ts";
import type { Toolset } from "./tools.ts";
import type { Config } from "../config.ts";
import type { Business } from "../data/businesses.ts";
import type { CallStore } from "../data/calls.ts";
import { buildSessionUpdate, type FunctionCall, type RealtimeEvent, type RealtimeResponse } from "../integrations/openai-realtime.ts";
import type { CallClaims, TwilioGateway, TwilioMessage } from "../integrations/twilio.ts";
import type { Log } from "../log.ts";

const START_TIMEOUT_MS = 5_000;
const SETUP_TIMEOUT_MS = 10_000;
const GOODBYE_TIMEOUT_MS = 20_000;
const MAX_FAILED_RESPONSES = 3;
const POLICY_VIOLATION = 1008;

/** The part of a WebSocket a call uses, so tests can drive exact event orders without a network. */
export interface CallSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "message", listener: (raw: { toString(): string }) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  once(event: "open", listener: () => void): unknown;
}

export interface SessionDeps {
  config: Config;
  log: Log;
  twilio: Pick<TwilioGateway, "consumeStreamToken" | "endCall">;
  calls: Pick<CallStore, "start" | "finish">;
  toolset: Toolset;
  loadBusiness: (tenantId: number) => Promise<Business>;
  connectModel: () => CallSocket;
}

/** One optional handler per message, each receiving exactly that message's fields. */
type Handlers<Message, Key extends keyof Message> = {
  [Name in Message[Key] & string]?: (message: Extract<Message, Record<Key, Name>>) => unknown;
};

/**
 * One phone call: bridges Twilio's audio stream and the model's realtime socket.
 *
 * Three rules explain most of the state here:
 * 1. Only one model response may be active. Tool results that need a reply wait their turn (#replyOwed).
 * 2. "Sent" is not "heard". Playback tracks Twilio's marks, so an interruption tells the model
 *    exactly what the caller heard, and hanging up waits for the goodbye to finish playing.
 * 3. close() is the only way out and runs once. It always records the call.
 */
export class CallSession {
  #deps: SessionDeps;
  #log: Log;
  #twilio: CallSocket;
  #model: CallSocket | null = null;
  #recorder: CallRecorder;
  #playback = new Playback();
  #timers = new Set<NodeJS.Timeout>();
  #closed = false;
  #ended = Promise.withResolvers<void>();
  /** Resolves once the call is over and saved. */
  readonly done = this.#ended.promise;

  #call: (CallClaims & { streamSid: string }) | null = null;
  #business: Business | null = null;
  #ready = false;

  #activeResponse: string | null = null; // ID of the response being generated
  #responseRequested = false; // asked for one, not yet told it started
  #cancelled = new Set<string>();
  #replyOwed = false;      // a tool result is waiting for the model to speak
  #callerTurn = false;     // caller is speaking, or their turn has not been answered yet
  #failedResponses = 0;
  #handledTools = new Set<string>();
  #runningTools = new Set<Promise<void>>();
  #speechStarts = new Map<string, number>();
  #speechEndedAt: number | null = null;
  #turn = 0;
  #assistantItems = new Map<string, number>();
  #hangupTimer: NodeJS.Timeout | null = null; // set once the assistant asked to hang up

  constructor(socket: CallSocket, deps: SessionDeps) {
    this.#twilio = socket;
    this.#deps = deps;
    this.#log = deps.log;
    this.#recorder = new CallRecorder({ model: deps.config.openai.model, transcripts: deps.config.call.transcripts });

    socket.on("message", (raw) => this.#dispatch(this.#twilioHandlers, "event", raw));
    socket.on("close", () => this.close("caller_hangup"));
    socket.on("error", (err) => {
      this.#log.warn({ err }, "Twilio socket error");
      this.close("twilio_connection_lost");
    });
    this.#after(START_TIMEOUT_MS, () => { if (!this.#call) this.#reject("Start required"); });
  }

  // ---- Twilio -> us

  #twilioHandlers: Handlers<TwilioMessage, "event"> = {
    start: ({ start }) => {
      if (this.#call) return this.#reject("Duplicate start");
      const claims = this.#deps.twilio.consumeStreamToken(start?.customParameters?.token, start?.callSid);
      if (!claims || !start?.streamSid) return this.#reject("Invalid stream credentials");
      const { encoding, sampleRate, channels } = start.mediaFormat ?? {};
      if (encoding !== "audio/x-mulaw" || sampleRate !== 8000 || channels !== 1) return this.#reject("Unsupported audio format");

      this.#call = { ...claims, streamSid: start.streamSid };
      this.#log = this.#log.child({ callSid: claims.callSid, tenantId: claims.tenantId });
      this.#begin();
    },
    media: ({ media }) => {
      if (!this.#ready || media?.track !== "inbound") return;
      const audio = this.#usesPcmu ? media.payload : twilioToOpenAI(media.payload);
      this.#sendModel({ type: "input_audio_buffer.append", audio });
    },
    mark: ({ mark }) => {
      this.#playback.acknowledge(mark?.name);
      this.#hangUpIfFinished();
    },
    stop: () => this.close("caller_hangup"),
  };

  #begin() {
    const { config, calls, loadBusiness, connectModel } = this.#deps;
    const { tenantId, callSid, callerPhone } = this.#currentCall;
    this.#metric("call_config", {
      silenceMs: config.call.vadSilenceMs, audioFormat: config.call.audioFormat, model: config.openai.model,
    });
    this.#recorder.add("call_started", { model: config.openai.model, voice: config.openai.voice });
    calls.start({ tenantId, callSid, callerPhone }).catch((err) => this.#log.error({ err }, "Could not record call start"));

    this.#after(config.call.maxDurationMs, () => this.#hangUp("max_duration"));
    this.#after(SETUP_TIMEOUT_MS, () => { if (!this.#ready) this.close("setup_timeout"); });

    // The database lookup and the model handshake run side by side; the caller is hearing silence.
    const model = connectModel();
    this.#model = model;
    const opened = new Promise<void>((resolve) => model.once("open", resolve));
    model.on("message", (raw) => this.#dispatch(this.#modelHandlers, "type", raw));
    model.on("error", (err) => {
      this.#log.error({ err }, "Model connection error");
      this.close("model_connection_lost");
    });
    model.on("close", () => this.close("model_connection_lost"));

    Promise.all([loadBusiness(tenantId), opened]).then(([business]) => {
      this.#business = business;
      this.#sendModel(buildSessionUpdate(config, {
        instructions: buildInstructions({ business, callerPhone, now: new Date(), transcribed: config.call.transcripts }),
        tools: this.#deps.toolset.definitions,
      }));
    }).catch((err) => {
      this.#log.error({ err }, "Call setup failed");
      this.close("setup_failed");
    });
  }

  // ---- Model -> us

  #modelHandlers: Handlers<RealtimeEvent, "type"> = {
    "session.updated": () => {
      if (this.#ready) return;
      this.#ready = true;
      this.#requestReply(); // The assistant speaks first.
    },

    "input_audio_buffer.speech_started": ({ item_id: itemId }) => {
      this.#speechStarts.set(itemId, this.#recorder.now());
      this.#callerTurn = true;
      this.#speechEndedAt = null;
      this.#replyOwed = false;   // The reply to the caller's new words will cover the tool result too.
      this.#cancelHangup();      // "Oh, one more thing": keep the line open.
      this.#interruptAssistant();
    },
    "input_audio_buffer.speech_stopped": () => {
      this.#speechEndedAt = performance.now();
      this.#turn += 1;
      this.#metric("speech_stopped", { turnNumber: this.#turn });
    },

    "response.created": ({ response }) => {
      this.#activeResponse = response.id;
      this.#responseRequested = false;
      this.#callerTurn = false;
    },
    "response.output_audio.delta": ({ response_id: responseId, item_id: itemId, delta }) => {
      if (this.#cancelled.has(responseId)) return; // Audio already in flight when it was interrupted.
      if (!this.#assistantItems.has(itemId)) this.#assistantItems.set(itemId, this.#recorder.now());
      this.#recordReplyDelay();
      this.#play(itemId, this.#usesPcmu ? delta : openAIToTwilio(delta));
    },
    "response.done": ({ response }) => {
      if (response.id === this.#activeResponse) this.#activeResponse = null;
      this.#cancelled.delete(response.id);
      this.#recorder.addUsage(response.usage);
      if (response.status === "failed") return this.#retryFailedResponse(response);
      this.#failedResponses = 0;
      if (this.#replyOwed && !this.#runningTools.size) this.#requestReply();
      this.#hangUpIfFinished();
    },
    "response.function_call_arguments.done": (event) => {
      if (this.#handledTools.has(event.call_id)) return;
      this.#handledTools.add(event.call_id);
      const running: Promise<void> = this.#runTool(event).finally(() => this.#runningTools.delete(running));
      this.#runningTools.add(running);
      return running;
    },

    "conversation.item.input_audio_transcription.completed": ({ item_id: itemId, transcript }) =>
      this.#recorder.speech("caller", transcript, this.#speechStarts.get(itemId)),
    "response.output_audio_transcript.done": ({ item_id: itemId, transcript }) =>
      this.#recorder.speech("assistant", transcript, this.#assistantItems.get(itemId)),

    error: ({ error }) => {
      this.#responseRequested = false; // If the request was refused, no response.created will follow.
      this.#log.error({ modelError: error }, "Model reported an error");
    },
  };

  #retryFailedResponse(response: RealtimeResponse) {
    this.#failedResponses += 1;
    this.#log.error({ details: response.status_details, attempt: this.#failedResponses }, "Model response failed");
    this.#recorder.add("response_failed", { details: response.status_details });
    if (this.#failedResponses >= MAX_FAILED_RESPONSES) return this.close("model_failed");
    this.#requestReply();
  }

  async #runTool({ call_id: callId, name, arguments: rawArguments }: FunctionCall): Promise<void> {
    const { tenantId: _tenantId, streamSid: _streamSid, ...caller } = this.#currentCall;
    const started = performance.now();
    // The model only learns that it has tools after the business has loaded.
    const result = await this.#deps.toolset.run(name, rawArguments, { business: this.#business!, caller });
    const durationMs = performance.now() - started;

    if (result.error) this.#log.warn({ err: result.error, tool: name }, "Tool failed");
    this.#metric("tool_duration", { tool: name, toolCallId: callId, durationMs, status: result.error ? "error" : "ok" });
    this.#recorder.toolCall({ name, ...result, durationMs });

    this.#sendModel({
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: callId, output: JSON.stringify(result.output) },
    });
    if (result.endsCall) return this.#requestHangup();
    // With several tools in one turn, only the last to finish asks, so the answer uses every result.
    if (this.#runningTools.size === 1) this.#requestReply();
  }

  /** Ask the model to speak, unless it is already speaking or is about to answer the caller anyway. */
  #requestReply() {
    this.#replyOwed = false;
    if (this.#hangupTimer || this.#callerTurn) return;
    if (this.#activeResponse || this.#responseRequested) {
      this.#replyOwed = true;
      return;
    }
    this.#responseRequested = true;
    this.#sendModel({ type: "response.create" });
  }

  // ---- Audio

  get #usesPcmu() {
    return this.#deps.config.call.audioFormat === "pcmu";
  }

  #play(itemId: string, payload: string) {
    const { streamSid } = this.#currentCall;
    this.#sendTwilio({ event: "media", streamSid, media: { payload } });
    // Twilio audio is always 8 kHz mu-law: one byte per sample, eight bytes per millisecond.
    const name = this.#playback.queue(itemId, Buffer.from(payload, "base64").length / 8);
    this.#sendTwilio({ event: "mark", streamSid, mark: { name } });
  }

  #interruptAssistant() {
    const unheard = this.#playback.interrupt();
    if (!this.#activeResponse && !unheard.length) return;
    this.#metric("interruption", { turnNumber: this.#turn, hadQueuedAudio: unheard.length > 0, hadActiveResponse: this.#activeResponse !== null });
    this.#recorder.add("interruption");
    if (this.#activeResponse) {
      this.#cancelled.add(this.#activeResponse);
      this.#sendModel({ type: "response.cancel", response_id: this.#activeResponse });
    }
    this.#sendTwilio({ event: "clear", streamSid: this.#currentCall.streamSid });
    for (const { itemId, audioEndMs } of unheard) {
      this.#sendModel({ type: "conversation.item.truncate", item_id: itemId, content_index: 0, audio_end_ms: audioEndMs });
    }
  }

  #recordReplyDelay() {
    if (this.#speechEndedAt === null) return;
    const durationMs = performance.now() - this.#speechEndedAt;
    const silenceMs = this.#deps.config.call.vadSilenceMs;
    this.#speechEndedAt = null;
    this.#metric("reply_audio", { turnNumber: this.#turn, durationMs, silenceMs, estimatedEndOfSpeechMs: durationMs + silenceMs });
    this.#recorder.add("reply_started", { turn: this.#turn, afterSpeechMs: Math.round(durationMs + silenceMs) });
  }

  // ---- Ending

  #requestHangup() {
    this.#replyOwed = false;
    // If a playback mark is ever lost, the call must still end.
    this.#hangupTimer = this.#after(GOODBYE_TIMEOUT_MS, () => this.#hangUp("completed"));
    this.#hangUpIfFinished();
  }

  #cancelHangup() {
    if (!this.#hangupTimer) return;
    clearTimeout(this.#hangupTimer);
    this.#timers.delete(this.#hangupTimer);
    this.#hangupTimer = null;
  }

  #hangUpIfFinished() {
    if (this.#hangupTimer && !this.#activeResponse && !this.#playback.pending) this.#hangUp("completed");
  }

  async #hangUp(reason: string) {
    if (this.#closed) return;
    this.#cancelHangup();
    // End the call at Twilio first. Closing the stream first would play the "technical difficulties" line.
    await this.#deps.twilio.endCall(this.#currentCall.callSid);
    this.close(reason);
  }

  #reject(reason: string) {
    this.#log.warn({ reason }, "Stream rejected");
    this.#twilio.close(POLICY_VIOLATION, reason);
    this.close("rejected");
  }

  async close(reason: string): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#model?.close();
    this.#twilio.close();
    try {
      if (!this.#call) return;
      // The caller may hang up mid-booking. The booking still happens, so the record must include it.
      await Promise.allSettled(this.#runningTools);
      const { tenantId, callSid, callerPhone } = this.#call;
      const record = this.#recorder.finish(reason);
      this.#log.info({ reason, outcome: record.outcome, durationMs: record.durationMs }, "Call ended");
      await this.#deps.calls.finish({ tenantId, callSid, callerPhone, ...record });
    } catch (err) {
      this.#log.error({ err }, "Could not save call record");
    } finally {
      this.#ended.resolve();
    }
  }

  // ---- Plumbing

  /** For everything that can only happen after Twilio's start message was accepted. */
  get #currentCall() {
    if (!this.#call) throw new Error("The call has not started");
    return this.#call;
  }

  /** The handler's name comes from the message, so this is the one place where TypeScript has to trust us. */
  #dispatch(handlers: object, key: "event" | "type", raw: { toString(): string }) {
    if (this.#closed) return;
    try {
      const message = JSON.parse(raw.toString()) as Record<string, unknown>;
      const name = String(message[key]);
      const handler = Object.hasOwn(handlers, name) ? (handlers as Record<string, (message: unknown) => unknown>)[name] : null;
      Promise.resolve(handler?.(message)).catch((err) => this.#log.error({ err }, "Message handler failed"));
    } catch (err) {
      this.#log.error({ err }, "Message handler failed");
    }
  }

  #after(ms: number, callback: () => void): NodeJS.Timeout {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      callback();
    }, ms);
    this.#timers.add(timer);
    return timer;
  }

  #metric(metric: string, fields: Record<string, unknown>) {
    this.#log.info({ metric, ...fields }, "voice_metric");
  }

  #send(socket: CallSocket | null, message: object) {
    if (!this.#closed && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  #sendTwilio(message: object) { this.#send(this.#twilio, message); }
  #sendModel(message: object) { this.#send(this.#model, message); }
}
