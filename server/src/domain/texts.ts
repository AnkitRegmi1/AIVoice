import { formatPhone } from "./phone.ts";

export type TextKind = "booked" | "moved" | "cancelled" | "staff_request";

/** Twilio will never accept this text, so trying again is pointless. */
export class TextRefusedError extends Error {}

/** What a text can mention. An appointment's facts are read when it is sent, so it never reports an old time. */
export interface TextDetails {
  kind: TextKind;
  businessName: string;
  businessPhone: string;
  timeZone: string;
  scheduledAt: Date | null;
  /** Null when the business has only one, which goes without saying. */
  serviceName: string | null;
  staffName: string | null;
  callerName: string | null;
  callbackPhone: string | null;
  request: string | null;
}

const MAX_REQUEST = 300;

/** "Thu, Jan 3 at 2:00 PM" */
function when(date: Date, timeZone: string): string {
  const day = date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone });
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  // The narrow space before "PM" is outside the basic SMS alphabet and would double the price of the text.
  return `${day} at ${time.replace(/\s/g, " ")}`;
}

const shorten = (text: string) => (text.length > MAX_REQUEST ? `${text.slice(0, MAX_REQUEST - 3)}...` : text);

export function writeText(details: TextDetails): string {
  const { kind, businessName, timeZone, scheduledAt, serviceName, staffName } = details;
  if (kind === "staff_request") {
    const name = details.callerName && details.callerName !== "Unknown" ? details.callerName : "A caller";
    const phone = details.callbackPhone ? `, ${formatPhone(details.callbackPhone)},` : "";
    return `${businessName}: ${name}${phone} asked for a person. "${shorten(details.request ?? "")}" Mark it as dealt with in the dashboard.`;
  }
  if (!scheduledAt) throw new Error(`A ${kind} text needs an appointment`);
  const at = when(scheduledAt, timeZone);
  const what = [serviceName, staffName && `with ${staffName}`].filter(Boolean).join(" ");
  const appointment = what ? `${at} (${what})` : at;
  const phone = formatPhone(details.businessPhone);
  const news = {
    booked: `you're booked for ${appointment}. To change or cancel, call ${phone}.`,
    moved: `your appointment is now ${appointment}. To change or cancel, call ${phone}.`,
    cancelled: `your appointment on ${appointment} is cancelled. To book again, call ${phone}.`,
  }[kind];
  return `${businessName}: ${news} Reply STOP to stop these texts.`;
}
