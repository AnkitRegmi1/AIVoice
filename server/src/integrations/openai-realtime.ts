import WebSocket from "ws";
import type { ToolDefinition } from "../call/tools.ts";
import type { Config } from "../config.ts";
import type { RealtimeUsage } from "../domain/cost.ts";

export interface FunctionCall {
  type: "response.function_call_arguments.done";
  call_id: string;
  name: string;
  arguments: string;
}

/** The events from OpenAI that a phone call reacts to. All others are ignored. */
export type RealtimeEvent =
  | { type: "session.updated" }
  | { type: "input_audio_buffer.speech_started"; item_id: string }
  | { type: "input_audio_buffer.speech_stopped" }
  | { type: "response.created"; response: { id: string } }
  | { type: "response.output_audio.delta"; response_id: string; item_id: string; delta: string }
  | { type: "response.output_audio_transcript.done"; item_id: string; transcript?: string }
  | { type: "response.done"; response: RealtimeResponse }
  | FunctionCall
  | { type: "conversation.item.input_audio_transcription.completed"; item_id: string; transcript?: string }
  | { type: "error"; error?: { code?: string; message?: string } };

export interface RealtimeResponse {
  id: string;
  status: string;
  status_details?: unknown;
  usage?: RealtimeUsage | null;
}

export function connectRealtime({ url, model, apiKey }: { url: string; model: string; apiKey: string }): WebSocket {
  return new WebSocket(`${url}?model=${encodeURIComponent(model)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    handshakeTimeout: 10_000,
  });
}

export function buildSessionUpdate(
  { openai, call }: Pick<Config, "openai" | "call">,
  { instructions, tools }: { instructions: string; tools: ToolDefinition[] }
) {
  const format = call.audioFormat === "pcmu" ? { type: "audio/pcmu" } : { type: "audio/pcm", rate: 24000 };
  return {
    type: "session.update",
    session: {
      type: "realtime",
      output_modalities: ["audio"],
      instructions,
      reasoning: { effort: openai.reasoningEffort },
      audio: {
        input: {
          format,
          ...(call.transcripts && { transcription: { model: openai.transcriptionModel, languages: ["en"] } }),
          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 200,
            silence_duration_ms: call.vadSilenceMs,
            // CallSession cancels responses itself: it knows how much audio the caller really heard.
            interrupt_response: false,
          },
        },
        output: { format, voice: openai.voice },
      },
      tool_choice: "auto",
      tools,
    },
  };
}
