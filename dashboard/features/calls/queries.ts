import type { CallState } from "@/features/calls/call-state";
import { query } from "@/lib/database";

export interface Call {
  id: number;
  caller_name: string | null;
  caller_phone: string | null;
  summary: string | null;
  state: CallState;
  end_reason: string | null;
  duration_ms: number | null;
  created_at: Date;
}

export interface CallEvent {
  seq: number;
  at_ms: number;
  type: string;
  data: Record<string, unknown>;
}

/**
 * What a call amounted to, worked out here so that filters, badges and Home cannot disagree.
 * A call still "in progress" after 65 minutes never got to report its end: the longest allowed is 60.
 */
const STATE = `CASE
  WHEN status = 'in_progress' AND created_at > NOW() - INTERVAL '65 minutes' THEN 'live'
  WHEN status = 'in_progress' THEN 'unfinished'
  WHEN end_reason IN ('model_connection_lost', 'model_failed', 'setup_failed', 'setup_timeout',
                      'twilio_connection_lost', 'server_shutdown', 'max_duration') THEN 'problem'
  WHEN outcome IN ('booked', 'rescheduled', 'cancelled') THEN outcome
  WHEN outcome IS NULL THEN 'not_recorded'
  WHEN end_reason = 'caller_hangup' AND summary IS NULL THEN 'hung_up'
  ELSE 'no_booking'
END`;

const CALLS = `(SELECT id, caller_name, caller_phone, summary, ${STATE} AS state, end_reason, duration_ms, created_at
                FROM calls WHERE tenant_id = $1) AS calls`;

export const CALLS_PER_PAGE = 50;

export interface CallSearch {
  states?: CallState[];
  text?: string;
  withinDays?: number;
  page?: number;
  perPage?: number;
}

/** Newest first. `hasMore` says whether older calls match too. */
export async function findCalls(
  tenantId: number,
  { states, text = "", withinDays, page = 1, perPage = CALLS_PER_PAGE }: CallSearch = {}
): Promise<{ calls: Call[]; hasMore: boolean }> {
  // "(555) 010-33" is a phone number; the digits in "20% off" are not.
  const digits = /^[\d\s().+-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  const rows = await query<Call>(
    `SELECT * FROM ${CALLS}
     WHERE ($2::text[] IS NULL OR state = ANY($2))
       AND ($3::text IS NULL OR caller_name ILIKE $3 OR summary ILIKE $3
            OR regexp_replace(caller_phone, '[^0-9]', '', 'g') LIKE $4)
       AND ($5::int IS NULL OR created_at > NOW() - make_interval(days => $5))
     ORDER BY created_at DESC, id DESC LIMIT $6 OFFSET $7`,
    [
      tenantId, states ?? null,
      text ? `%${text.replace(/[\\%_]/g, "\\$&")}%` : null,
      // Fewer digits than this would match nearly every phone number.
      digits.length >= 3 ? `%${digits}%` : null,
      withinDays ?? null, perPage + 1, (page - 1) * perPage,
    ]
  );
  return { calls: rows.slice(0, perPage), hasMore: rows.length > perPage };
}

export async function getCall(tenantId: number, id: number): Promise<(Call & { events: CallEvent[] }) | null> {
  const [call] = await query<Call>(`SELECT * FROM ${CALLS} WHERE id = $2`, [tenantId, id]);
  if (!call) return null;
  const events = await query<CallEvent>("SELECT seq, at_ms, type, data FROM call_events WHERE call_id = $1 ORDER BY seq", [id]);
  return { ...call, events };
}

export interface CallOutcome {
  created_at: Date;
  booked: boolean;
}

export async function getRecentOutcomes(tenantId: number, days: number): Promise<CallOutcome[]> {
  return query<CallOutcome>(
    `SELECT created_at, COALESCE(outcome = 'booked', FALSE) AS booked FROM calls
     WHERE tenant_id = $1 AND created_at > NOW() - make_interval(days => $2)`,
    [tenantId, days]
  );
}

export interface ReplyTimes {
  median_ms: number | null;
  p95_ms: number | null;
}

/** Over the last 30 days. Demo calls are left out because their delays are not real. */
export async function getReplyTimes(tenantId: number): Promise<ReplyTimes> {
  const [times] = await query<ReplyTimes>(
    `WITH replies AS (
       SELECT (e.data->>'afterSpeechMs')::float AS ms FROM call_events e JOIN calls c ON c.id = e.call_id
       WHERE c.tenant_id = $1 AND c.created_at > NOW() - INTERVAL '30 days' AND e.type = 'reply_started'
         AND NOT EXISTS (
           SELECT 1 FROM call_events s
           WHERE s.call_id = e.call_id AND s.type = 'call_started' AND s.data->>'model' = 'simulated')
     )
     SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) AS median_ms,
            percentile_disc(0.95) WITHIN GROUP (ORDER BY ms) AS p95_ms FROM replies`,
    [tenantId]
  );
  return times;
}
