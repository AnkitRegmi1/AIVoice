import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/current-user";
import { deleteDocument } from "@/features/documents/queries";

export const DELETE = withUser(async (_request, { tenantId }, { params }: { params: Promise<{ id: string }> }) => {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  if (!(await deleteDocument(tenantId, id))) return NextResponse.json({ error: "Document not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
});
