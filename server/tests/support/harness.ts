import { buildApp, type AppOverrides } from "../../src/app.ts";
import { loadConfig } from "../../src/config.ts";
import { createTestDatabase } from "./database.ts";
import type { AppointmentCalendar } from "../../src/integrations/google-calendar.ts";
import { fakeEmbedder } from "./fake-embedder.ts";
import { commandBrain, startFakeOpenAI, type Brain } from "./fake-openai.ts";
import { startFakeTwilio, type DialOptions } from "./fake-twilio.ts";
import { portOf } from "./helpers.ts";

const PUBLIC_URL = "https://voice.test";
const AUTH_TOKEN = "test-auth-token";
export const CLINIC_PHONE = "+15559990000";

/** Wednesday 9 AM in Chicago. Booking rules use this clock; sockets and the database use real time. */
export const NOW = new Date("2030-01-02T15:00:00Z");
export const WEEKLY_HOURS = {
  monday: [["09:00", "18:00"]], tuesday: [["09:00", "18:00"]], wednesday: [["09:00", "18:00"]],
  thursday: [["09:00", "18:00"]], friday: [["09:00", "18:00"]], saturday: [["10:00", "16:00"]], sunday: [],
};

export const noCalendar: AppointmentCalendar = { busyIntervals: async () => [], syncAppointment: async () => "not_connected" };

/** The real server, against a real database, with only Twilio, OpenAI and Google replaced. */
export interface HarnessOptions extends Pick<AppOverrides, "calendar" | "clock"> {
  brain?: Brain;
  wordDelayMs?: number;
  env?: Record<string, string>;
}

export type Harness = Awaited<ReturnType<typeof startHarness>>;

export async function startHarness({ brain = commandBrain, wordDelayMs = 0, calendar = noCalendar, env = {}, clock = () => NOW }: HarnessOptions = {}) {
  const database = await createTestDatabase();
  const openai = await startFakeOpenAI({ brain, wordDelayMs });
  const twilio = await startFakeTwilio({ publicUrl: PUBLIC_URL, authToken: AUTH_TOKEN });
  const config = loadConfig({
    DATABASE_URL: database.url, BASE_URL: PUBLIC_URL, PORT: "0",
    OPENAI_API_KEY: "test-key", OPENAI_REALTIME_URL: openai.url,
    TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: AUTH_TOKEN, TWILIO_API_BASE_URL: twilio.apiUrl,
    AUDIO_FORMAT: "pcmu", SHUTDOWN_GRACE_MS: "200", ...env,
  });
  const server = await buildApp(config, { calendar, clock, embedder: fakeEmbedder, logger: false });
  await server.db.query("UPDATE tenants SET name = 'Tranquil Touch', twilio_phone = $1 WHERE id = 1", [CLINIC_PHONE]);
  await server.db.query("UPDATE business_info SET time_zone = 'America/Chicago', weekly_hours = $1 WHERE tenant_id = 1", [WEEKLY_HOURS]);
  await server.app.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${portOf(server.app.server)}`;

  let closed = false;
  return {
    ...server, url, openai, twilio, publicUrl: PUBLIC_URL,
    dial: (options?: DialOptions) => twilio.dial(url, options),
    async rows(sql: string, params?: unknown[]) { return (await server.db.query(sql, params)).rows; },
    /** Wait for every call to be over and saved. */
    settled: () => Promise.all([...server.sessions].map((session) => session.done)),
    async close() {
      if (closed) return;
      closed = true;
      await twilio.close();
      await server.shutdown();
      await openai.close();
      await database.drop();
    },
  };
}
