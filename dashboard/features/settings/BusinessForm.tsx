"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/Button";
import type { BusinessInfo } from "@/features/settings/queries";
import { Field, Section } from "@/features/settings/Section";
import { useUnsavedWarning } from "@/features/settings/useUnsavedWarning";
import { WeeklyHoursEditor } from "@/features/settings/WeeklyHoursEditor";
import { request } from "@/lib/request";

type TextField = Exclude<keyof BusinessInfo, "weekly_hours" | "time_zone">;

export function BusinessForm({ initial, timeZones }: { initial: BusinessInfo; timeZones: string[] }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [data, setData] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = JSON.stringify(data) !== JSON.stringify(saved);
  useUnsavedWarning(changed);

  function update(change: Partial<BusinessInfo>) {
    setData((current) => ({ ...current, ...change }));
    setJustSaved(false);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const result = await request<BusinessInfo>("/api/business-info", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      setSaved(result);
      setData(result);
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

        <Section id="knowledge" title="What Sarah knows" description="Changes apply from the next call. For longer material, such as policies or price lists, add a document below.">
          <Field id="services" label="Services">
            <textarea rows={3} placeholder="Swedish massage, deep tissue, gift cards" {...text("services")} />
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
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center px-4 lg:bottom-6 lg:left-[232px]">
          <div className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2 rounded-panel border border-line bg-surface py-2 pl-4 pr-2 shadow-float">
            <p role="status" className={error ? "font-medium text-danger" : ""}>
              {error ?? (changed ? "Unsaved changes" : "Saved. Sarah uses this from the next call.")}
            </p>
            <div className="flex gap-2">
              {changed ? (
                <>
                  <Button variant="quiet" disabled={saving} onClick={() => { setData(saved); setError(null); }}>Discard</Button>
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
