import Link from "next/link";
import { buttonClass } from "@/components/Button";

export default function NotFound() {
  return (
    <div className="panel p-5">
      <h1 className="text-section">Page not found</h1>
      <p className="mt-1 text-muted">The link may be wrong, or it belongs to another business.</p>
      <Link href="/calls" className={`${buttonClass()} mt-4`}>See all calls</Link>
    </div>
  );
}
