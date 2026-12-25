import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { errorMessage } from "../src/errors.ts";
import { timingStats } from "./timing-stats.ts";

/** One line of the server's JSON log. Logs can be damaged or old, so nothing in a line is taken for granted. */
export interface LogRecord {
  metric?: unknown;
  callSid?: unknown;
  turnNumber?: unknown;
  durationMs?: unknown;
  silenceMs?: unknown;
  audioFormat?: unknown;
  model?: unknown;
  tool?: unknown;
  status?: unknown;
  hadQueuedAudio?: unknown;
}

/** Someone listened to this turn and noted whether the assistant cut the caller off. */
export interface CutoffLabel {
  callSid: string;
  turnNumber: number;
  agentCutoff: boolean;
}

type CallConfiguration = Pick<LogRecord, "silenceMs" | "audioFormat" | "model">;

export function parseLog(text: string): { records: LogRecord[]; ignoredLines: number } {
  const records: LogRecord[] = [];
  let ignoredLines = 0;
  for (const line of text.split(/\r?\n/).filter(line => line.trim())) {
    try {
      const record: unknown = JSON.parse(line);
      if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Not a log object");
      records.push(record);
    } catch { ignoredLines++; }
  }
  return { records, ignoredLines };
}

export function summarizeTiming(records: LogRecord[], labels: CutoffLabel[] = []) {
  const configs = new Map<unknown, CallConfiguration>(), stops = new Set<string>();
  const replies = new Map<string, LogRecord & { durationMs: number }>();
  const tools = new Map<string, { durations: number[]; errors: number }>();
  let interruptions = 0, queuedInterruptions = 0, invalidMetrics = 0, duplicateReplies = 0;
  const validDuration = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const turnKey = (record: Pick<LogRecord, "callSid" | "turnNumber">) => typeof record.callSid === "string" && record.callSid &&
    typeof record.turnNumber === "number" && Number.isSafeInteger(record.turnNumber) && record.turnNumber > 0
    ? JSON.stringify([record.callSid, record.turnNumber]) : null;
  for (const record of records) {
    if (record.metric === "call_config" && record.callSid) {
      const configuration = { silenceMs: record.silenceMs, audioFormat: record.audioFormat, model: record.model };
      const prior = configs.get(record.callSid);
      if (prior && JSON.stringify(prior) !== JSON.stringify(configuration)) throw new Error(`Configuration changed within call ${record.callSid}`);
      configs.set(record.callSid, configuration);
    }
    if (record.metric === "speech_stopped") {
      const key = turnKey(record);
      if (key) stops.add(key); else invalidMetrics++;
    }
    if (record.metric === "reply_audio") {
      const key = turnKey(record);
      if (!key || !validDuration(record.durationMs)) { invalidMetrics++; continue; }
      if (replies.has(key)) { duplicateReplies++; continue; }
      replies.set(key, { ...record, durationMs: record.durationMs });
    }
    if (record.metric === "tool_duration") {
      if (typeof record.tool !== "string" || !record.tool || !validDuration(record.durationMs)) { invalidMetrics++; continue; }
      const tool = tools.get(record.tool) || { durations: [], errors: 0 };
      tool.durations.push(record.durationMs);
      if (record.status === "error") tool.errors++;
      tools.set(record.tool, tool);
    }
    if (record.metric === "interruption") {
      interruptions++;
      if (record.hadQueuedAudio) queuedInterruptions++;
    }
  }
  const adjusted: number[] = [], reviewed = new Map<string, boolean>();
  let unmatchedLabels = 0;
  for (const label of labels) {
    const key = turnKey(label);
    if (!key || typeof label.agentCutoff !== "boolean") throw new Error("Cutoff labels require callSid, positive turnNumber, and boolean agentCutoff");
    if (!stops.has(key) && !replies.has(key)) { unmatchedLabels++; continue; }
    if (reviewed.has(key)) throw new Error("Duplicate cutoff label");
    reviewed.set(key, label.agentCutoff);
  }
  const configurations = [...new Map([...configs.values()].map(config => [JSON.stringify(config), config])).values()];
  for (const reply of replies.values()) {
    const silence = reply.silenceMs ?? configs.get(reply.callSid)?.silenceMs;
    if (validDuration(silence)) adjusted.push(reply.durationMs + silence);
  }
  const cutoffs = [...reviewed.values()].filter(Boolean).length;
  return {
    scope: "Source depends on the input logs. First audio sent to Twilio is not first audible playback.",
    percentileMethod: "median averages the middle pair; p95 uses nearest rank",
    callsWithConfig: configs.size,
    callsWithReply: new Set([...replies.values()].map(record => record.callSid)).size,
    configurations,
    stoppedTurns: stops.size,
    turnsWithoutReply: [...stops].filter(key => !replies.has(key)).length,
    replyAfterSpeechStopped: timingStats([...replies.values()].map(record => record.durationMs)),
    estimatedReplyFromEndOfSpeech: timingStats(adjusted),
    repliesMissingSilenceSetting: replies.size - adjusted.length,
    toolDurations: Object.fromEntries([...tools].map(([name, tool]) => [name, { ...timingStats(tool.durations), errors: tool.errors }])),
    callerInterruptions: { events: interruptions, withQueuedAudio: queuedInterruptions },
    agentCutoffs: {
      reviewedTurns: reviewed.size, cutoffs: reviewed.size ? cutoffs : null,
      frequency: reviewed.size ? cutoffs / reviewed.size : null,
      unmatchedLabels,
      note: "Requires manual listening labels; interruption events do not establish agent cutoffs.",
    },
    invalidMetrics, duplicateReplies,
  };
}

export async function main(args: string[]): Promise<void> {
  const files: string[] = [], options: { output?: string; cutoffs?: string } = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--output" || arg === "--cutoffs") {
      const key = arg === "--output" ? "output" : "cutoffs", value = args[++i];
      if (!value || value.startsWith("--")) throw new Error(`Missing --${key} value`);
      options[key] = value;
    } else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else files.push(arg);
  }
  if (files.length < 1 || files.length > 2) throw new Error("Usage: node scripts/report-timing.ts baseline.jsonl [experiment.jsonl] [--cutoffs labels.json] [--output report.json]");
  const labels = options.cutoffs ? JSON.parse(await readFile(options.cutoffs, "utf8")) : [];
  if (!Array.isArray(labels)) throw new Error("Cutoff labels must be a JSON array");
  const runs = [];
  for (const file of files) {
    const { records, ignoredLines } = parseLog(await readFile(file, "utf8"));
    runs.push({ file, ignoredLines, ...summarizeTiming(records, labels) });
  }
  const report: { generatedAt: string; runs: typeof runs; warnings: string[]; changedConfiguration?: string[] } =
    { generatedAt: new Date().toISOString(), runs, warnings: [] };
  if (runs.some(run => run.replyAfterSpeechStopped.samples === 0)) report.warnings.push("One or more logs contain no reply timing samples; no delay comparison is available.");
  if (runs.some(run => run.callsWithReply < 20)) report.warnings.push("One or more runs have fewer than 20 calls with reply samples.");
  if (runs.some(run => run.configurations.length !== 1)) report.warnings.push("Missing or mixed call configuration: a single-setting comparison cannot be verified.");
  if (runs.some(run => run.configurations.some(config => !Number.isFinite(config.silenceMs) || typeof config.audioFormat !== "string" || typeof config.model !== "string"))) report.warnings.push("Some call configurations are incomplete; verify settings before comparing runs.");
  const [a, b] = runs.map(run => run.configurations[0]);
  if (a && b && runs.length === 2 && runs.every(run => run.configurations.length === 1)) {
    const changed = (["silenceMs", "audioFormat", "model"] as const).filter(key => a[key] !== b[key]);
    report.changedConfiguration = changed;
    if (changed.length !== 1) report.warnings.push("The runs do not differ by exactly one recorded setting.");
  }
  const json = JSON.stringify(report, null, 2) + "\n";
  if (options.output) {
    const output = resolve(options.output);
    if (files.some(file => resolve(file) === output) || (options.cutoffs && resolve(options.cutoffs) === output)) throw new Error("Output must not overwrite input logs or labels");
    await mkdir(dirname(output), { recursive: true });
    await writeFile(options.output, json);
  }
  process.stdout.write(json);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err: unknown) => { console.error(errorMessage(err)); process.exitCode = 1; });
}
