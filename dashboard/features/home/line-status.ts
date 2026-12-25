import type { Mood } from "@/components/Mascot";
import { query } from "@/lib/database";
import { dayKey, formatNearby } from "@/lib/format";

export interface LineStatus {
  mood: Mood;
  title: string;
  detail: string;
}

/** What is known about Sarah's line. It says when she last answered, because the dashboard cannot tell whether she would now. */
export async function getLineStatus(tenantId: number): Promise<LineStatus> {
  const [line] = await query<{ has_phone: boolean; time_zone: string; live: number; last_call: Date | null }>(
    `SELECT t.twilio_phone IS NOT NULL AS has_phone, COALESCE(b.time_zone, 'UTC') AS time_zone,
            (SELECT COUNT(*)::int FROM calls WHERE tenant_id = t.id AND status = 'in_progress'
               AND created_at > NOW() - INTERVAL '65 minutes') AS live,
            (SELECT MAX(created_at) FROM calls WHERE tenant_id = t.id) AS last_call
     FROM tenants t LEFT JOIN business_info b ON b.tenant_id = t.id WHERE t.id = $1`,
    [tenantId]
  );
  if (!line?.has_phone) return { mood: "worried", title: "No phone number", detail: "Callers cannot reach her" };
  if (line.live) return { mood: "talking", title: "On the phone", detail: line.live === 1 ? "1 caller right now" : `${line.live} callers right now` };
  if (!line.last_call) return { mood: "asleep", title: "No calls yet", detail: "Ring Sarah to try her out" };
  const today = dayKey(new Date(), line.time_zone);
  return { mood: "calm", title: "Last call", detail: formatNearby(line.last_call, today, line.time_zone) };
}
