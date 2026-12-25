import assert from "node:assert/strict";
import { test } from "node:test";
import type { GoogleCredentials } from "../../src/data/businesses.ts";
import { createGoogleCalendar, type CalendarClient } from "../../src/integrations/google-calendar.ts";
import { stub } from "../support/helpers.ts";

type List = CalendarClient["events"]["list"];

function setup(list: List = async () => ({ data: {} })) {
  let clients = 0;
  const state: { credentials: GoogleCredentials | null } = { credentials: { refreshToken: "r1", calendarId: "primary" } };
  const calendar = createGoogleCalendar({ clientId: "id", clientSecret: "secret", timeoutMs: 25 }, {
    loadCredentials: async () => state.credentials,
    makeClient: () => { clients += 1; return { events: stub<CalendarClient["events"]>({ list }) }; },
  });
  const day = (tenantId = 1) =>
    calendar.busyIntervals(tenantId, new Date("2026-12-10T06:00Z"), new Date("2026-12-11T06:00Z"), "America/Chicago");
  return { state, day, clients: () => clients };
}

test("clients are reused per business and rebuilt when credentials change", async () => {
  const f = setup();
  await f.day(); await f.day();
  assert.equal(f.clients(), 1);
  await f.day(2);
  assert.equal(f.clients(), 2);
  f.state.credentials = { refreshToken: "r2", calendarId: "primary" };
  await f.day();
  assert.equal(f.clients(), 3);
});

test("no calendar means free; an unreachable calendar is an error", async () => {
  const down = setup(async () => { throw new Error("network failure"); });
  await assert.rejects(down.day(), /network failure/);
  down.state.credentials = null;
  assert.deepEqual(await down.day(), []);
  await assert.rejects(setup(() => new Promise(() => {})).day(), /timed out/);
});

test("busy periods cover every page and all-day events, skip our own, and never carry titles", async () => {
  const pages: Record<string, Awaited<ReturnType<List>>["data"]> = {
    first: { nextPageToken: "second", items: [
      { summary: "Ours", start: { dateTime: "2026-12-10T15:00Z" }, end: { dateTime: "2026-12-10T16:00Z" }, extendedProperties: { private: { aivoiceTenantId: "1" } } },
      { summary: "Free", transparency: "transparent", start: { dateTime: "2026-12-10T15:00Z" }, end: { dateTime: "2026-12-10T16:00Z" } },
      { summary: "Therapy: Jane Doe", start: { dateTime: "2026-12-10T17:00Z" }, end: { dateTime: "2026-12-10T18:00Z" } },
    ] },
    second: { items: [
      { summary: "Holiday", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } },
      { summary: "Yesterday", start: { date: "2026-12-09" }, end: { date: "2026-12-10" } },
    ] },
  };
  const busy = await setup(async ({ pageToken = "first" }) => ({ data: pages[pageToken] ?? {} })).day();
  assert.deepEqual(busy, [
    { start: new Date("2026-12-10T17:00Z"), end: new Date("2026-12-10T18:00Z") },
    { start: new Date("2026-12-10T06:00Z"), end: new Date("2026-12-11T06:00Z") },
  ]);
});
