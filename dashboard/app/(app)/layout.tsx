import { Logo } from "@/components/Logo";
import { Navigation } from "@/components/Navigation";
import { SignOutButton } from "@/components/SignOutButton";
import { getBusinessIdentity } from "@/features/settings/queries";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isDatabaseConfigured } from "@/lib/database";
import { formatPhone } from "@/lib/format";

/** The frame around every signed-in page. Pages do their own access check and redirect to /login. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) return children;

  // The frame must still appear when the database is down, so the page's own error can be read.
  const business = isDatabaseConfigured() ? await getBusinessIdentity(user.tenantId).catch(() => null) : null;
  const businessName = business?.name ?? "Your business";

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-ink focus:px-3 focus:py-2 focus:text-white">
        Skip to content
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line px-3 py-4 lg:flex">
        <div className="px-2.5"><Logo /></div>
        <div className="mb-4 mt-5 px-2.5">
          <p className="truncate font-semibold">{businessName}</p>
          <p className="text-small text-muted">
            {business?.answered_phone ? `Sarah answers ${formatPhone(business.answered_phone)}` : "No phone number yet"}
          </p>
        </div>
        <Navigation isAdmin={user.isAdmin} layout="sidebar" />
        <div className="mt-auto border-t border-line pt-3">
          <p className="truncate px-2.5 text-small text-muted" title={user.email}>{user.email}</p>
          <SignOutButton />
        </div>
      </aside>

      <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-2 lg:hidden">
        <p className="truncate font-semibold">{businessName}</p>
        <SignOutButton />
      </header>

      <main id="content" className="mx-auto w-full max-w-[1120px] px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-16 lg:pt-8">
        {isDatabaseConfigured() ? children : (
          <div role="alert" className="panel p-5">
            <h1 className="text-section">The database is not set up</h1>
            <p className="mt-1 text-muted">Set DATABASE_URL for the dashboard and restart it. Calls and settings appear after that.</p>
          </div>
        )}
      </main>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        <Navigation isAdmin={user.isAdmin} layout="tabs" />
      </div>
    </div>
  );
}
