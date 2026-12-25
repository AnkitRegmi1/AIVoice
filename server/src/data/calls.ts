import type { CallRecord } from "../call/recorder.ts";
import type { Database } from "./database.ts";

interface CallKey {
  tenantId: number;
  callSid: string;
}

export type CallStore = ReturnType<typeof createCallStore>;

/** One row per phone call, created when it starts, so a caller who hangs up early still appears. */
export function createCallStore(db: Database) {
  return {
    async start({ tenantId, callSid, callerPhone = null }: CallKey & { callerPhone?: string | null }) {
      await db.query(
        `INSERT INTO calls (tenant_id, call_sid, caller_phone, status) VALUES ($1, $2, $3, 'in_progress')
         ON CONFLICT (tenant_id, call_sid) DO NOTHING`,
        [tenantId, callSid, callerPhone]
      );
    },

    async saveSummary({ tenantId, callSid, callerName, summary }: CallKey & { callerName: string; summary: string }) {
      await db.query(
        `INSERT INTO calls (tenant_id, call_sid, caller_name, summary, status) VALUES ($1, $2, $3, $4, 'in_progress')
         ON CONFLICT (tenant_id, call_sid) DO UPDATE SET caller_name = EXCLUDED.caller_name, summary = EXCLUDED.summary`,
        [tenantId, callSid, callerName, summary]
      );
    },

    async finish({ tenantId, callSid, callerPhone = null, endReason, outcome, durationMs, transcript, events }:
      CallKey & CallRecord & { callerPhone?: string | null }) {
      await db.transaction(async (tx) => {
        const { rows } = await tx.query(
          `INSERT INTO calls (tenant_id, call_sid, caller_phone, status, end_reason, outcome, duration_ms, transcript)
           VALUES ($1, $2, $3, 'ended', $4, $5, $6, $7)
           ON CONFLICT (tenant_id, call_sid) DO UPDATE SET
             status = 'ended', end_reason = EXCLUDED.end_reason, outcome = EXCLUDED.outcome,
             duration_ms = EXCLUDED.duration_ms, transcript = EXCLUDED.transcript
           RETURNING id`,
          [tenantId, callSid, callerPhone, endReason, outcome, durationMs, transcript]
        );
        await tx.query(
          `INSERT INTO call_events (call_id, seq, at_ms, type, data)
           SELECT $1, e.seq, e.at_ms, e.type, e.data
           FROM jsonb_to_recordset($2::jsonb) AS e(seq INT, at_ms INT, type TEXT, data JSONB)`,
          [rows[0].id, JSON.stringify(events.map(({ atMs, type, data }, seq) => ({ seq, at_ms: atMs, type, data })))]
        );
      });
    },
  };
}
