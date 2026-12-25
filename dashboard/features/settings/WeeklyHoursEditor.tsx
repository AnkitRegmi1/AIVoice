"use client";

import { Plus, X } from "lucide-react";
import { Button } from "@/components/Button";
import { capitalize, DAYS, type Day, type WeeklyHours } from "@/features/settings/business-hours";

const CLOSED: WeeklyHours = { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] };
const NEW_PERIOD: [string, string] = ["09:00", "17:00"];
/** Somewhere to start from, for someone with their own hours. */
export const NEW_WEEK: WeeklyHours = {
  ...CLOSED, monday: [NEW_PERIOD], tuesday: [NEW_PERIOD], wednesday: [NEW_PERIOD], thursday: [NEW_PERIOD], friday: [NEW_PERIOD],
};
const SIDES = [[0, "Opens"], [1, "Closes"]] as const;

export function WeeklyHoursEditor({ value, onChange, of }: {
  value: WeeklyHours | null;
  onChange: (value: WeeklyHours) => void;
  /** Whose hours they are, when not the business's. */
  of?: string;
}) {
  if (!value) {
    return (
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-4">
        <p className="max-w-md text-warn">Opening hours are not set, so Sarah will book at any time of day or night.</p>
        <Button onClick={() => onChange({ ...CLOSED, monday: [NEW_PERIOD] })}>Set opening hours</Button>
      </div>
    );
  }

  const setDay = (day: Day, periods: WeeklyHours[Day]) => onChange({ ...value, [day]: periods });

  return (
    <div className="panel divide-y divide-line">
      {DAYS.map((day) => {
        const periods = value[day] ?? [];
        const name = capitalize(day);
        return (
          <div key={day} role="group" aria-label={of ? `${of}, ${name}` : name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
            <span className="w-24 font-medium">{name}</span>
            <div className="flex-1 space-y-2">
              {periods.length === 0 ? <span className="text-muted">{of ? "Off" : "Closed"}</span> : null}
              {periods.map((period, index) => (
                <div key={index} className="flex items-center gap-2">
                  {SIDES.map(([side, label]) => (
                    <span key={side} className="flex items-center gap-2">
                      {side === 1 ? <span className="text-muted">to</span> : null}
                      <input
                        type="time"
                        aria-label={`${label}, ${name}`}
                        className="min-h-10 rounded-control border border-control bg-surface px-2 tabular-nums sm:min-h-9"
                        value={period[side]}
                        onChange={(event) => {
                          const next: [string, string] = [...period];
                          next[side] = event.target.value;
                          setDay(day, periods.map((other, i) => (i === index ? next : other)));
                        }}
                      />
                    </span>
                  ))}
                  <Button variant="quiet" compact aria-label={`Remove these hours on ${name}`} onClick={() => setDay(day, periods.filter((_, i) => i !== index))}>
                    <X aria-hidden size={16} />
                  </Button>
                </div>
              ))}
            </div>
            <Button
              variant="quiet"
              aria-label={periods.length ? `Add another opening period on ${name}` : of ? `Work on ${name}` : `Open on ${name}`}
              onClick={() => setDay(day, [...periods, periods.length ? [periods[periods.length - 1][1], "23:00"] : NEW_PERIOD])}
            >
              <Plus aria-hidden size={15} /> {periods.length ? "Add hours" : of ? "Work" : "Open"}
            </Button>
          </div>
        );
      })}
    </div>
  );
}
