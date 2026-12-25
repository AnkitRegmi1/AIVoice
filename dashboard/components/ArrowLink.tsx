import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/Button";

/** The small "View all" button in the corner of a panel. */
export function ArrowLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className={`${buttonClass()} shrink-0 !text-small text-muted`}>{children} <ArrowRight aria-hidden size={14} /></Link>;
}
