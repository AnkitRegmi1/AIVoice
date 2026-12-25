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
         ON CONFLICT (tenant_id, call_sid) DO UPDATE SET
           caller_name = COALESCE(NULLIF(EXCLUDED.caller_name, 'Unknown'), calls.caller_name, 'Unknown'), summary = EXCLUDED.summary`,
        [tenantId, callSid, callerName, summary]
      );
    },

    /** One statement, so a request is never saved without the text that tells staff about it. */
    async saveRequest({ tenantId, callSid, callerPhone = null, callerName = null, request, callbackPhone }:
      CallKey & { callerPhone?: string | null; callerName?: string | null; request: string; callbackPhone: string }) {
      await db.query(
        `WITH call AS (
           INSERT INTO calls (tenant_id, call_sid, caller_phone, caller_name, staff_request, callback_phone, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'in_progress')
           ON CONFLICT (tenant_id, call_sid) DO UPDATE SET
             caller_name = COALESCE(EXCLUDED.caller_name, calls.caller_name), staff_request = EXCLUDED.staff_request,
             callback_phone = EXCLUDED.callback_phone, handled_at = NULL, handled_by = NULL
           RETURNING id, tenant_id
         )
         INSERT INTO text_messages (tenant_id, call_id, kind, to_phone)
         SELECT call.tenant_id, call.id, 'staff_request', b.alert_phone
         FROM call JOIN business_info b ON b.tenant_id = call.tenant_id WHERE b.alert_phone IS NOT NULL`,
        [tenantId, callSid, callerPhone, callerName, request, callbackPhone]
      );
    },

    /**
     * Deletes what was said in calls older than their business allows. Summaries, requests, outcomes and
     * timings stay. Returns how many calls it changed, at most `limit`.
     */
    async deleteOldTranscripts({ limit }: { limit: number }): Promise<number> {
      const { rowCount } = await db.query(
        `WITH expired AS (
           SELECT c.id FROM calls c JOIN business_info b ON b.tenant_id = c.tenant_id
           WHERE c.transcript_deleted_at IS NULL AND c.created_at < NOW() - make_interval(days => b.transcript_days)
           ORDER BY c.created_at LIMIT $1 FOR UPDATE OF c SKIP LOCKED
         ), speech AS (
           DELETE FROM call_events e USING expired
           WHERE e.call_id = expired.id AND e.type IN ('caller_said', 'assistant_said')
         ), actions AS (
           UPDATE call_events e SET data = e.data - 'args' - 'output' FROM expired
           WHERE e.call_id = expired.id AND e.type = 'tool_call'
         )
         UPDATE calls SET transcript = NULL, transcript_deleted_at = NOW() FROM expired WHERE calls.id = expired.id`,
        [limit]
      );
      return rowCount ?? 0;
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
