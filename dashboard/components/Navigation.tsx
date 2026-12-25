"use client";

import { Building2, CalendarDays, LayoutGrid, Phone, Settings, Waypoints } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const DAILY = [
  { href: "/", label: "Dashboard", icon: LayoutGrid },
  { href: "/calls", label: "Calls", icon: Phone },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
];
const SETUP = [
  { href: "/flow", label: "Call flow", icon: Waypoints },
  { href: "/settings", label: "Settings", icon: Settings },
];
const ADMIN = { href: "/admin", label: "Businesses", icon: Building2 };

const isCurrent = (href: string, pathname: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

export function SidebarNavigation({ isAdmin, open }: { isAdmin: boolean; open: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main">
      {[DAILY, SETUP, isAdmin ? [ADMIN] : []].filter((group) => group.length).map((group) => (
        <div key={group[0].href} className="space-y-1 border-t border-line py-3 first:border-t-0 first:pt-0">
          {group.map(({ href, label, icon: Icon }) => {
            const current = isCurrent(href, pathname);
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? "page" : undefined}
                className={`group relative flex h-9 items-center rounded-[10px] font-medium transition-colors ${open ? "gap-2.5 px-2.5" : "w-9 justify-center"} ${current ? "bg-surface text-ink shadow-[0_0_0_1px_#e9e9e9]" : "text-muted hover:bg-ink/5 hover:text-ink"}`}
              >
                <Icon aria-hidden size={16} strokeWidth={current ? 2 : 1.75} className="shrink-0" />
                {open ? label : (
                  <span className="pointer-events-none absolute left-full z-40 ml-3 whitespace-nowrap rounded-control bg-ink px-2 py-1 text-small text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">{label}</span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** Tabs for narrow screens. Businesses is left to wide ones, where its table fits. */
export function TabNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex">
      {[...DAILY, ...SETUP].map(({ href, label, icon: Icon }) => {
        const current = isCurrent(href, pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={`flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium ${current ? "text-ink" : "text-muted"}`}
          >
            <Icon aria-hidden size={19} strokeWidth={current ? 2.25 : 1.75} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
