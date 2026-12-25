"use client";

import { useRouter } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { request } from "@/lib/request";

export function CancelAppointmentButton({ id, name, when, canText }: { id: number; name: string; when: string; canText: boolean }) {
  const router = useRouter();
  return (
    <ConfirmButton
      label={`Cancel ${name}, ${when}`}
      title={`Cancel ${name}, ${when}?`}
      body={`The time becomes free for other callers. ${canText ? "The customer is texted, but a landline will not get it." : "The customer is not told automatically, so let them know."}`}
      action="Cancel appointment"
      onConfirm={async () => {
        await request(`/api/appointments/${id}`, { method: "DELETE" });
        router.refresh();
      }}
    >
      Cancel
    </ConfirmButton>
  );
}
