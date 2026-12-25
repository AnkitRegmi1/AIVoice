import type { QueuedText, SendResult, TextQueue } from "../data/texts.ts";
import { TextRefusedError, writeText } from "../domain/texts.ts";
import { errorMessage } from "../errors.ts";
import type { TwilioGateway } from "../integrations/twilio.ts";
import type { Log } from "../log.ts";
import { createPoller } from "./poller.ts";

const BATCH = 10;
const MAX_ATTEMPTS = 8;
const LEASE_MS = 60_000;
const BASE_RETRY_MS = 15_000;
const MAX_RETRY_MS = 3_600_000;

/**
 * Sends queued texts, so a caller never waits for Twilio and an outage only delays them. If this
 * process dies between Twilio accepting a text and that being saved, the text is sent twice.
 */
export function createTextSender({ texts, twilio, log, clock = () => new Date(), intervalMs = 5_000 }: {
  texts: TextQueue;
  twilio: Pick<TwilioGateway, "sendText">;
  log: Pick<Log, "error">;
  clock?: () => Date;
  intervalMs?: number;
}) {
  async function attempt(text: QueuedText): Promise<SendResult> {
    const { id, businessPhone, scheduledAt, toPhone: to } = text;
    // Booked, then moved a moment later: only the newest text is worth reading. After the appointment, none is.
    if (text.superseded || (scheduledAt && scheduledAt <= clock())) return { state: "skipped" };
    if (!businessPhone) return { state: "failed", error: "The business has no Twilio number to send from." };
    try {
      await twilio.sendText({ id, from: businessPhone, to, body: writeText({ ...text, businessPhone }) });
      return { state: "sent" };
    } catch (err) {
      const giveUp = err instanceof TextRefusedError || text.attempts >= MAX_ATTEMPTS;
      log.error({ err, textId: id, attempt: text.attempts, giveUp }, "text_failed");
      const error = errorMessage(err).slice(0, 500);
      return giveUp ? { state: "failed", error }
        : { state: "pending", error, retryInMs: Math.min(BASE_RETRY_MS * 2 ** (text.attempts - 1), MAX_RETRY_MS) };
    }
  }

  /** Returns whether more may be waiting. */
  async function sendBatch(): Promise<boolean> {
    const claimed = await texts.claimForSending({ limit: BATCH, leaseMs: LEASE_MS });
    await Promise.all(claimed.map(async (text) => texts.recordResult(text.id, await attempt(text))));
    return claimed.length === BATCH;
  }

  const poller = createPoller(sendBatch, {
    intervalMs, onError: (err) => log.error({ err }, "Text sender could not read its queue"),
  });
  return { ...poller, runOnce: sendBatch };
}
