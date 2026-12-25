import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/current-user";
import { createTenant } from "@/features/businesses/queries";

const E164 = /^\+[1-9]\d{6,14}$/;

/** Receives the plain HTML form on /admin and returns there, with the problem if there was one. */
export const POST = withUser(async (request, user) => {
  if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Relative, so it stays on the public address when running behind a proxy.
  const back = (error?: string) =>
    new Response(null, { status: 303, headers: { Location: error ? `/admin?error=${encodeURIComponent(error)}` : "/admin" } });

  const form = await request.formData();
  const name = String(form.get("name") ?? "").trim();
  const phone = String(form.get("twilioPhone") ?? "").replace(/[\s().-]/g, "") || null;
  if (!name) return back("Enter a business name.");
  if (phone && !E164.test(phone)) return back("Enter the phone number with its country code, like +15551234567.");
  if (!(await createTenant(name, phone))) return back("Another business already uses that phone number.");
  return back();
});
