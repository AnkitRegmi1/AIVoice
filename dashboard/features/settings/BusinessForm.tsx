"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/Button";
import { BookingOptionsEditor } from "@/features/settings/BookingOptionsEditor";
import type { BusinessInfo, Settings } from "@/features/settings/queries";
import { Field, Section } from "@/features/settings/Section";
import { useUnsavedWarning } from "@/features/settings/useUnsavedWarning";
import { WeeklyHoursEditor } from "@/features/settings/WeeklyHoursEditor";
import { request } from "@/lib/request";

type TextField = Exclude<keyof BusinessInfo, "weekly_hours" | "time_zone" | "text_customers" | "transcript_days">;

const KEEP_DAYS = [7, 30, 90, 180, 365];

export function BusinessForm({ initial, timeZones }: { initial: Settings; timeZones: string[] }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const data = draft.info;
  useUnsavedWarning(changed);

  function change(part: Partial<Settings>) {
    setDraft((current) => ({ ...current, ...part }));
    setJustSaved(false);
  }
  const update = (info: Partial<BusinessInfo>) => change({ info: { ...data, ...info } });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const result = await request<Settings>("/api/business-info", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      setSaved(result);
      setDraft(result);
      setJustSaved(true);
      router.refresh(); // The sidebar shows the business name.
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const text = (field: TextField, hinted = false) => ({
    id: field,
    className: "input",
    value: data[field] ?? "",
    "aria-describedby": hinted ? `${field}-hint` : undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update({ [field]: event.target.value || null }),
  });

  return (
    <form onSubmit={save}>
      <fieldset disabled={saving} className="min-w-0">
        <Section id="business" title="Business" description="The basics Sarah gives callers, and the time zone every booking is made in.">
          <Field id="business_name" label="Business name" hint="Sarah says this when she answers.">
            <input type="text" {...text("business_name", true)} />
          </Field>
          <Field id="time_zone" label="Time zone" hint="Check this before taking calls. Bookings use it.">
            <select id="time_zone" aria-describedby="time_zone-hint" className="input px-2" value={data.time_zone} onChange={(event) => update({ time_zone: event.target.value })}>
              {timeZones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
            </select>
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="address" label="Address"><input type="text" autoComplete="off" {...text("address")} /></Field>
            <Field id="phone" label="Phone number for customers" hint="Given out when callers ask how to reach your staff.">
              <input type="tel" autoComplete="off" {...text("phone", true)} />
            </Field>
          </div>
        </Section>

        <Section id="hours" title="Opening hours" description="Sarah only books appointments that start and finish inside these hours.">
          <WeeklyHoursEditor value={data.weekly_hours} onChange={(weekly_hours) => update({ weekly_hours })} />
        </Section>

        <Section id="bookings" title="Services and staff" description="What callers can book, how long it takes, and who does it. Each person takes one booking at a time. Bookings already made keep their length.">
          <BookingOptionsEditor value={draft.booking} onChange={(booking) => change({ booking })} />
        </Section>

        <Section id="texts" title="Texts" description="Sent from the number Sarah answers. In the US, that number must first be registered in Twilio, or phone companies block its texts.">
          <Field id="alert_phone" label="Your mobile number" hint="Gets a text when a caller asks for a person. Leave empty to see requests only on the dashboard.">
            <input type="tel" autoComplete="off" placeholder="+15551234567" {...text("alert_phone", true)} />
          </Field>
          <label className="flex min-h-8 items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-ink" checked={data.text_customers} onChange={(event) => update({ text_customers: event.target.checked })} />
            Text customers when an appointment is booked, moved or cancelled
          </label>
        </Section>

        <Section id="transcripts" title="Transcripts" description="Callers are told that they are transcribed before Sarah answers. Some places also require their consent, so check your local rules.">
          <Field id="transcript_days" label="Delete what was said after" hint="This cannot be undone. Names, numbers, summaries and bookings are kept.">
            <select
              id="transcript_days" aria-describedby="transcript_days-hint" className="input px-2" value={data.transcript_days ?? ""}
              onChange={(event) => update({ transcript_days: event.target.value ? Number(event.target.value) : null })}
            >
              {[...new Set([...KEEP_DAYS, ...(data.transcript_days ? [data.transcript_days] : [])])].sort((a, b) => a - b).map((days) => <option key={days} value={days}>{days} days</option>)}
              <option value="">Never delete</option>
            </select>
          </Field>
        </Section>

        <Section id="knowledge" title="What Sarah knows" description="Changes apply from the next call. For longer material, such as policies or price lists, add a document below.">
          <Field id="services" label="About your services" hint="Sarah uses this to describe them. What can be booked is set above.">
            <textarea rows={3} placeholder="Swedish massage, deep tissue, gift cards" {...text("services", true)} />
          </Field>
          <Field id="extra_notes" label="Booking notes">
            <textarea rows={3} placeholder="Please arrive 10 minutes early" {...text("extra_notes")} />
          </Field>
          <Field id="custom_instructions" label="Rules for Sarah" hint="She follows these unless they conflict with her built-in rules, such as saying that she is an AI.">
            <textarea rows={5} placeholder="Always mention free parking. If asked about prices, say they depend on the service." {...text("custom_instructions", true)} />
          </Field>
        </Section>
      </fieldset>

      {changed || justSaved ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center px-4 lg:bottom-6 lg:left-[var(--sidebar)]">
          <div className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2 rounded-panel border border-line bg-surface py-2 pl-4 pr-2 shadow-float">
            <p role="status" className={error ? "font-medium text-danger" : ""}>
              {error ?? (changed ? "Unsaved changes" : "Saved. Sarah uses this from the next call.")}
            </p>
            <div className="flex gap-2">
              {changed ? (
                <>
                  <Button variant="quiet" disabled={saving} onClick={() => { setDraft(saved); setError(null); }}>Discard</Button>
                  <Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
                </>
              ) : <Button variant="quiet" onClick={() => setJustSaved(false)}>Close</Button>}
            </div>
          </div>
        </div>
      ) : null}
    </form>
  );
}
