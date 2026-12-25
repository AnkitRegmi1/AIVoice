import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { getCalendarConnection } from "@/features/calendar/google-connection";
import { GoogleCalendarSection } from "@/features/calendar/GoogleCalendarSection";
import { DocumentsSection } from "@/features/documents/DocumentsSection";
import { getDocuments } from "@/features/documents/queries";
import { BusinessForm } from "@/features/settings/BusinessForm";
import { EMPTY_BUSINESS, getBookingOptions, getBusinessInfo } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { tenantId } = await requireUser("/settings");
  const [saved, documents, connection, booking] = await Promise.all([
    getBusinessInfo(tenantId), getDocuments(tenantId), getCalendarConnection(tenantId), getBookingOptions(tenantId),
  ]);
  const info = saved ?? EMPTY_BUSINESS;
  // Computed once here: server and browser can ship different lists, which would break hydration.
  const timeZones = [...new Set([info.time_zone, "UTC", ...Intl.supportedValuesOf("timeZone")])];

  return (
    <>
      <PageHeader title="Settings">What Sarah tells callers, and when she can book them in.</PageHeader>
      <BusinessForm initial={{ info, booking }} timeZones={timeZones} />
      <DocumentsSection documents={documents} timeZone={info.time_zone} />
      <GoogleCalendarSection
        connectedAt={connection?.updated_at ?? null}
        available={Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim())}
        timeZone={info.time_zone}
      />
    </>
  );
}
