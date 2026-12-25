/**
 * All environment access lives here. Everything else receives a config object,
 * so tests can run many differently-configured servers in one process.
 */

const REQUIRED = ["DATABASE_URL", "OPENAI_API_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "BASE_URL"] as const;

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

export type Config = ReturnType<typeof loadConfig>;

function integer(env: Env, name: string, fallback: number, { min, max }: { min: number; max: number }): number {
  const raw = env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function oneOf<const T extends string>(env: Env, name: string, fallback: NoInfer<T>, allowed: readonly T[]): T {
  const value = env[name]?.trim() || fallback;
  const match = allowed.find((option) => option === value);
  if (match === undefined) throw new ConfigError(`${name} must be one of: ${allowed.join(", ")}`);
  return match;
}

export function loadConfig(env: Env = process.env) {
  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length) throw new ConfigError(`Missing required environment variables: ${missing.join(", ")}`);
  const required = (name: (typeof REQUIRED)[number]) => env[name]!.trim(); // Checked just above.

  const model = env.OPENAI_MODEL?.trim() || "gpt-realtime-2.1";
  if (model.includes("realtime-preview")) {
    throw new ConfigError(`OPENAI_MODEL=${model} was shut down on 2026-05-07. Use gpt-realtime-2.1.`);
  }

  return Object.freeze({
    port: integer(env, "PORT", 3000, { min: 0, max: 65535 }),
    baseUrl: required("BASE_URL").replace(/\/+$/, ""),
    logLevel: env.LOG_LEVEL?.trim() || "info",
    shutdownGraceMs: integer(env, "SHUTDOWN_GRACE_MS", 30_000, { min: 0, max: 600_000 }),

    database: Object.freeze({
      url: required("DATABASE_URL"),
      caCert: env.DATABASE_CA_CERT?.trim() || null,
      poolMax: integer(env, "DATABASE_POOL_MAX", 10, { min: 1, max: 200 }),
    }),

    openai: Object.freeze({
      apiKey: required("OPENAI_API_KEY"),
      url: env.OPENAI_REALTIME_URL?.trim() || "wss://api.openai.com/v1/realtime",
      embeddingsUrl: env.OPENAI_EMBEDDINGS_URL?.trim() || "https://api.openai.com/v1/embeddings",
      model,
      voice: env.OPENAI_REALTIME_VOICE?.trim() || "marin",
      reasoningEffort: oneOf(env, "OPENAI_REASONING_EFFORT", "low", ["minimal", "low", "medium", "high", "xhigh"]),
      transcriptionModel: env.OPENAI_TRANSCRIPTION_MODEL?.trim() || "gpt-transcribe",
    }),

    twilio: Object.freeze({
      accountSid: required("TWILIO_ACCOUNT_SID"),
      authToken: required("TWILIO_AUTH_TOKEN"),
      apiBaseUrl: env.TWILIO_API_BASE_URL?.trim() || "https://api.twilio.com",
    }),

    google: Object.freeze({
      clientId: env.GOOGLE_CLIENT_ID?.trim() || null,
      clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || null,
      timeoutMs: integer(env, "GOOGLE_TIMEOUT_MS", 2500, { min: 1, max: 60_000 }),
    }),

    call: Object.freeze({
      maxDurationMs: integer(env, "MAX_CALL_DURATION_MS", 600_000, { min: 1000, max: 3_600_000 }),
      vadSilenceMs: integer(env, "VAD_SILENCE_MS", 500, { min: 100, max: 2000 }),
      audioFormat: oneOf(env, "AUDIO_FORMAT", "pcm", ["pcm", "pcmu"]),
      // Stores what the caller and the assistant said. Turn off where consent rules require it.
      transcripts: oneOf(env, "CALL_TRANSCRIPTS", "on", ["on", "off"]) === "on",
    }),
  });
}
