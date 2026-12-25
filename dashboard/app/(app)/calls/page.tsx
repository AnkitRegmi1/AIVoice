import { Search } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Button, buttonClass } from "@/components/Button";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, Panel } from "@/components/Panel";
import { CallList } from "@/features/calls/CallList";
import type { CallState } from "@/features/calls/call-state";
import { findCalls, type CallSearch } from "@/features/calls/queries";
import { getTimeZone } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";
import { dayKey } from "@/lib/format";

export const metadata: Metadata = { title: "Calls" };

const FILTERS: Record<string, { label: string; states?: CallState[]; attention?: CallSearch["attention"] }> = {
  all: { label: "All" },
  booked: { label: "Booked", states: ["booked"] },
  changed: { label: "Changed", states: ["rescheduled", "cancelled"] },
  attention: { label: "Needs a look", attention: "any" },
};

const MAX_PAGE = 10_000;

type Search = Partial<Record<"show" | "q" | "page", string | string[]>>;

function callsUrl({ show, q, page = 1 }: { show: string; q: string; page?: number }): string {
  const params = new URLSearchParams();
  if (show !== "all") params.set("show", show);
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  return params.size ? `/calls?${params}` : "/calls";
}

export default async function CallsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const show = typeof search.show === "string" && Object.hasOwn(FILTERS, search.show) ? search.show : "all";
  const q = typeof search.q === "string" ? search.q.trim().slice(0, 100) : "";
  const page = Math.min(Math.max(Math.trunc(Number(search.page)) || 1, 1), MAX_PAGE);

  const { tenantId } = await requireUser(callsUrl({ show, q, page }));
  const [{ calls, hasMore }, timeZone] = await Promise.all([
    findCalls(tenantId, { states: FILTERS[show].states, attention: FILTERS[show].attention, text: q, page }),
    getTimeZone(tenantId),
  ]);
  const filtered = show !== "all" || q !== "" || page > 1;

  return (
    <>
      <AutoRefresh />
      <PageHeader title="Calls">Everyone who has called, newest first.</PageHeader>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter calls" className="flex max-w-full gap-0.5 overflow-x-auto rounded-xl bg-canvas p-1">
          {Object.entries(FILTERS).map(([key, { label }]) => (
            <Link
              key={key}
              href={callsUrl({ show: key, q })}
              aria-current={key === show ? "true" : undefined}
              className={`flex min-h-10 items-center whitespace-nowrap rounded-control px-3 font-medium transition-colors sm:min-h-7 ${key === show ? "bg-surface text-ink shadow-[0_0_0_1px_#e9e9e9]" : "text-muted hover:text-ink"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <Form action="/calls" role="search" className="flex w-full gap-2 sm:w-80">
          {show !== "all" ? <input type="hidden" name="show" value={show} /> : null}
          <input key={q} type="search" name="q" defaultValue={q} aria-label="Search calls" placeholder="Name, number or summary" className="input" />
          <Button type="submit" aria-label="Search"><Search aria-hidden size={16} /></Button>
        </Form>
      </div>

      <Panel>
        {calls.length ? (
          <CallList calls={calls} today={dayKey(new Date(), timeZone)} timeZone={timeZone} />
        ) : filtered ? (
          <EmptyState>No calls match. <Link href="/calls" className="font-medium text-ink underline underline-offset-2">Show all calls</Link></EmptyState>
        ) : (
          <EmptyState>No calls yet. They appear here as soon as someone rings the number Sarah answers.</EmptyState>
        )}
      </Panel>

      {page > 1 || hasMore ? (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-muted">
          {page > 1 ? <Link href={callsUrl({ show, q, page: page - 1 })} className={buttonClass()}>Newer</Link> : <span />}
          <span>Page {page}</span>
          {hasMore ? <Link href={callsUrl({ show, q, page: page + 1 })} className={buttonClass()}>Older</Link> : <span />}
        </nav>
      ) : null}
    </>
  );
}
