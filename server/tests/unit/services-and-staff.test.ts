import assert from "node:assert/strict";
import { test } from "node:test";
import { intersect, mergeWindows } from "../../src/domain/availability.ts";
import {
  createBookingService, RepeatedBookingError, SlotTakenError, type BookedAppointment, type BookingBusiness, type BookingStore,
} from "../../src/domain/booking-service.ts";
import { parseWeeklyHours } from "../../src/domain/business-hours.ts";
import { matchName } from "../../src/domain/match-name.ts";
import { must } from "../support/helpers.ts";

const NOW = new Date("2030-01-02T15:00:00Z");
const [CUT, COLOR] = [{ id: 1, name: "Haircut", minutes: 30 }, { id: 2, name: "Full color", minutes: 120 }] as const;

/** Thursday 3 January: open 9 to 18. Ana does everything but starts at noon. Ben only cuts. */
const SALON: BookingBusiness = {
  tenantId: 1, timeZone: "America/Chicago", weeklyHours: parseWeeklyHours({ thursday: [["09:00", "18:00"]] }),
  services: [CUT, COLOR],
  staff: [
    { id: 1, name: "Ana Lopez", weeklyHours: parseWeeklyHours({ thursday: [["12:00", "20:00"]] }), serviceIds: null },
    { id: 2, name: "Ben", weeklyHours: null, serviceIds: [CUT.id] },
  ],
};

/** Keeps the database's two rules: one booking at a time per person, and no exact repeats within a call. */
function memoryStore() {
  const rows: (BookedAppointment & { callSid: string })[] = [];
  const end = (row: { scheduledAt: Date; minutes: number }) => row.scheduledAt.getTime() + row.minutes * 60_000;
  const store: BookingStore = {
    async create(data) {
      if (rows.some((row) => row.callSid === data.callSid && row.callerName === data.callerName && +row.scheduledAt === +data.scheduledAt)) throw new RepeatedBookingError();
      if (rows.some((row) => row.staffId === data.staffId && row.scheduledAt.getTime() < end(data) && end(row) > data.scheduledAt.getTime())) throw new SlotTakenError();
      const names = { serviceName: must(SALON.services.find(({ id }) => id === data.serviceId)).name, staffName: must(SALON.staff.find(({ id }) => id === data.staffId)).name };
      const row = { id: rows.length + 1, ...data, ...names };
      rows.push(row);
      return row;
    },
    findBookedInCall: async ({ callSid, callerName, scheduledAt }) =>
      rows.find((row) => row.callSid === callSid && row.callerName === callerName && +row.scheduledAt === +scheduledAt) ?? null,
    busyIntervals: async () => rows.map((row) => ({ start: row.scheduledAt, end: new Date(end(row)), staffId: row.staffId })),
    listUpcomingForCaller: async () => rows,
    findForCaller: async ({ appointmentId }) => rows.find(({ id }) => id === appointmentId) ?? null,
    cancelForCaller: async () => null,
    async rescheduleForCaller({ appointmentId, scheduledAt, staffId }) {
      return Object.assign(must(rows.find(({ id }) => id === appointmentId)), { scheduledAt, staffId, staffName: must(SALON.staff.find(({ id }) => id === staffId)).name });
    },
  };
  const booking = createBookingService({ appointments: store, calendar: { busyIntervals: async () => [] }, clock: () => NOW });
  const book = (callerName: string, time: string, wanted: { service?: string; staff?: string } = {}, callSid = `CA-${callerName}`) =>
    booking.book(SALON, { callerName, callSid, startsAt: `2030-01-03T${time}`, service: "haircut", ...wanted });
  return { booking, book, rows };
}

test("names are matched by whole words, and never guessed", () => {
  const options = [{ name: "Deep tissue massage" }, { name: "Swedish massage" }, { name: "Ana" }, { name: "Swedish massage, 90 min" }];
  assert.equal(matchName(options, "deep tissue")?.name, "Deep tissue massage");
  assert.equal(matchName(options, "a DEEP-TISSUE massage please")?.name, "Deep tissue massage");
  assert.equal(matchName(options, "swedish massage")?.name, "Swedish massage", "an exact name beats a longer one");
  assert.equal(matchName(options, "massage"), null, "fits several");
  assert.equal(matchName(options, "Susana"), null, "is not Ana");
  assert.equal(matchName(options, "?"), null);
});

test("overlaps are found and joined", () => {
  const at = (hour: number) => new Date(Date.UTC(2030, 0, 3, hour));
  const span = (start: number, end: number) => ({ start: at(start), end: at(end) });
  assert.deepEqual(intersect([span(9, 12), span(13, 18)], [span(11, 14)]), [span(11, 12), span(13, 14)]);
  assert.deepEqual(intersect([span(9, 12)], [span(12, 14)]), []);
  assert.deepEqual(mergeWindows([{ from: at(13), to: at(15) }, { from: at(9), to: at(11) }, { from: at(10), to: at(12) }]),
    [{ from: at(9), to: at(12) }, { from: at(13), to: at(15) }]);
});

test("free times depend on how long the service takes and who does it", async () => {
  const { booking } = memoryStore();
  const cut = await booking.availability(SALON, { date: "2030-01-03", service: "haircut" });
  assert.equal(cut.status, "ok");
  if (cut.status !== "ok") return;
  assert.deepEqual(cut.start_windows, [{ from: "09:00", to: "17:30" }]);
  assert.deepEqual(cut.by_staff, [
    { staff: "Ana Lopez", start_windows: [{ from: "12:00", to: "17:30" }] }, // Hers, cut short by closing time.
    { staff: "Ben", start_windows: [{ from: "09:00", to: "17:30" }] },
  ]);
  const color = await booking.availability(SALON, { date: "2030-01-03", service: "color" });
  assert.deepEqual(color.status === "ok" && color.start_windows, [{ from: "12:00", to: "16:00" }], "only Ana, and two hours");
});

test("an unclear service or person is asked about, not guessed", async () => {
  const { book, rows } = memoryStore();
  const refusal = async (result: ReturnType<typeof book>) => { const { status, ...rest } = await result; return status === "rejected" && "reason" in rest ? [rest.reason, rest.options] : status; };
  assert.deepEqual(await refusal(book("A", "13:00", { service: undefined })), ["service_needed", ["Haircut", "Full color"]]);
  assert.deepEqual(await refusal(book("A", "13:00", { service: "perm" })), ["unknown_service", ["Haircut", "Full color"]]);
  assert.deepEqual(await refusal(book("A", "13:00", { staff: "Carl" })), ["unknown_staff", ["Ana Lopez", "Ben"]]);
  assert.deepEqual(await refusal(book("A", "13:00", { service: "color", staff: "Ben" })), ["wrong_staff", ["Ana Lopez"]]);
  assert.deepEqual(await refusal(book("A", "10:00", { staff: "Ana" })), ["staff_off", undefined]);
  assert.deepEqual((await refusal(book("A", "08:00")))[0], "outside_hours");
  assert.equal(rows.length, 0);
});

test("two people can be booked at once, a third cannot", async () => {
  const { book, rows } = memoryStore();
  assert.equal((await book("Caller 1", "13:00")).status, "booked");
  assert.equal((await book("Caller 2", "13:15")).status, "booked");
  const third = await book("Caller 3", "13:15");
  assert.deepEqual([third.status, "reason" in third && third.reason], ["rejected", "slot_taken"]);
  assert.deepEqual(rows.map(({ staffName }) => staffName), ["Ana Lopez", "Ben"]);
});

test("a repeated request does not book a second person", async () => {
  const { book, rows } = memoryStore();
  const first = await book("Dana", "13:00");
  assert.deepEqual(await book("Dana", "13:00"), first);
  assert.equal(rows.length, 1);
  assert.equal((await book("Dana's sister", "13:00", {}, "CA-Dana")).status, "booked", "but two friends can come together");
});

test("moving keeps the length and the person, unless the caller names another", async () => {
  const { booking, book } = memoryStore();
  await book("Dana", "13:00", { staff: "Ana" });
  const move = (time: string, staff?: string) => booking.reschedule(SALON, { appointmentId: 1, startsAt: `2030-01-03T${time}`, staff, callSid: "CA-Dana" });
  const early = await move("10:00");
  assert.equal("reason" in early && early.reason, "staff_off", "Ben is free then, but was not asked for");
  const moved = await move("15:00");
  assert.deepEqual("staff" in moved && [moved.status, moved.staff, moved.minutes], ["rescheduled", "Ana Lopez", 30]);
  const swapped = await move("10:00", "Ben");
  assert.equal("staff" in swapped && swapped.staff, "Ben");
});
