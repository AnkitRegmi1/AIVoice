import { parseWeeklyHours, type WeeklyHours } from "./business-hours.ts";

/** `key` is the database ID, or anything else for one that has not been saved yet. */
export interface ServiceOption {
  key: string;
  name: string;
  minutes: number;
}

export interface StaffOption {
  key: string;
  name: string;
  /** Null: whenever the business is open. */
  weekly_hours: WeeklyHours | null;
  /** Keys of the services this person does. Null: all of them. */
  services: string[] | null;
}

export interface BookingOptions {
  services: ServiceOption[];
  staff: StaffOption[];
}

const MAX_ITEMS = 50;
const MAX_NAME = 80;
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 480;

type Fields = Record<string, unknown>;

/** Checks what services and staff have in common. Returns them, or a message saying what is wrong. */
function parseNamed(value: unknown, what: "service" | "staff member"): (Fields & { key: string; name: string })[] | string {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return "Services or staff are malformed.";
  if (!value.length) return `Add at least one ${what}, or Sarah cannot book anything.`;
  const names = new Set<string>();
  const keys = new Set<string>();
  const items: (Fields & { key: string; name: string })[] = [];
  for (const item of value as (Fields | null)[]) {
    if (typeof item?.key !== "string" || typeof item.name !== "string" || keys.has(item.key)) return "Services or staff are malformed.";
    const name = item.name.trim();
    if (!name) return `Give every ${what} a name.`;
    if (name.length > MAX_NAME) return `Keep names under ${MAX_NAME} characters.`;
    if (names.has(name.toLowerCase())) return `There are two called ${name}. Callers could not tell them apart.`;
    names.add(name.toLowerCase());
    keys.add(item.key);
    items.push({ ...item, key: item.key, name });
  }
  return items;
}

export function parseBookingOptions(value: unknown): BookingOptions | string {
  const input = (typeof value === "object" && value !== null ? value : {}) as Fields;
  const namedServices = parseNamed(input.services, "service");
  if (typeof namedServices === "string") return namedServices;
  const services: ServiceOption[] = [];
  for (const { key, name, minutes } of namedServices) {
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) {
      return `${name} must take between ${MIN_MINUTES} and ${MAX_MINUTES} minutes.`;
    }
    services.push({ key, name, minutes });
  }

  const namedStaff = parseNamed(input.staff, "staff member");
  if (typeof namedStaff === "string") return namedStaff;
  const staff: StaffOption[] = [];
  for (const { key, name, weekly_hours: hours, services: does } of namedStaff) {
    const weeklyHours = hours === null ? null : parseWeeklyHours(hours);
    if (typeof weeklyHours === "string") return `${name}: ${weeklyHours}`;
    if (does !== null) {
      if (!Array.isArray(does) || does.some((service) => !services.some((known) => known.key === service))) return "Services or staff are malformed.";
      if (!does.length) return `Choose at least one service for ${name}.`;
    }
    staff.push({ key, name, weekly_hours: weeklyHours, services: does as string[] | null });
  }

  const orphan = services.find(({ key }) => !staff.some((member) => member.services === null || member.services.includes(key)));
  return orphan ? `Nobody does ${orphan.name}. Give it to someone, or remove it.` : { services, staff };
}
