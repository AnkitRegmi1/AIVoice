import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createToolset } from "../src/call/tools.ts";
import { createBookingService, type BookingStore } from "../src/domain/booking-service.ts";
import { errorMessage } from "../src/errors.ts";
import { timingStats } from "./timing-stats.ts";

/** This benchmark only books. Reaching any other dependency is a mistake in the benchmark. */
const unused = async (): Promise<never> => { throw new Error("Not part of this benchmark"); };

/**
 * How long the caller waits for "you're booked" when the Google Calendar write happens before the
 * reply, versus after it. Everything outside the process is a fixed simulated delay.
 */
export async function benchmarkBooking({ samples = 20, calendarMs = 200, googleCheckMs = 40, insertMs = 10, warmups = 2 } = {}) {
  for (const [name, value] of Object.entries({ samples, calendarMs, googleCheckMs, insertMs, warmups })) {
    const min = name === "samples" ? 1 : 0;
    if (!Number.isSafeInteger(value) || value < min || value > 60_000) throw new Error(`Invalid ${name}`);
  }
  const business = { tenantId: 1, timeZone: "America/Chicago", weeklyHours: null,
    services: [{ id: 1, name: "Appointment", minutes: 45 }], staff: [{ id: 1, name: "Staff", weeklyHours: null, serviceIds: null }] };
  const args = JSON.stringify({ full_name: "Benchmark Caller", starts_at: "2030-01-03T14:00" });

  async function measure({ syncBeforeReply }: { syncBeforeReply: boolean }) {
    let syncedAt: number | null = null;
    let sync: Promise<void> | undefined;
    const writeToGoogle = () => { sync = sleep(calendarMs).then(() => { syncedAt = performance.now(); }); return sync; };
    const store: BookingStore = {
      async create({ callerName, scheduledAt, minutes, serviceId, staffId }) {
        await sleep(insertMs);
        if (syncBeforeReply) await writeToGoogle();
        return { id: 1, callerName, scheduledAt, minutes, serviceId, staffId, serviceName: "Appointment", staffName: null };
      },
      findBookedInCall: unused, busyIntervals: unused, listUpcomingForCaller: unused, findForCaller: unused,
      cancelForCaller: unused, rescheduleForCaller: unused,
    };
    const booking = createBookingService({
      clock: () => new Date("2030-01-02T15:00:00Z"),
      calendar: { busyIntervals: async () => { await sleep(googleCheckMs); return []; } },
      appointments: store,
      onChange: () => { if (!syncBeforeReply) void writeToGoogle(); },
    });
    const started = performance.now();
    const { output } = await createToolset({ booking, knowledge: { search: unused }, calls: { saveSummary: unused, saveRequest: unused } }).run("book_appointment", args, { business, caller: { callSid: "BENCH" } });
    const repliedAt = performance.now();
    if (output.status !== "booked") throw new Error(`Benchmark booking failed: ${JSON.stringify(output)}`);
    const syncCompletedBeforeReply = syncedAt !== null;
    await sync;
    return { replyReadyMs: repliedAt - started, syncCompletedBeforeReply };
  }

  async function run(condition: { syncBeforeReply: boolean }) {
    for (let i = 0; i < warmups; i++) await measure(condition);
    const rawSamples: Awaited<ReturnType<typeof measure>>[] = [];
    for (let i = 0; i < samples; i++) rawSamples.push(await measure(condition));
    return { ...timingStats(rawSamples.map((sample) => sample.replyReadyMs)), rawSamples };
  }

  const baseline = await run({ syncBeforeReply: true });
  const experiment = await run({ syncBeforeReply: false });
  return {
    generatedAt: new Date().toISOString(), nodeVersion: process.version, platform: process.platform,
    scope: "Local benchmark with simulated services. Tool-output delay, not voice latency on a phone call.",
    baselineDefinition: "Calendar write awaited before the reply.",
    experimentDefinition: "Current code: calendar write queued in the database and done after the reply.",
    settings: { samplesPerCondition: samples, warmupsPerCondition: warmups, simulatedDelaysMs: { googleCheckMs, insertMs, calendarMs } },
    baseline, experiment,
    medianReductionMs: (baseline.medianMs ?? NaN) - (experiment.medianMs ?? NaN), // There is always at least one sample.
  };
}

async function main(argv: string[]): Promise<void> {
  const settings: { samples?: number; calendarMs?: number } = {};
  let output: string | undefined;
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (value !== undefined && name === "--samples") settings.samples = Number(value);
    else if (value !== undefined && name === "--calendar-ms") settings.calendarMs = Number(value);
    else if (value !== undefined && name === "--output") output = value;
    else throw new Error("Usage: benchmark-booking.ts [--samples 20] [--calendar-ms 200] [--output file.json]");
  }
  const json = `${JSON.stringify(await benchmarkBooking(settings), null, 2)}\n`;
  if (output) {
    await mkdir(dirname(resolve(output)), { recursive: true });
    await writeFile(output, json, { flag: "wx" }); // Never overwrite a recorded experiment.
  }
  process.stdout.write(json);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err: unknown) => { console.error(errorMessage(err)); process.exitCode = 1; });
}
