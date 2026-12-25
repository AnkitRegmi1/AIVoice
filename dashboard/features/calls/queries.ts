import { NEEDS_A_LOOK, type CallState } from "@/features/calls/call-state";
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
  /** What the caller asked a person to do. */
  staff_request: string | null;
  callback_phone: string | null;
  handled_at: Date | null;
  handled_by: string | null;
  /** Someone should look at it, and nobody has yet. */
  needs_attention: boolean;
  transcript_deleted_at: Date | null;
}

export interface CallEvent {
  seq: number;
  at_ms: number;
  type: string;
  data: Record<string, unknown>;
}

/**
 * What a call amounted to, worked out here so that filters, badges and the dashboard cannot disagree.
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

const CALLS = `(
  SELECT *, handled_at IS NULL AND (staff_request IS NOT NULL OR state IN (${NEEDS_A_LOOK.map((state) => `'${state}'`).join(", ")})) AS needs_attention
  FROM (SELECT id, caller_name, caller_phone, summary, ${STATE} AS state, end_reason, duration_ms, created_at,
               staff_request, callback_phone, handled_at, handled_by, transcript_deleted_at
        FROM calls WHERE tenant_id = $1) AS described
) AS calls`;

export const CALLS_PER_PAGE = 50;

export interface CallSearch {
  states?: CallState[];
  /** Only calls nobody has dealt with: those asking for a person, those that went wrong, or both. */
  attention?: "any" | "requests" | "problems";
  text?: string;
  withinDays?: number;
  /** Both included, YYYY-MM-DD, as days in `timeZone`. */
  between?: { from: string; to: string; timeZone: string };
  page?: number;
  perPage?: number;
}

/** Newest first. `hasMore` says whether older calls match too. */
export async function findCalls(
  tenantId: number,
  { states, attention, text = "", withinDays, between, page = 1, perPage = CALLS_PER_PAGE }: CallSearch = {}
): Promise<{ calls: Call[]; hasMore: boolean }> {
  // "(555) 010-33" is a phone number; the digits in "20% off" are not.
  const digits = /^[\d\s().+-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  const rows = await query<Call>(
    `SELECT * FROM ${CALLS}
     WHERE ($2::text[] IS NULL OR state = ANY($2))
       AND ($3::text IS NULL OR caller_name ILIKE $3 OR summary ILIKE $3
            OR staff_request ILIKE $3 OR regexp_replace(caller_phone, '[^0-9]', '', 'g') LIKE $4)
       AND ($5::int IS NULL OR created_at > NOW() - make_interval(days => $5))
       AND ($8::text IS NULL OR (needs_attention AND ($8 = 'any' OR ($8 = 'requests') = (staff_request IS NOT NULL))))
       AND ($9::date IS NULL OR (created_at AT TIME ZONE $11)::date BETWEEN $9 AND $10::date)
     ORDER BY created_at DESC, id DESC LIMIT $6 OFFSET $7`,
    [
      tenantId, states ?? null,
      text ? `%${text.replace(/[\\%_]/g, "\\$&")}%` : null,
      // Fewer digits than this would match nearly every phone number.
      digits.length >= 3 ? `%${digits}%` : null,
      withinDays ?? null, perPage + 1, (page - 1) * perPage, attention ?? null,
      between?.from ?? null, between?.to ?? null, between?.timeZone ?? "UTC",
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

/** `by` is who dealt with it, or null to undo that. False when there is no such call. */
export async function setHandled(tenantId: number, id: number, by: string | null): Promise<boolean> {
  const rows = await query(
    `UPDATE calls SET handled_by = $3, handled_at = CASE WHEN $3::text IS NULL THEN NULL ELSE NOW() END
     WHERE id = $2 AND tenant_id = $1 RETURNING id`,
    [tenantId, id, by]
  );
  return rows.length > 0;
}

export interface CallOutcome {
  created_at: Date;
  booked: boolean;
  state: CallState;
  duration_ms: number | null;
}

export async function getRecentOutcomes(tenantId: number, days: number): Promise<CallOutcome[]> {
  return query<CallOutcome>(
    `SELECT created_at, COALESCE(outcome = 'booked', FALSE) AS booked, ${STATE} AS state, duration_ms FROM calls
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
