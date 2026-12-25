"use client";

import { Plus, X } from "lucide-react";
import { Button } from "@/components/Button";
import { MAX_MINUTES, MIN_MINUTES, type BookingOptions, type ServiceOption, type StaffOption } from "@/features/settings/booking-options";
import { NEW_WEEK, WeeklyHoursEditor } from "@/features/settings/WeeklyHoursEditor";

const newKey = () => `new-${crypto.randomUUID()}`;
const check = "h-4 w-4 accent-ink";

export function BookingOptionsEditor({ value, onChange }: { value: BookingOptions; onChange: (value: BookingOptions) => void }) {
  const { services, staff } = value;
  const setService = (key: string, change: Partial<ServiceOption>) =>
    onChange({ ...value, services: services.map((service) => (service.key === key ? { ...service, ...change } : service)) });
  const setStaff = (key: string, change: Partial<StaffOption>) =>
    onChange({ ...value, staff: staff.map((member) => (member.key === key ? { ...member, ...change } : member)) });

  function removeService(key: string) {
    onChange({
      services: services.filter((service) => service.key !== key),
      staff: staff.map((member) => ({ ...member, services: member.services && member.services.filter((other) => other !== key) })),
    });
  }

  return (
    <>
      <div role="group" aria-labelledby="services-label">
        <p id="services-label" className="mb-1.5 font-medium">Services</p>
        <ul className="panel divide-y divide-line">
          {services.map((service, index) => (
            <li key={service.key} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
              <input
                type="text" aria-label={`Name of service ${index + 1}`} placeholder="Deep tissue massage" className="input min-w-40 flex-1"
                value={service.name} onChange={(event) => setService(service.key, { name: event.target.value })}
              />
              <label className="flex items-center gap-2 text-muted">
                <input
                  type="number" required min={MIN_MINUTES} max={MAX_MINUTES} aria-label={`Minutes for ${service.name || `service ${index + 1}`}`}
                  className="input w-20 tabular-nums" value={service.minutes || ""}
                  onChange={(event) => setService(service.key, { minutes: event.target.valueAsNumber || 0 })}
                />
                minutes
              </label>
              <Button variant="quiet" compact disabled={services.length === 1} aria-label={`Remove ${service.name || `service ${index + 1}`}`} onClick={() => removeService(service.key)}>
                <X aria-hidden size={16} />
              </Button>
            </li>
          ))}
        </ul>
        <Button className="mt-2" onClick={() => onChange({ ...value, services: [...services, { key: newKey(), name: "", minutes: 45 }] })}>
          <Plus aria-hidden size={15} /> Add service
        </Button>
      </div>

      <div role="group" aria-labelledby="staff-label">
        <p id="staff-label" className="mb-1.5 font-medium">Staff</p>
        <ul className="panel divide-y divide-line">
          {staff.map((member, index) => {
            const who = member.name || `staff member ${index + 1}`;
            return (
              <li key={member.key} className="space-y-2.5 px-4 py-3">
                <div className="flex items-center gap-2">
                  <input
                    type="text" aria-label={`Name of staff member ${index + 1}`} placeholder="Ana" className="input flex-1"
                    value={member.name} onChange={(event) => setStaff(member.key, { name: event.target.value })}
                  />
                  <Button variant="quiet" compact disabled={staff.length === 1} aria-label={`Remove ${who}`} onClick={() => onChange({ ...value, staff: staff.filter(({ key }) => key !== member.key) })}>
                    <X aria-hidden size={16} />
                  </Button>
                </div>
                {services.length > 1 ? (
                  <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <legend className="sr-only">Services {who} does</legend>
                    <label className="flex min-h-8 items-center gap-2">
                      <input
                        type="checkbox" className={check} checked={member.services === null}
                        onChange={(event) => setStaff(member.key, { services: event.target.checked ? null : services.map(({ key }) => key) })}
                      />
                      Does every service
                    </label>
                    {member.services?.length !== undefined ? services.map((service) => (
                      <label key={service.key} className="flex min-h-8 items-center gap-2 text-muted">
                        <input
                          type="checkbox" className={check} checked={member.services?.includes(service.key) ?? false}
                          onChange={(event) => setStaff(member.key, {
                            services: event.target.checked
                              ? [...(member.services ?? []), service.key]
                              : (member.services ?? []).filter((key) => key !== service.key),
                          })}
                        />
                        {service.name || "Unnamed service"}
                      </label>
                    )) : null}
                  </fieldset>
                ) : null}
                <label className="flex min-h-8 items-center gap-2">
                  <input
                    type="checkbox" className={check} checked={member.weekly_hours === null}
                    onChange={(event) => setStaff(member.key, { weekly_hours: event.target.checked ? null : NEW_WEEK })}
                  />
                  Works whenever you are open
                </label>
                {member.weekly_hours ? <WeeklyHoursEditor of={who} value={member.weekly_hours} onChange={(weekly_hours) => setStaff(member.key, { weekly_hours })} /> : null}
              </li>
            );
          })}
        </ul>
        <Button className="mt-2" onClick={() => onChange({ ...value, staff: [...staff, { key: newKey(), name: "", weekly_hours: null, services: null }] })}>
          <Plus aria-hidden size={15} /> Add staff member
        </Button>
      </div>
    </>
  );
}
