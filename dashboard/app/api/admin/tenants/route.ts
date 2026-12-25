import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/current-user";
import { parsePhone, PHONE_HELP } from "@/lib/phone";
import { createTenant } from "@/features/businesses/queries";

/** Receives the plain HTML form on /admin and returns there, with the problem if there was one. */
export const POST = withUser(async (request, user) => {
  if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Relative, so it stays on the public address when running behind a proxy.
  const back = (error?: string) =>
    new Response(null, { status: 303, headers: { Location: error ? `/admin?error=${encodeURIComponent(error)}` : "/admin" } });

  const form = await request.formData();
  const name = String(form.get("name") ?? "").trim();
  const typedPhone = String(form.get("twilioPhone") ?? "").trim();
  const phone = parsePhone(typedPhone);
  if (!name) return back("Enter a business name.");
  if (typedPhone && !phone) return back(PHONE_HELP);
  if (!(await createTenant(name, phone))) return back("Another business already uses that phone number.");
  return back();
});
