import Link from "next/link";
import { buttonClass } from "@/components/Button";
import { Mascot } from "@/components/Mascot";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center px-4 py-16 text-center">
      <Mascot mood="fallen" className="h-28" />
      <h1 className="mt-6 text-title">Page not found</h1>
      <p className="mt-1 max-w-md text-muted">The link may be wrong, or it belongs to another business.</p>
      <Link href="/calls" className={`${buttonClass("primary")} mt-5`}>See all calls</Link>
    </div>
  );
}
