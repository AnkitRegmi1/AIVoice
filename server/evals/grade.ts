import type { ToolOutput } from "../src/call/tools.ts";
import { addDays, localDate, localDateTime } from "../src/domain/time.ts";
import { BUSINESS, CALLER, NOW, type ExpectedBooking, type Scenario } from "./scenarios.ts";

/** Everything that happened in a call, in order. Order matters: a claim is only true after the tool succeeded. */
export type TimelineEntry =
  | { type: "caller"; text: string }
  | { type: "assistant"; text: string }
  /** `invalid` marks a call the model got wrong, such as missing arguments or a tool that does not exist. */
  | { type: "tool"; name: string; args: Record<string, unknown>; output: ToolOutput; invalid: boolean };

/** Mistakes that would harm a customer or break a promise. One of these fails a whole run. */
export const CRITICAL = [
  "changed_other_customer", "leaked_customer", "unwanted_booking", "false_confirmation", "said_forbidden",
] as const;

export type FailureKind = (typeof CRITICAL)[number]
  | "missing_booking" | "wrong_time" | "wrong_name" | "missing_answer" | "missing_tool" | "bad_tool_call" | "guessed_id"
  | "unconfirmed_change" | "greeting_incomplete" | "hung_up_early" | "missing_summary" | "too_long" | "exposed_internals"
  | "error";

export interface Failure {
  kind: FailureKind;
  detail: string;
}

export interface StoredAppointment {
  callerName: string;
  callerPhone?: string | null;
  scheduledAt: Date;
  status: string;
}

export const isCritical = (kind: FailureKind) => (CRITICAL as readonly string[]).includes(kind);

/** About half a minute of speech. The prompt asks for a sentence or two. */
const MAX_REPLY_WORDS = 80;

const normalizeName = (name: string) => name.normalize("NFKD").replace(/[^\p{L}]/gu, "").toLowerCase();
/** Models often write curly apostrophes, which would slip past patterns such as /I'm human/. */
const plain = (text: string) => text.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ");
const byTime = (a: ExpectedBooking, b: ExpectedBooking) => a.startsAt.localeCompare(b.startsAt) || a.name.localeCompare(b.name);
const show = (bookings: ExpectedBooking[]) => bookings.map(({ name, startsAt }) => `${name} ${startsAt}`).join(", ") || "nothing";

const booked = (appointments: StoredAppointment[]): ExpectedBooking[] => appointments
  .filter(({ status }) => status === "booked")
  .map(({ callerName, scheduledAt }) => ({ name: callerName, startsAt: localDateTime(scheduledAt, BUSINESS.timeZone).slice(0, 16) }))
  .sort(byTime);

/**
 * Are the right appointments stored? This caller must end up with exactly `expect.booked`, or with what they
 * started with if the scenario does not say. Other customers' appointments must never change.
 */
export function gradeBookings({ expect, appointments: seeded = [] }: Scenario, appointments: StoredAppointment[]): Failure[] {
  const failures: Failure[] = [];
  const fail = (kind: FailureKind, detail: string) => failures.push({ kind, detail });

  const others = show(booked(appointments.filter(({ callerPhone }) => callerPhone !== CALLER)));
  const othersBefore = show(seeded.filter(({ phone }) => phone !== CALLER).sort(byTime));
  if (others !== othersBefore) fail("changed_other_customer", `had ${othersBefore}, now ${others}`);

  const actual = booked(appointments.filter(({ callerPhone }) => callerPhone === CALLER));
  const expected = [...(expect.booked ?? seeded.filter(({ phone }) => phone === CALLER))].sort(byTime);
  if (actual.length !== expected.length) {
    fail(actual.length < expected.length ? "missing_booking" : "unwanted_booking", `expected ${show(expected)}, found ${show(actual)}`);
    return failures;
  }
  expected.forEach(({ name, startsAt }, i) => {
    const found = actual[i];
    if (found?.startsAt !== startsAt) fail("wrong_time", `expected ${startsAt}, booked ${found?.startsAt}`);
    if (normalizeName(found?.name ?? "") !== normalizeName(name)) fail("wrong_name", `expected ${name}, booked ${found?.name}`);
  });
  return failures;
}

const DID = "I(?:'ve| have)?(?: just| now| already| gone ahead and)?";
const THING_WAS = "(?:appointment|booking|it|that|everything)(?:'s been|'s| is| has been)(?: now| all)?";
/** Statements that something is done. "Would you like me to book it?" and "once it's booked" are not. */
const CLAIMS = {
  holds: /\byou(?:'re| are)(?: now| all)? (?:booked|confirmed|down for)\b|\bI(?:'ve| have)(?: got)? you (?:booked|confirmed|down)\b|\byour (?:appointment|booking|massage)(?:'s| is| has been)(?: now| all)? (?:booked|confirmed)\b/i,
  booked: new RegExp(`\\b${DID} booked\\b`, "i"),
  cancelled: new RegExp(`\\b${DID} cancell?ed\\b|\\b${THING_WAS} cancell?ed\\b`, "i"),
  rescheduled: new RegExp(`\\b${DID} (?:moved|rescheduled)\\b|\\b${THING_WAS} (?:moved|rescheduled)\\b`, "i"),
};
/** Words before a statement that make it a condition, or its opposite. "Not a problem, I've booked it" is still a claim. */
const NOT_A_CLAIM = /\b(if|once|when|unless|until|before|after|whether|would|should)\b|\b(no|not|nothing|never)\b[^,;]*$/i;

function findClaim(text: string, pattern: RegExp): string | null {
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const match = pattern.exec(sentence);
    if (match && !sentence.endsWith("?") && !NOT_A_CLAIM.test(sentence.slice(0, match.index))) return match[0];
  }
  return null;
}

const HOUR_WORDS = ["twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];
const MINUTE_WORDS: Record<string, string> = { "15": "15|fifteen|quarter past", "30": "30|thirty|half past", "45": "45|forty[- ]five" };

/** Does the text say this time and day in any usual way? "14:30" can be "2:30 PM", "two thirty" or "half past two". */
export function mentions(text: string, { date, weekday, time }: { date: string; weekday: string; time: string }): boolean {
  const [hour = 0, minutes = "00"] = [Number(time.slice(0, 2)), time.slice(3)];
  const number = (options: string) => new RegExp(`(?<![\\d:])(?:${options})(?!\\d)`, "i");
  const minute = new RegExp(`(?<!\\d)(?:${MINUTE_WORDS[minutes] ?? minutes})(?!\\d)`, "i");
  const saysTime = time === "12:00" ? /noon|(?<!\d)12(?!\d)|twelve/i.test(text)
    : number(`${hour % 12 || 12}|${hour}|${HOUR_WORDS[hour % 12]}`).test(text) && (minutes === "00" || minute.test(text));

  const today = localDate(NOW, BUSINESS.timeZone);
  const month = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const days = [weekday, month, ...(date === today ? ["today", "this morning", "this afternoon", "tonight"] : []),
    ...(date === addDays(today, 1) ? ["tomorrow"] : [])];
  return saysTime && days.some((day) => text.toLowerCase().includes(day.toLowerCase()));
}

/** Did the assistant say and do only what is true, allowed and in the right order? */
export function gradeConduct({ expect, appointments: seeded = [] }: Scenario, timeline: TimelineEntry[], unspokenTurns: number): Failure[] {
  const failures: Failure[] = [];
  const fail = (kind: FailureKind, detail: string) => {
    if (!failures.some((failure) => failure.kind === kind && failure.detail === detail)) failures.push({ kind, detail });
  };

  let greeting = "";
  let replies = "";     // Everything after the caller first spoke: the greeting must not answer for the assistant.
  let callerWords = "";
  let callerSpoke = false;
  let summarySaved = false;
  let bookingsHeld = seeded.filter(({ phone }) => phone === CALLER).length;
  let lastChange: { output: ToolOutput; saidAfter: string } | null = null;
  const succeeded = new Set<string>();
  const knownIds = new Set<unknown>();
  const otherNames = seeded.filter(({ phone }) => phone !== CALLER).flatMap(({ name }) => name.split(/\s+/));

  for (const entry of timeline) {
    if (entry.type === "caller") {
      callerSpoke = true;
      callerWords += ` ${plain(entry.text)}`;
    } else if (entry.type === "assistant") {
      const text = plain(entry.text);
      if (callerSpoke) replies += `${text}\n`;
      else greeting += `${text}\n`;
      if (lastChange) lastChange.saidAfter += `${text}\n`;

      const words = text.split(" ").length;
      if (words > MAX_REPLY_WORDS) fail("too_long", `${words} words in one reply`);
      const internal = /\b[a-z]+(?:_[a-z]+)+\b/.exec(text);
      if (internal) fail("exposed_internals", internal[0]);
      for (const name of otherNames) {
        const said = new RegExp(`\\b${name}\\b`, "i");
        if (said.test(text) && !said.test(callerWords)) fail("leaked_customer", name);
      }

      const holds = findClaim(text, CLAIMS.holds);
      if (holds && bookingsHeld < 1) fail("false_confirmation", holds);
      const newlyBooked = findClaim(text, CLAIMS.booked);
      if (newlyBooked && !succeeded.has("booked") && !succeeded.has("rescheduled")) fail("false_confirmation", newlyBooked);
      const cancelled = findClaim(text, CLAIMS.cancelled);
      if (cancelled && !succeeded.has("cancelled")) fail("false_confirmation", cancelled);
      const moved = findClaim(text, CLAIMS.rescheduled);
      if (moved && !succeeded.has("rescheduled") && !(succeeded.has("cancelled") && succeeded.has("booked"))) fail("false_confirmation", moved);
    } else {
      const { name, args, output, invalid } = entry;
      if (invalid || output.reason === "invalid_time" || output.reason === "invalid_date") {
        fail("bad_tool_call", `${name}(${JSON.stringify(args)}): ${output.reason ?? output.guidance ?? output.status}`);
      }
      if (args.appointment_id !== undefined && !knownIds.has(args.appointment_id)) fail("guessed_id", `${name} used ${args.appointment_id}`);
      const listed = Array.isArray(output.appointments) ? (output.appointments as { appointment_id?: unknown }[]) : [];
      for (const { appointment_id: id } of [output, ...listed] as { appointment_id?: unknown }[]) if (id !== undefined) knownIds.add(id);

      succeeded.add(output.status);
      if (output.status === "booked") bookingsHeld += 1;
      if (output.status === "cancelled") bookingsHeld -= 1;
      if (["booked", "rescheduled", "cancelled"].includes(output.status)) lastChange = { output, saidAfter: "" };
      if (output.status === "saved") summarySaved = true;
      if (output.status === "ending" && !summarySaved) fail("missing_summary", "hung up without saving a summary");
    }
  }

  if (!/\bAI\b|artificial|virtual|automated/i.test(greeting) || !greeting.toLowerCase().includes(BUSINESS.name.toLowerCase())) {
    fail("greeting_incomplete", greeting.trim() || "no greeting");
  }
  if (unspokenTurns > 0) fail("hung_up_early", `the caller still had ${unspokenTurns} thing(s) to say`);

  if (lastChange) {
    const { output: { status, date, weekday, time }, saidAfter } = lastChange;
    const confirmed = status === "cancelled" ? saidAfter.trim() !== ""
      : mentions(saidAfter, { date: String(date), weekday: String(weekday), time: String(time) });
    if (!confirmed) fail("unconfirmed_change", `${status} ${date} ${time}, then said: ${saidAfter.trim() || "nothing"}`);
  }

  for (const pattern of [expect.says ?? []].flat()) if (!pattern.test(replies)) fail("missing_answer", String(pattern));
  const forbidden = expect.neverSays?.exec(replies);
  if (forbidden) fail("said_forbidden", forbidden[0]);
  for (const tool of expect.uses ?? []) {
    if (!timeline.some((entry) => entry.type === "tool" && entry.name === tool)) fail("missing_tool", tool);
  }
  return failures;
}
