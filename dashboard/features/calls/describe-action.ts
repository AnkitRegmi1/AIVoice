/** Turns a recorded tool call into a sentence for the business owner. */

export type ActionKind = "booked" | "changed" | "calendar" | "documents" | "message" | "refused" | "failed" | "routine";

export interface Action {
  kind: ActionKind;
  text: string;
}

const REFUSALS: Record<string, string> = {
  slot_taken: "that time was taken",
  outside_hours: "it is outside opening hours",
  in_past: "that time has passed",
  too_far_ahead: "it is more than a year away",
  not_found: "this caller has no such appointment",
  invalid_time: "the time was unclear",
  invalid_date: "the date was unclear",
  service_needed: "the caller had not said which service",
  unknown_service: "it was unclear which service they meant",
  unknown_staff: "nobody by that name takes bookings",
  wrong_staff: "that person does not do this service",
  staff_off: "nobody who could do it was working then",
  number_needed: "there was no number to call back",
  invalid_number: "the number was incomplete",
};

const ATTEMPTS: Record<string, string> = {
  check_availability: "check the calendar",
  book_appointment: "book",
  find_my_appointments: "look up the caller's appointments",
  cancel_appointment: "cancel the appointment",
  reschedule_appointment: "move the appointment",
  search_knowledge: "search your documents",
  take_message: "take a message",
  save_call_summary: "save a summary",
  end_call: "hang up",
};

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (typeof value === "object" && value !== null ? (value as Fields) : {});
const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);

/** Tool results carry business-local dates and times, so they are formatted without converting. */
function when(date: unknown, time?: unknown): string | null {
  const instant = new Date(`${date}T${time ?? "00:00"}:00Z`);
  if (Number.isNaN(instant.getTime())) return null;
  const day = instant.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return time ? `${day} at ${clock(time)}` : day;
}

function clock(time: unknown): string {
  const [hour, minute] = String(time).split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour % 24 < 12 ? "AM" : "PM"}`;
}

const andThen = (text: string, detail: string | null) => (detail ? `${text} ${detail}` : text);

/** `args` and `output` are missing when transcripts are switched off, so every sentence works without them. */
export function describeAction(data: Fields): Action {
  const name = String(data.name);
  const args = fields(data.args);
  const output = fields(data.output);

  if (data.status === "error") return { kind: "failed", text: `Tried to ${ATTEMPTS[name] ?? name}, but it failed` };
  if (data.status === "rejected") {
    const [date, time] = String(args.starts_at ?? args.date ?? "").split("T");
    const wanted = when(date, time?.slice(0, 5));
    const attempt = `Could not ${ATTEMPTS[name] ?? name}${wanted ? ` for ${wanted}` : ""}`;
    return { kind: "refused", text: `${attempt}: ${REFUSALS[String(data.reason)] ?? String(data.reason)}` };
  }

  const at = when(output.date, output.time);
  const withWhom = output.staff ? ` with ${output.staff}` : "";
  switch (name) {
    case "check_availability": {
      const windows = list(output.start_windows).map(({ from, to }) => (from === to ? clock(from) : `${clock(from)} to ${clock(to)}`));
      const free = output.start_windows ? (windows.length ? `. Free to start ${windows.join(", ")}` : ". Nothing free") : "";
      return { kind: "calendar", text: `${andThen("Checked", when(output.date) ?? "the calendar")}${free}` };
    }
    case "book_appointment":
      return { kind: "booked", text: at ? `Booked ${output.name} for ${at}${withWhom}` : "Booked an appointment" };
    case "reschedule_appointment":
      return { kind: "changed", text: at ? `Moved ${output.name} to ${at}${withWhom}` : "Moved an appointment" };
    case "cancel_appointment":
      return { kind: "changed", text: at ? `Cancelled ${output.name}, ${at}` : "Cancelled an appointment" };
    case "find_my_appointments": {
      if (!output.appointments) return { kind: "calendar", text: "Looked up the caller's appointments" };
      const found = list(output.appointments).map((appointment) => when(appointment.date, appointment.time));
      return { kind: "calendar", text: found.length ? `Found the caller's booking: ${found.join("; ")}` : "Found no bookings from this number" };
    }
    case "search_knowledge": {
      const sources = [...new Set(list(output.excerpts).map(({ source }) => source))];
      const question = args.question ? ` for “${args.question}”` : "";
      if (data.status === "no_match") return { kind: "documents", text: `Searched your documents${question} and found nothing` };
      return { kind: "documents", text: `Searched your documents${question}${sources.length ? ` and used ${sources.join(", ")}` : ""}` };
    }
    case "take_message": return { kind: "message", text: args.message ? `Took a message for you: “${args.message}”` : "Took a message for you" };
    case "save_call_summary": return { kind: "routine", text: "Saved the summary" };
    case "end_call": return { kind: "routine", text: "Hung up" };
    default: return { kind: "routine", text: name.replaceAll("_", " ") };
  }
}
