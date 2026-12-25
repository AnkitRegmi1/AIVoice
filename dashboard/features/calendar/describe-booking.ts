import type { Appointment } from "@/features/calendar/appointments";

/** "Deep tissue, 60 min, with Ana" */
export function describeBooking({ service_name: service, minutes, staff_name: staff }: Pick<Appointment, "service_name" | "minutes" | "staff_name">): string {
  return [service, `${minutes} min`, staff && `with ${staff}`].filter(Boolean).join(", ");
}
