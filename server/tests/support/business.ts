import type { BookingBusiness } from "../../src/domain/booking-service.ts";

/** What every new business starts with: one 45-minute service and one person. */
export const ONE_OF_EACH: Pick<BookingBusiness, "services" | "staff"> = {
  services: [{ id: 1, name: "Appointment", minutes: 45 }],
  staff: [{ id: 1, name: "Staff", weeklyHours: null, serviceIds: null }],
};

/** The same, as an appointment refers to it. Business 1 has the first of each. */
export const DEFAULT_BOOKING = { minutes: 45, serviceId: 1, staffId: 1 };
