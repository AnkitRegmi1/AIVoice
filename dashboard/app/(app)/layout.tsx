import { cookies } from "next/headers";
import { Frame } from "@/components/Frame";
import { AskProvider } from "@/features/ask/AskProvider";
import { findCalls } from "@/features/calls/queries";
import { getLineStatus } from "@/features/home/line-status";
import { getBusinessIdentity } from "@/features/settings/queries";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isDatabaseConfigured } from "@/lib/database";
import { formatPhone } from "@/lib/format";
import { SIDEBAR_COOKIE } from "@/components/sidebar-cookie";

const MOST_COUNTED = 9;

/** The frame around every signed-in page. Pages do their own access check and redirect to /login. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) return children;

  // The frame must still appear when the database is down, so the page's own error can be read.
  const ready = isDatabaseConfigured();
  const [business, line, waiting, cookieStore] = await Promise.all([
    ready ? getBusinessIdentity(user.tenantId).catch(() => null) : null,
    ready ? getLineStatus(user.tenantId).catch(() => null) : null,
    ready ? findCalls(user.tenantId, { attention: "any", perPage: MOST_COUNTED }).catch(() => null) : null,
    cookies(),
  ]);

  return (
    <Frame
      initialOpen={cookieStore.get(SIDEBAR_COOKIE)?.value === "open"}
      email={user.email}
      isAdmin={user.isAdmin}
      businessName={business?.name ?? "Your business"}
      answeredPhone={business?.answered_phone ? formatPhone(business.answered_phone) : null}
      line={line}
      waiting={waiting?.calls.length ? `${waiting.calls.length}${waiting.hasMore ? "+" : ""}` : null}
    >
      {ready ? <AskProvider>{children}</AskProvider> : (
        <div role="alert" className="panel mt-6 p-5">
          <h1 className="text-section">The database is not set up</h1>
          <p className="mt-1 text-muted">Set DATABASE_URL for the dashboard and restart it. Calls and settings appear after that.</p>
        </div>
      )}
    </Frame>
  );
}
