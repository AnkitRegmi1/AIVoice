import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/current-user";
import { deleteGoogleTokens } from "@/features/calendar/google-connection";

export const DELETE = withUser(async (_request, { tenantId }) => {
  await deleteGoogleTokens(tenantId);
  return NextResponse.json({ ok: true });
});
