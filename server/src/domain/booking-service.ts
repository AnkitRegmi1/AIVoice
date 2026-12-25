import { openIntervals, describeWeeklyHours, type Period, type WeeklyHours } from "./business-hours.ts";
import { intersect, mergeWindows, openStartWindows, suggestStarts, type StartWindow } from "./availability.ts";
import { matchName } from "./match-name.ts";
import { localDate, localTime, parseBusinessDateTime, validDate, weekday, zonedInstant } from "./time.ts";

const MINUTE_MS = 60_000;
const MAX_DAYS_AHEAD = 365;

/** Thrown by the appointment store when the person is already booked at that time. */
export class SlotTakenError extends Error {}

/** Thrown by the appointment store when this caller already made the same booking in this call. */
export class RepeatedBookingError extends Error {}

export interface Service {
  id: number;
  name: string;
  minutes: number;
}

export interface StaffMember {
  id: number;
  name: string;
  /** Null: whenever the business is open. */
  weeklyHours: WeeklyHours | null;
  /** Null: every service. */
  serviceIds: number[] | null;
}

/** What the booking rules need to know about a business. */
export interface BookingBusiness {
  tenantId: number;
  timeZone: string;
  weeklyHours: WeeklyHours | null;
  services: Service[];
  staff: StaffMember[];
}

/** Who is on the line, taken from the phone call itself. */
export interface Caller {
  callSid: string;
  callerPhone?: string | null;
}

/** What the caller asked for, in their words. */
export interface Wanted {
  service?: string;
  staff?: string;
}

/** The parts of a stored appointment that callers are told about. */
export interface BookedAppointment {
  id: number;
  callerName: string | null;
  scheduledAt: Date;
  minutes: number;
  serviceId: number;
  serviceName: string;
  staffId: number;
  /** Null when the business has only one person to book, whose name is not worth mentioning. */
  staffName: string | null;
}

type OwnedBy = Caller & { tenantId: number; now: Date };

/** Storage for appointments. `create` and `rescheduleForCaller` throw SlotTakenError on an overlap. */
export interface BookingStore {
  /** Also throws RepeatedBookingError. */
  create(data: Caller & {
    tenantId: number; callerName: string; scheduledAt: Date; minutes: number; serviceId: number; staffId: number;
  }): Promise<BookedAppointment>;
  findBookedInCall(key: { tenantId: number; callSid: string; callerName: string; scheduledAt: Date }): Promise<BookedAppointment | null>;
  busyIntervals(tenantId: number, from: Date, to: Date): Promise<(Period & { staffId: number })[]>;
  listUpcomingForCaller(caller: OwnedBy): Promise<BookedAppointment[]>;
  findForCaller(request: OwnedBy & { appointmentId: number }): Promise<BookedAppointment | null>;
  cancelForCaller(request: OwnedBy & { appointmentId: number }): Promise<BookedAppointment | null>;
  rescheduleForCaller(request: OwnedBy & { appointmentId: number; scheduledAt: Date; staffId: number }): Promise<BookedAppointment | null>;
}

export interface BusyCalendar {
  busyIntervals(tenantId: number, from: Date, to: Date, timeZone: string): Promise<Period[]>;
}

export type RejectionReason =
  | "invalid_time" | "invalid_date" | "in_past" | "too_far_ahead" | "outside_hours" | "slot_taken" | "not_found"
  | "service_needed" | "unknown_service" | "unknown_staff" | "wrong_staff" | "staff_off";

type RejectionDetails = {
  hours?: string;
  /** Names to choose from instead. */
  options?: string[];
};

export type Rejection = { status: "rejected"; reason: RejectionReason } & RejectionDetails;

const rejected = (reason: RejectionReason, details: RejectionDetails = {}): Rejection => ({ status: "rejected", reason, ...details });

const namesOf = (items: { name: string }[]) => items.map(({ name }) => name);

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
  function describe(appointment: BookedAppointment, { timeZone, services }: BookingBusiness) {
    const date = localDate(appointment.scheduledAt, timeZone);
    return {
      appointment_id: appointment.id,
      name: appointment.callerName,
      date,
      weekday: weekday(date),
      time: localTime(appointment.scheduledAt, timeZone),
      minutes: appointment.minutes,
      ...(services.length > 1 && { service: appointment.serviceName }),
      ...(appointment.staffName && { staff: appointment.staffName }),
    };
  }

  /** The people who do a service, or the one the caller asked for. */
  function chooseStaff({ staff }: BookingBusiness, serviceId: number, wanted?: string): Rejection | { status: "ok"; staff: StaffMember[] } {
    const able = staff.filter(({ serviceIds }) => serviceIds === null || serviceIds.includes(serviceId));
    if (!wanted) return { status: "ok", staff: able };
    const member = matchName(staff, wanted);
    if (!member) return rejected("unknown_staff", { options: namesOf(able) });
    return able.includes(member) ? { status: "ok", staff: [member] } : rejected("wrong_staff", { options: namesOf(able) });
  }

  function choose(business: BookingBusiness, wanted: Wanted): Rejection | { status: "ok"; service: Service; staff: StaffMember[] } {
    const { services } = business;
    // With a single service there is nothing to choose, whatever the caller calls it.
    const service = services.length === 1 ? services[0] : wanted.service ? matchName(services, wanted.service) : null;
    if (!service) return rejected(wanted.service ? "unknown_service" : "service_needed", { options: namesOf(services) });
    const chosen = chooseStaff(business, service.id, wanted.staff);
    return chosen.status === "ok" ? { ...chosen, service } : chosen;
  }

  /** Checks the time itself. `staff` comes back with only those who are working then. */
  function validateStart(business: BookingBusiness, startsAt: string, minutes: number, staff: StaffMember[]):
    Rejection | (Period & { status: "ok"; staff: StaffMember[] }) {
    const { timeZone, weeklyHours } = business;
    const start = parseBusinessDateTime(startsAt, timeZone);
    if (!start) return rejected("invalid_time");
    const now = clock();
    if (start <= now) return rejected("in_past");
    if (start.getTime() - now.getTime() > MAX_DAYS_AHEAD * 86_400_000) return rejected("too_far_ahead");

    const end = new Date(start.getTime() + minutes * MINUTE_MS);
    const covered = (hours: WeeklyHours | null) =>
      openIntervals(hours, localDate(start, timeZone), timeZone).some((period) => period.start <= start && end <= period.end);
    if (!covered(weeklyHours)) return rejected("outside_hours", weeklyHours ? { hours: describeWeeklyHours(weeklyHours) } : {});
    const working = staff.filter((member) => !member.weeklyHours || covered(member.weeklyHours));
    return working.length ? { status: "ok", start, end, staff: working } : rejected("staff_off");
  }

  async function calendarIsBusy(business: BookingBusiness, { start, end }: Period) {
    return (await calendar.busyIntervals(business.tenantId, start, end, business.timeZone)).length > 0;
  }

  return {
    async availability(business: BookingBusiness, { date, ...wanted }: Wanted & { date: string }) {
      if (!validDate(date)) return rejected("invalid_date");
      const { tenantId, timeZone } = business;
      const now = clock();
      if (date < localDate(now, timeZone)) return rejected("in_past");
      const chosen = choose(business, wanted);
      if (chosen.status !== "ok") return chosen;

      const dayStart = zonedInstant(date, "00:00", timeZone);
      const dayEnd = zonedInstant(date, "24:00", timeZone);
      const [booked, external] = await Promise.all([
        appointments.busyIntervals(tenantId, dayStart, dayEnd),
        calendar.busyIntervals(tenantId, dayStart, dayEnd, timeZone),
      ]);
      const open = openIntervals(business.weeklyHours, date, timeZone);
      const perPerson = chosen.staff.map((member) => ({
        name: member.name,
        windows: openStartWindows({
          open: member.weeklyHours ? intersect(open, openIntervals(member.weeklyHours, date, timeZone)) : open,
          busy: [...booked.filter(({ staffId }) => staffId === member.id), ...external],
          durationMs: chosen.service.minutes * MINUTE_MS,
          notBefore: now,
        }),
      }));
      const windows = mergeWindows(perPerson.flatMap((person) => person.windows));

      const time = (instant: Date) => localTime(instant, timeZone);
      const spoken = (list: StartWindow[]) => list.map(({ from, to }) => ({ from: time(from), to: time(to) }));
      return {
        status: "ok" as const,
        date,
        weekday: weekday(date),
        minutes: chosen.service.minutes,
        hours_enforced: Boolean(business.weeklyHours),
        start_windows: spoken(windows),
        suggested_times: suggestStarts(windows).map(time),
        ...(perPerson.length > 1 && {
          by_staff: perPerson.filter((person) => person.windows.length).map((person) => ({ staff: person.name, start_windows: spoken(person.windows) })),
        }),
      };
    },

    async book(business: BookingBusiness, { callerName, callerPhone, callSid, startsAt, ...wanted }: Caller & Wanted & { callerName: string; startsAt: string }) {
      const chosen = choose(business, wanted);
      if (chosen.status !== "ok") return chosen;
      const { service } = chosen;
      const slot = validateStart(business, startsAt, service.minutes, chosen.staff);
      if (slot.status !== "ok") return slot;
      if (await calendarIsBusy(business, slot)) return rejected("slot_taken");

      const { tenantId } = business;
      const booking = { tenantId, callerName, callerPhone, callSid, scheduledAt: slot.start, minutes: service.minutes, serviceId: service.id };
      let appointment: BookedAppointment | null = null;
      // No "who is free?" query first: two callers could both see the same free person. The database decides.
      for (const { id: staffId } of slot.staff) {
        try {
          appointment = await appointments.create({ ...booking, staffId });
          break;
        } catch (err) {
          if (err instanceof RepeatedBookingError) break;
          if (!(err instanceof SlotTakenError)) throw err;
        }
      }
      // A retry after a lost reply collides with this caller's own booking. That is a success.
      appointment ??= await appointments.findBookedInCall(booking);
      if (!appointment) return rejected("slot_taken");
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

    /** Stays with the same person unless another is asked for: moving someone to a stranger should not be a surprise. */
    async reschedule(business: BookingBusiness, { appointmentId, startsAt, staff, ...caller }:
      Caller & { appointmentId: number; startsAt: string; staff?: string }) {
      const request = { tenantId: business.tenantId, appointmentId, ...caller, now: clock() };
      const current = await appointments.findForCaller(request);
      if (!current) return rejected("not_found");
      const chosen = chooseStaff(business, current.serviceId, staff);
      if (chosen.status !== "ok") return chosen;
      const candidates = staff ? chosen.staff : business.staff.filter(({ id }) => id === current.staffId);
      if (!candidates.length) return rejected("unknown_staff", { options: namesOf(chosen.staff) });

      const slot = validateStart(business, startsAt, current.minutes, candidates);
      if (slot.status !== "ok") return slot;
      if (await calendarIsBusy(business, slot)) return rejected("slot_taken");
      try {
        // One UPDATE: if the new time is taken, the original booking is untouched.
        const appointment = await appointments.rescheduleForCaller({ ...request, scheduledAt: slot.start, staffId: slot.staff[0]!.id });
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
