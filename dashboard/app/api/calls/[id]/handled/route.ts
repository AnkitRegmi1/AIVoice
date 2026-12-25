import { NextResponse } from "next/server";
import { setHandled } from "@/features/calls/queries";
import { withUser } from "@/lib/auth/current-user";

export const PUT = withUser(async (request, { tenantId, email }, { params }: { params: Promise<{ id: string }> }) => {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { handled?: unknown } | null;
  if (typeof body?.handled !== "boolean") return NextResponse.json({ error: "handled must be true or false" }, { status: 400 });
  if (!(await setHandled(tenantId, id, body.handled ? email : null))) return NextResponse.json({ error: "Call not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
});
