import { openIntervals, describeWeeklyHours, type Period, type WeeklyHours } from "./business-hours.ts";
import { openStartWindows, suggestStarts } from "./availability.ts";
import { localDate, localTime, parseBusinessDateTime, validDate, weekday, zonedInstant } from "./time.ts";

/** Must match the interval in the appointments_no_overlap constraint. */
export const APPOINTMENT_MINUTES = 45;
const DURATION_MS = APPOINTMENT_MINUTES * 60_000;
const MAX_DAYS_AHEAD = 365;

/** Thrown by the appointment store when the database rejects an overlapping booking. */
export class SlotTakenError extends Error {}

/** What the booking rules need to know about a business. */
export interface BookingBusiness {
  tenantId: number;
  timeZone: string;
  weeklyHours: WeeklyHours | null;
}

/** Who is on the line, taken from the phone call itself. */
export interface Caller {
  callSid: string;
  callerPhone?: string | null;
}

/** The parts of a stored appointment that callers are told about. */
export interface BookedAppointment {
  id: number;
  callerName: string | null;
  scheduledAt: Date;
}

type OwnedBy = Caller & { tenantId: number; now: Date };

/** Storage for appointments. `create` and `rescheduleForCaller` throw SlotTakenError on an overlap. */
export interface BookingStore {
  create(data: Caller & { tenantId: number; callerName: string; scheduledAt: Date }): Promise<BookedAppointment>;
  findBookedInCall(key: { tenantId: number; callSid: string; scheduledAt: Date }): Promise<BookedAppointment | null>;
  busyIntervals(tenantId: number, from: Date, to: Date): Promise<Period[]>;
  listUpcomingForCaller(caller: OwnedBy): Promise<BookedAppointment[]>;
  cancelForCaller(request: OwnedBy & { appointmentId: number }): Promise<BookedAppointment | null>;
  rescheduleForCaller(request: OwnedBy & { appointmentId: number; scheduledAt: Date }): Promise<BookedAppointment | null>;
}

export interface BusyCalendar {
  busyIntervals(tenantId: number, from: Date, to: Date, timeZone: string): Promise<Period[]>;
}

export type RejectionReason =
  "invalid_time" | "invalid_date" | "in_past" | "too_far_ahead" | "outside_hours" | "slot_taken" | "not_found";

export type Rejection = { status: "rejected"; reason: RejectionReason; hours?: string };

const rejected = (reason: RejectionReason, details: { hours?: string } = {}): Rejection => ({ status: "rejected", reason, ...details });

export type BookingService = ReturnType<typeof createBookingService>;

/**
 * Every booking rule the business relies on. The model proposes; this decides.
 *
 * Expected refusals are returned as {status: "rejected", reason}. Failures (database or calendar
 * unreachable) throw, so a caller can never be told "you're booked" because a check was skipped.
 */
export function createBookingService({ appointments, calendar, clock = () => new Date(), onChange = () => {} }: {
  appointments: BookingStore;
  calendar: BusyCalendar;
  clock?: () => Date;
  onChange?: () => void;
}) {
  function describe(appointment: BookedAppointment, { timeZone }: BookingBusiness) {
    const date = localDate(appointment.scheduledAt, timeZone);
    return {
      appointment_id: appointment.id,
      name: appointment.callerName,
      date,
      weekday: weekday(date),
      time: localTime(appointment.scheduledAt, timeZone),
    };
  }

  function validateStart(business: BookingBusiness, startsAt: string): Rejection | (Period & { status: "ok" }) {
    const start = parseBusinessDateTime(startsAt, business.timeZone);
    if (!start) return rejected("invalid_time");
    const now = clock();
    if (start <= now) return rejected("in_past");
    if (start.getTime() - now.getTime() > MAX_DAYS_AHEAD * 86_400_000) return rejected("too_far_ahead");
    const end = new Date(start.getTime() + DURATION_MS);
    const open = openIntervals(business.weeklyHours, localDate(start, business.timeZone), business.timeZone);
    if (!open.some((period) => period.start <= start && end <= period.end)) {
      return rejected("outside_hours", business.weeklyHours ? { hours: describeWeeklyHours(business.weeklyHours) } : {});
    }
    return { status: "ok", start, end };
  }

  async function calendarIsBusy(business: BookingBusiness, { start, end }: Period) {
    return (await calendar.busyIntervals(business.tenantId, start, end, business.timeZone)).length > 0;
  }

  return {
    async availability(business: BookingBusiness, date: string) {
      if (!validDate(date)) return rejected("invalid_date");
      const { tenantId, timeZone } = business;
      const now = clock();
      if (date < localDate(now, timeZone)) return rejected("in_past");

      const dayStart = zonedInstant(date, "00:00", timeZone);
      const dayEnd = zonedInstant(date, "24:00", timeZone);
      const [booked, external] = await Promise.all([
        appointments.busyIntervals(tenantId, dayStart, dayEnd),
        calendar.busyIntervals(tenantId, dayStart, dayEnd, timeZone),
      ]);
      const windows = openStartWindows({
        open: openIntervals(business.weeklyHours, date, timeZone),
        busy: [...booked, ...external],
        durationMs: DURATION_MS,
        notBefore: now,
      });
      const time = (instant: Date) => localTime(instant, timeZone);
      return {
        status: "ok" as const,
        date,
        weekday: weekday(date),
        hours_enforced: Boolean(business.weeklyHours),
        start_windows: windows.map(({ from, to }) => ({ from: time(from), to: time(to) })),
        suggested_times: suggestStarts(windows).map(time),
      };
    },

    async book(business: BookingBusiness, { callerName, callerPhone, callSid, startsAt }: Caller & { callerName: string; startsAt: string }) {
      const slot = validateStart(business, startsAt);
      if (slot.status !== "ok") return slot;
      if (await calendarIsBusy(business, slot)) return rejected("slot_taken");

      const { tenantId } = business;
      let appointment: BookedAppointment | null;
      try {
        // No "is it free?" query first: two callers could both see a free slot. The database decides.
        appointment = await appointments.create({ tenantId, callerName, callerPhone, callSid, scheduledAt: slot.start });
      } catch (err) {
        if (!(err instanceof SlotTakenError)) throw err;
        // A retry after a lost reply collides with this caller's own booking. That is a success.
        appointment = await appointments.findBookedInCall({ tenantId, callSid, scheduledAt: slot.start });
        if (!appointment) return rejected("slot_taken");
      }
      onChange();
      return { status: "booked" as const, ...describe(appointment, business) };
    },

    async listForCaller(business: BookingBusiness, caller: Caller) {
      const found = await appointments.listUpcomingForCaller({ tenantId: business.tenantId, ...caller, now: clock() });
      return { status: "ok" as const, appointments: found.map((appointment) => describe(appointment, business)) };
    },

    async cancel(business: BookingBusiness, { appointmentId, ...caller }: Caller & { appointmentId: number }) {
      const appointment = await appointments.cancelForCaller({
        tenantId: business.tenantId, appointmentId, ...caller, now: clock(),
      });
      if (!appointment) return rejected("not_found");
      onChange();
      return { status: "cancelled" as const, ...describe(appointment, business) };
    },

    async reschedule(business: BookingBusiness, { appointmentId, startsAt, ...caller }: Caller & { appointmentId: number; startsAt: string }) {
      const slot = validateStart(business, startsAt);
      if (slot.status !== "ok") return slot;
      if (await calendarIsBusy(business, slot)) return rejected("slot_taken");
      try {
        // One UPDATE: if the new time is taken, the original booking is untouched.
        const appointment = await appointments.rescheduleForCaller({
          tenantId: business.tenantId, appointmentId, ...caller, scheduledAt: slot.start, now: clock(),
        });
        if (!appointment) return rejected("not_found");
        onChange();
        return { status: "rescheduled" as const, ...describe(appointment, business) };
      } catch (err) {
        if (err instanceof SlotTakenError) return rejected("slot_taken");
        throw err;
      }
    },
  };
}
