import type { CallStore } from "../data/calls.ts";
import type { Log } from "../log.ts";
import { createPoller } from "./poller.ts";

const BATCH = 100;

/** Deletes transcripts once they are older than their business keeps them. */
export function createTranscriptCleanup({ calls, log, intervalMs = 3_600_000 }: {
  calls: Pick<CallStore, "deleteOldTranscripts">;
  log: Pick<Log, "info" | "error">;
  intervalMs?: number;
}) {
  /** Returns whether more may be waiting. */
  async function cleanBatch(): Promise<boolean> {
    const deleted = await calls.deleteOldTranscripts({ limit: BATCH });
    if (deleted) log.info({ calls: deleted }, "Old transcripts deleted");
    return deleted === BATCH;
  }

  const poller = createPoller(cleanBatch, {
    intervalMs, onError: (err) => log.error({ err }, "Could not delete old transcripts"),
  });
  return { ...poller, runOnce: cleanBatch };
}
