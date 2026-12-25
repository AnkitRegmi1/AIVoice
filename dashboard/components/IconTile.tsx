import type { LucideIcon } from "lucide-react";

export function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-line bg-surface shadow-card">
      <Icon aria-hidden size={15} strokeWidth={1.75} />
    </span>
  );
}
