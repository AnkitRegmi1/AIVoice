"use client";

import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Badge } from "@/components/Badge";
import { Button } from "@/components/Button";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Section } from "@/features/settings/Section";
import { formatDateTime } from "@/lib/format";
import { request } from "@/lib/request";

export function GoogleCalendarSection({ connectedAt, available, timeZone }: {
  /** Null when not connected. */
  connectedAt: Date | null;
  /** False when this installation has no Google credentials. */
  available: boolean;
  timeZone: string;
}) {
  const router = useRouter();
  const connect = () => signIn("google", { callbackUrl: "/settings" });

  return (
    <Section id="google-calendar" title="Google Calendar" description="Optional. Sarah avoids times when you are busy, and adds her bookings to your calendar. She never sees what your events are called.">
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-4">
        <div>
          {connectedAt ? <Badge tone="google">Connected</Badge> : <Badge>Not connected</Badge>}
          <p className="mt-1.5 text-muted">
            {connectedAt ? `Since ${formatDateTime(connectedAt, timeZone)}`
              : available ? "Sarah only knows about the appointments she booked herself."
              : "Whoever runs this dashboard needs to set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first."}
          </p>
        </div>
        <div className="flex gap-2">
          {connectedAt ? (
            <ConfirmButton
              title="Disconnect Google Calendar?"
              body="Sarah stops checking when you are busy, so she may book over your other events. New bookings are not added to Google."
              action="Disconnect"
              onConfirm={async () => {
                await request("/api/google-calendar/disconnect", { method: "DELETE" });
                router.refresh();
              }}
            >
              Disconnect
            </ConfirmButton>
          ) : null}
          <Button disabled={!available} onClick={connect}>{connectedAt ? "Reconnect" : "Connect"}</Button>
        </div>
      </div>
    </Section>
  );
}
