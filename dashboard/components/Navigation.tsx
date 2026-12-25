"use client";

import { Building2, CalendarDays, House, Phone, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Home", icon: House },
  { href: "/calls", label: "Calls", icon: Phone },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/settings", label: "Settings", icon: Settings },
];
const ADMIN_ITEM = { href: "/admin", label: "Businesses", icon: Building2 };

/** The same links as a sidebar list on wide screens and as bottom tabs on narrow ones. */
export function Navigation({ isAdmin, layout }: { isAdmin: boolean; layout: "sidebar" | "tabs" }) {
  const pathname = usePathname();
  const items = isAdmin ? [...ITEMS, ADMIN_ITEM] : ITEMS;
  const tabs = layout === "tabs";

  return (
    <nav aria-label="Main" className={tabs ? "flex" : "space-y-0.5"}>
      {items.map(({ href, label, icon: Icon }) => {
        const current = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={tabs
              ? `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium ${current ? "text-ink" : "text-muted"}`
              : `flex h-9 items-center gap-2.5 rounded-control px-2.5 font-medium transition-colors ${current ? "bg-ink/[0.08] text-ink" : "text-muted hover:bg-ink/5 hover:text-ink"}`}
          >
            <Icon aria-hidden size={tabs ? 20 : 17} strokeWidth={current ? 2.25 : 1.75} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
