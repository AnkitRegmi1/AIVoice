import { query } from "@/lib/database";

export interface TextProblem {
  /** The latest alert to the owner failed, or no text at all has gone out in the past week. */
  kind: "alert" | "all";
  reason: string;
}

/** One failed text to a customer is usually a landline, which is shown on that appointment instead. */
export async function getTextProblem(tenantId: number): Promise<TextProblem | null> {
  const [row] = await query<{ alert_failed: boolean | null; any_sent: boolean | null; error: string | null }>(
    `WITH recent AS (
       SELECT * FROM text_messages
       WHERE tenant_id = $1 AND created_at > NOW() - INTERVAL '7 days' AND state IN ('sent', 'delivered', 'failed')
     )
     SELECT (SELECT state = 'failed' FROM recent WHERE kind = 'staff_request' ORDER BY id DESC LIMIT 1) AS alert_failed,
       (SELECT BOOL_OR(state <> 'failed') FROM recent) AS any_sent,
       (SELECT error FROM recent WHERE state = 'failed' ORDER BY kind = 'staff_request' DESC, id DESC LIMIT 1) AS error`,
    [tenantId]
  );
  const reason = row.error ?? "Twilio gave no reason.";
  if (row.any_sent === false) return { kind: "all", reason };
  return row.alert_failed ? { kind: "alert", reason } : null;
}
