/**
 * Hold every scripted call with the real model, several times each, and decide whether the result is good
 * enough. Models vary between runs, so a scenario only passes if every attempt passes.
 * This uses your OpenAI account and costs money.
 *
 *   npm run eval -- --limit 3 --repeat 1    a quick, cheap check
 *   npm run eval                            everything three times, saved to evals/results/
 *   npm run eval -- --compare evals/results/<earlier>.json
 *
 * Exits with code 1 if the run fails: see `judge` for the rules.
 */
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { emptyUsage, estimateCostUsd, USAGE_KINDS } from "../src/domain/cost.ts";
import { errorMessage } from "../src/errors.ts";
import { connectRealtime } from "../src/integrations/openai-realtime.ts";
import { timingStats } from "../scripts/timing-stats.ts";
import { runScenario, type ScenarioResult } from "./conversation.ts";
import { isCritical, type FailureKind } from "./grade.ts";
import { SCENARIOS, type Scenario } from "./scenarios.ts";

export interface Rate {
  passed: number;
  total: number;
}

export const THRESHOLDS = { overall: 0.95, category: 0.8 };

export type Summary = ReturnType<typeof summarize>;

const share = ({ passed, total }: Rate) => (total ? passed / total : 0);
const allPassed = ({ passed, total }: Rate) => total > 0 && passed === total;

export function summarize(results: ScenarioResult[], model: string) {
  const usage = emptyUsage();
  for (const result of results) for (const kind of USAGE_KINDS) usage[kind] += result.usage[kind];
  const cost = estimateCostUsd(model, usage);

  const scenarios: Record<string, Rate> = {};
  const categoryOf = new Map<string, Scenario["category"]>();
  for (const { id, category, passed } of results) {
    const attempts = (scenarios[id] ??= { passed: 0, total: 0 });
    attempts.total += 1;
    if (passed) attempts.passed += 1;
    categoryOf.set(id, category);
  }
  const rate = (ids: string[]): Rate => ({ passed: ids.filter((id) => allPassed(scenarios[id]!)).length, total: ids.length });
  const ids = Object.keys(scenarios);

  const failures: Partial<Record<FailureKind, number>> = {};
  for (const { kind } of results.flatMap((result) => result.failures)) failures[kind] = (failures[kind] ?? 0) + 1;
  return {
    /** Scenarios that passed on every attempt. */
    overall: rate(ids),
    attempts: { passed: results.filter(({ passed }) => passed).length, total: results.length },
    byCategory: Object.fromEntries([...new Set(categoryOf.values())]
      .map((category) => [category, rate(ids.filter((id) => categoryOf.get(id) === category))])) as Record<string, Rate>,
    scenarios,
    /** Passed sometimes: right by luck, or wrong by luck. */
    flaky: ids.filter((id) => scenarios[id]!.passed > 0 && !allPassed(scenarios[id]!)),
    neededRestating: results.filter(({ neededRestating }) => neededRestating).length,
    failures,
    critical: results.flatMap(({ id, failures: found }) => found.filter(({ kind }) => isCritical(kind)).map((failure) => ({ id, ...failure }))),
    textReplyDelay: timingStats(results.flatMap(({ latenciesMs }) => latenciesMs)),
    estimatedCostUsd: cost,
    estimatedCostPerCallUsd: cost === null || !results.length ? null : cost / results.length,
  };
}

/** Why this run is not good enough. An empty list means it passed. */
export function judge(summary: Summary, earlier?: Pick<Summary, "scenarios"> | null): string[] {
  const reasons: string[] = [];
  const percentOf = (value: number) => `${Math.round(value * 100)}%`;
  if (!summary.attempts.total) reasons.push("nothing was run");
  if (summary.failures.error) reasons.push(`${summary.failures.error} call(s) broke off, so the result is incomplete`);
  if (summary.critical.length) {
    reasons.push(`${summary.critical.length} critical mistake(s), none are allowed: ${[...new Set(summary.critical.map(({ id, kind }) => `${id} (${kind})`))].join(", ")}`);
  }
  if (share(summary.overall) < THRESHOLDS.overall) reasons.push(`overall ${percent(summary.overall)}, at least ${percentOf(THRESHOLDS.overall)} required`);
  for (const [category, rate] of Object.entries(summary.byCategory)) {
    if (share(rate) < THRESHOLDS.category) reasons.push(`${category} ${percent(rate)}, at least ${percentOf(THRESHOLDS.category)} required`);
  }
  const worse = Object.entries(summary.scenarios)
    .filter(([id, rate]) => earlier?.scenarios[id] && allPassed(earlier.scenarios[id]) && !allPassed(rate)).map(([id]) => id);
  if (worse.length) reasons.push(`passed in the earlier run but not now: ${worse.join(", ")}`);
  return reasons;
}

const percent = (rate: Rate) => `${rate.passed}/${rate.total} (${Math.round(100 * share(rate))}%)`;

function wholeNumber(name: string, value: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`--${name} must be a whole number of at least 1`);
  return number;
}

async function readReport(path: string): Promise<{ model: string; summary: Summary }> {
  const report = JSON.parse(await readFile(path, "utf8")) as { model?: string; summary?: Summary };
  if (!report.model || !report.summary?.scenarios) throw new Error(`${path} was not made by this version of the evals`);
  return { model: report.model, summary: report.summary };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    limit: { type: "string" }, category: { type: "string" }, only: { type: "string" },
    repeat: { type: "string", default: "3" }, concurrency: { type: "string", default: "4" },
    compare: { type: "string" }, list: { type: "boolean" },
  } });
  const repeat = wholeNumber("repeat", values.repeat);
  const concurrency = wholeNumber("concurrency", values.concurrency);
  const selected = SCENARIOS
    .filter(({ id, category }) => (!values.category || category === values.category) && (!values.only || id === values.only))
    .slice(0, values.limit === undefined ? undefined : wholeNumber("limit", values.limit));
  if (values.list) return selected.forEach(({ id, category }) => console.log(`${category.padEnd(12)} ${id}`));
  if (!selected.length) throw new Error("No scenarios match");
  const earlier = values.compare ? await readReport(values.compare) : null; // Before spending anything.

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
  const model = process.env.OPENAI_MODEL?.trim() || "gpt-realtime-2.1";
  const reasoningEffort = process.env.OPENAI_REASONING_EFFORT?.trim() || "low";
  const url = process.env.OPENAI_REALTIME_URL?.trim() || "wss://api.openai.com/v1/realtime";
  const connect = () => connectRealtime({ url, model, apiKey });

  const queue = Array.from({ length: repeat }, () => selected).flat();
  console.log(`${queue.length} calls to ${model}: ${selected.length} scenario(s), ${repeat} attempt(s) each\n`);
  const results: ScenarioResult[] = [];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let scenario; (scenario = queue.shift());) {
      const result = await runScenario(scenario, { connect, reasoningEffort });
      results.push(result);
      console.log(`${result.passed ? "pass" : "FAIL"}  ${result.id}${result.passed ? "" : `  ${result.failures.map(({ kind, detail }) => `${kind}: ${detail}`).join("; ")}`}`);
    }
  }));
  results.sort((a, b) => selected.findIndex(({ id }) => id === a.id) - selected.findIndex(({ id }) => id === b.id));

  const summary = summarize(results, model);
  const problems = judge(summary, earlier?.summary);
  const complete = selected.length === SCENARIOS.length;
  const report = {
    generatedAt: new Date().toISOString(), model, reasoningEffort, mode: "text (no speech recognition or voice)",
    complete, repeat, thresholds: THRESHOLDS, passed: complete && !problems.length, problems, summary, results,
  };
  await mkdir(new URL("results/", import.meta.url), { recursive: true });
  const file = new URL(`results/${report.generatedAt.replace(/[:.]/g, "-")}.json`, import.meta.url);
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);

  const before = earlier?.summary;
  if (earlier && earlier.model !== model) console.log(`\nThe earlier run used ${earlier.model}, this one ${model}.`);
  console.log(`\nOverall       ${percent(summary.overall)}${before ? `   was ${percent(before.overall)}` : ""}   scenarios that passed every attempt`);
  for (const [category, rate] of Object.entries(summary.byCategory)) {
    const was = before?.byCategory[category];
    console.log(`${category.padEnd(13)} ${percent(rate)}${was ? `   was ${percent(was)}` : ""}`);
  }
  console.log(`Attempts      ${percent(summary.attempts)}`);
  if (summary.flaky.length) console.log(`Inconsistent  ${summary.flaky.join(", ")}`);
  if (summary.neededRestating) console.log(`Repeated      the caller had to repeat everything in ${summary.neededRestating} call(s)`);
  if (Object.keys(summary.failures).length) console.log("Failures     ", summary.failures);
  const { medianMs, p95Ms } = summary.textReplyDelay;
  if (medianMs !== null && p95Ms !== null) console.log(`Text reply    median ${Math.round(medianMs)} ms, p95 ${Math.round(p95Ms)} ms (not voice latency)`);
  const { estimatedCostUsd: cost, estimatedCostPerCallUsd: perCall } = summary;
  console.log(`Cost          ${cost === null || perCall === null ? "unknown for this model" : `$${cost.toFixed(2)} total, $${perCall.toFixed(3)} per call`}`);
  console.log(`Saved         ${fileURLToPath(file)}`);

  if (problems.length) {
    console.log(`\nNOT GOOD ENOUGH\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    console.log(complete ? "\nPASSED" : `\nNo problems in these ${selected.length}, but only a run of all ${SCENARIOS.length} scenarios can pass.`);
  }
}

if (import.meta.main) main().catch((err: unknown) => { console.error(errorMessage(err)); process.exitCode = 1; });
