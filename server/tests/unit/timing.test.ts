import test from "node:test";
import assert from "node:assert/strict";
import { timingStats } from "../../scripts/timing-stats.ts";
import { parseLog, summarizeTiming, type CutoffLabel, type LogRecord } from "../../scripts/report-timing.ts";
import { benchmarkBooking } from "../../scripts/benchmark-booking.ts";

test("timing report computes median, nearest-rank p95, max and silence-adjusted values", () => {
  const records: LogRecord[] = [];
  for (let i = 1; i <= 20; i++) {
    records.push({ metric: "call_config", callSid: `call-${i}`, silenceMs: 500, audioFormat: "pcm", model: "test-model" });
    records.push({ metric: "speech_stopped", callSid: `call-${i}`, turnNumber: 1 });
    records.push({ metric: "reply_audio", callSid: `call-${i}`, turnNumber: 1, durationMs: i * 10 });
  }
  records.push({ metric: "tool_duration", tool: "schedule_appointment", durationMs: 40, status: "ok" });
  records.push({ metric: "tool_duration", tool: "schedule_appointment", durationMs: 80, status: "error" });
  const result = summarizeTiming(records);
  assert.deepEqual(result.replyAfterSpeechStopped, { samples: 20, medianMs: 105, p95Ms: 190, maxMs: 200 });
  assert.deepEqual(result.estimatedReplyFromEndOfSpeech, { samples: 20, medianMs: 605, p95Ms: 690, maxMs: 700 });
  assert.equal(result.callsWithReply, 20);
  assert.equal(result.turnsWithoutReply, 0);
  assert.equal(result.toolDurations.schedule_appointment?.medianMs, 60);
  assert.equal(result.toolDurations.schedule_appointment?.errors, 1);
});

test("missing data stays unmeasured, malformed records are counted, and duplicate replies do not bias statistics", () => {
  const empty = summarizeTiming([]);
  assert.equal(empty.replyAfterSpeechStopped.medianMs, null);
  assert.equal(empty.agentCutoffs.frequency, null);
  const { records, ignoredLines } = parseLog('startup message\n{"metric":"speech_stopped","callSid":"a","turnNumber":1}\nnull\n');
  assert.equal(ignoredLines, 2);
  records.push({ metric: "reply_audio", callSid: "a", turnNumber: 1, durationMs: 10 });
  records.push({ metric: "reply_audio", callSid: "a", turnNumber: 1, durationMs: 1000 });
  records.push({ metric: "reply_audio", callSid: "b", turnNumber: 1, durationMs: -1 });
  records.push({ metric: "speech_stopped", callSid: "a", turnNumber: 2 });
  const result = summarizeTiming(records);
  assert.equal(result.replyAfterSpeechStopped.medianMs, 10);
  assert.equal(result.repliesMissingSilenceSetting, 1);
  assert.equal(result.estimatedReplyFromEndOfSpeech.samples, 0);
  assert.equal(result.duplicateReplies, 1);
  assert.equal(result.invalidMetrics, 1);
  assert.equal(result.turnsWithoutReply, 1);
  assert.throws(() => timingStats([NaN]), /finite/);
});

test("cutoff frequency requires listening labels, separate from caller interruptions", () => {
  const records: LogRecord[] = [1, 2].map(turnNumber => ({ metric: "speech_stopped", callSid: "a", turnNumber }));
  records.push({ metric: "interruption", hadQueuedAudio: true });
  assert.equal(summarizeTiming(records).agentCutoffs.frequency, null);
  const first: CutoffLabel = { callSid: "a", turnNumber: 1, agentCutoff: true };
  const labels = [first, { callSid: "a", turnNumber: 2, agentCutoff: false }];
  const result = summarizeTiming(records, labels);
  assert.equal(result.agentCutoffs.frequency, 0.5);
  assert.equal(result.agentCutoffs.reviewedTurns, 2);
  assert.equal(result.callerInterruptions.events, 1);
  assert.throws(() => summarizeTiming(records, [first, first]), /Duplicate cutoff/);
});

test("booking benchmark changes only whether the reply waits for the calendar", async () => {
  const { baseline, experiment, medianReductionMs } = await benchmarkBooking({ samples: 2, calendarMs: 40, googleCheckMs: 0, insertMs: 0, warmups: 0 });
  assert.ok(baseline.rawSamples.every((sample) => sample.syncCompletedBeforeReply));
  assert.ok(experiment.rawSamples.every((sample) => !sample.syncCompletedBeforeReply));
  assert.ok(medianReductionMs > 0);
});
