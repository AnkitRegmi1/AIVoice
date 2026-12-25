import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/current-user";
import { cancelAppointment } from "@/features/calendar/appointments";

export const DELETE = withUser(async (_request, { tenantId }, { params }: { params: Promise<{ id: string }> }) => {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  if (!(await cancelAppointment(tenantId, id))) {
    return NextResponse.json({ error: "Appointment not found or already cancelled" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
});
