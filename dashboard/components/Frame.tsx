"use client";

import { Bell, Building2, LogOut, PanelLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { createContext, useContext, useState, type CSSProperties, type ReactNode } from "react";
import { LogoMark } from "@/components/Logo";
import { Mascot, type Mood } from "@/components/Mascot";
import { SidebarNavigation, TabNavigation } from "@/components/Navigation";
import { SIDEBAR_COOKIE } from "@/components/sidebar-cookie";

interface FrameInfo {
  email: string;
  isAdmin: boolean;
  businessName: string;
  answeredPhone: string | null;
  line: { mood: Mood; title: string; detail: string } | null;
  /** Calls nobody has dealt with, such as "3" or "9+". Null when there are none. */
  waiting: string | null;
}

const FrameContext = createContext<(FrameInfo & { open: boolean; toggle: () => void }) | null>(null);

/** Everything around a page. Its top bar is drawn by PageHeader, which knows the title. */
export function Frame({ initialOpen, children, ...info }: FrameInfo & { initialOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initialOpen);
  const onDashboard = usePathname() === "/";
  const { isAdmin, businessName, answeredPhone, line } = info;

  function toggle() {
    document.cookie = `${SIDEBAR_COOKIE}=${open ? "closed" : "open"}; path=/; max-age=31536000; samesite=lax`;
    setOpen(!open);
  }

  return (
    <FrameContext value={{ ...info, open, toggle }}>
      <div className="min-h-dvh lg:grid lg:grid-cols-[var(--sidebar)_minmax(0,1fr)]" style={{ "--sidebar": open ? "216px" : "60px" } as CSSProperties}>
        <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-ink focus:px-3 focus:py-2 focus:text-white">
          Skip to content
        </a>

        <aside id="sidebar" className="sticky top-0 z-30 hidden h-dvh flex-col border-r border-line bg-canvas px-3 lg:flex">
          <div className="-mx-3 mb-3 flex h-14 shrink-0 items-center gap-2.5 border-b border-line px-4 text-section">
            <LogoMark className="h-7 w-7 shrink-0" />{open ? "Tranquil AI" : null}
          </div>
          {open ? (
            <div className="mb-4 rounded-[10px] border border-line px-3 py-2">
              <p className="truncate font-medium" title={businessName}>{businessName}</p>
              <p className="text-small text-muted">{answeredPhone ?? "No phone number yet"}</p>
            </div>
          ) : null}
          <SidebarNavigation isAdmin={isAdmin} open={open} />
          {/* The dashboard has its own, larger Sarah. */}
          {line && !onDashboard ? (
            <div className={`mt-auto pb-4 ${open ? "" : "-mx-1"}`} title={open ? undefined : `${line.title}. ${line.detail}`}>
              <Mascot mood={line.mood} className={`relative mx-auto ${open ? "-mb-1 h-16" : "h-10"}`} />
              {open ? (
                <div className="rounded-xl border border-line bg-surface px-3 py-2 text-center">
                  <p className="font-medium">{line.title}</p>
                  <p className="text-small text-muted">{line.detail}</p>
                </div>
              ) : <span className="sr-only">{line.title}. {line.detail}</span>}
            </div>
          ) : null}
        </aside>

        <main id="content" className="min-w-0 px-4 pb-24 sm:px-6 lg:pb-12">{children}</main>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
          <TabNavigation />
        </div>
      </div>
    </FrameContext>
  );
}

const barButton = "flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] transition-colors hover:bg-canvas sm:h-8 sm:w-8";

export function SidebarToggle() {
  const frame = useContext(FrameContext);
  if (!frame) return null;
  return (
    <>
      <LogoMark className="h-7 w-7 shrink-0 lg:hidden" />
      <button type="button" onClick={frame.toggle} aria-expanded={frame.open} aria-controls="sidebar" aria-label="Wide sidebar" className={`${barButton} -ml-1.5 hidden text-muted hover:text-ink lg:flex`}>
        <PanelLeft aria-hidden size={16} strokeWidth={1.75} />
      </button>
    </>
  );
}

/** Calls waiting for a person, and the account. */
export function FrameActions() {
  const frame = useContext(FrameContext);
  if (!frame) return null;
  const { waiting, email, isAdmin } = frame;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      <Link href="/calls?show=attention" aria-label={waiting ? `${waiting} calls need a look` : "No calls need a look"} className={`${barButton} relative border border-line`}>
        <Bell aria-hidden size={15} strokeWidth={1.75} />
        {waiting ? <span aria-hidden className="absolute -right-1.5 -top-1.5 min-w-[1.125rem] rounded-full bg-danger px-1 text-center text-[0.625rem] font-semibold leading-[1.125rem] text-white">{waiting}</span> : null}
      </Link>
      <button type="button" popoverTarget="account" aria-label="Account" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink font-medium uppercase text-white sm:h-8 sm:w-8">
        {email[0]}
      </button>
      <div id="account" popover="auto" className="fixed left-auto right-4 top-14 m-0 w-60 rounded-xl border border-line bg-surface p-1.5 text-body text-ink shadow-float sm:right-6">
        <p className="truncate px-2.5 py-2 text-muted" title={email}>{email}</p>
        {isAdmin ? <Link href="/admin" className="flex min-h-10 items-center gap-2.5 rounded-control px-2.5 hover:bg-canvas lg:hidden"><Building2 aria-hidden size={15} /> Businesses</Link> : null}
        <button type="button" onClick={() => signOut({ callbackUrl: "/login" })} className="flex min-h-10 w-full items-center gap-2.5 rounded-control px-2.5 hover:bg-canvas sm:min-h-9">
          <LogOut aria-hidden size={15} /> Sign out
        </button>
      </div>
    </div>
  );
}
