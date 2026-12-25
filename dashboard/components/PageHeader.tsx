import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { FrameActions, SidebarToggle } from "@/components/Frame";

/** The bar across the top of a page, then a line about the page. The bar's margins undo the padding of the frame. */
export function PageHeader({ title, children, action, back }: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <>
      <header className="sticky top-0 z-20 -mx-4 mb-5 flex h-14 items-center gap-2.5 border-b border-line bg-surface px-4 sm:-mx-6 sm:px-6">
        <SidebarToggle />
        {back ? (
          <Link href={back.href} aria-label={back.label} title={back.label} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-line transition-colors hover:bg-canvas sm:h-8 sm:w-8">
            <ArrowLeft aria-hidden size={15} />
          </Link>
        ) : null}
        <h1 className="min-w-0 truncate text-title">{title}</h1>
        <FrameActions />
      </header>
      {children || action ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="text-muted">{children}</div>{action}</div>
      ) : null}
    </>
  );
}
