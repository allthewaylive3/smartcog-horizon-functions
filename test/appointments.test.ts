// Bookings against a stand-in for Cal.com: what is sent, what is tried again, and that a company without
// a calendar can do nothing.
import { applyD1Migrations, env, reset } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import type { BookingRequest } from "@smartcog/shared/bookingServiceContracts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cancelBooking, createBooking, findSlots, rescheduleBooking } from "../src/appointments/appointments";
import type { CalComTools } from "../src/appointments/calCom";
import type { Env } from "../src/types";

const { DB, TEST_MIGRATIONS } = env as unknown as Env & { TEST_MIGRATIONS: D1Migration[] };
const START = "2027-01-12T10:00:00.000Z";
const request: BookingRequest = { start: START, timeZone: "Europe/Kyiv", attendee: { name: "Dana", email: "dana@example.com", phone: null, businessType: "saas", notes: null } };

let sent: { url: string; method: string; headers: Record<string, string>; body: any }[];
let waits: number[];

// Cal.com, answering these in turn.
function fake(...answers: ([status: number, body: unknown] | "down")[]): CalComTools {
  return {
    apiKey: "the-key",
    wait: async (milliseconds) => void waits.push(milliseconds),
    fetch: async (url, init) => {
      sent.push({ url, method: init.method!, headers: init.headers as Record<string, string>, body: init.body === undefined ? null : JSON.parse(init.body as string) });
      const answer = answers.shift()!;
      if (answer === "down") throw new Error("connection reset");
      return Response.json(answer[1], { status: answer[0] });
    },
  };
}

beforeEach(async () => {
  sent = [];
  waits = [];
  await applyD1Migrations(DB, TEST_MIGRATIONS);
  await DB.batch([
    DB.prepare("INSERT INTO companies (id, name) VALUES ('acme', 'Acme'), ('rival', 'Rival')"),
    DB.prepare("INSERT INTO calendars (company_id, event_type_id, title, duration_minutes, public_url) VALUES ('acme', 77, 'Strategy Call', 30, 'https://cal.com/x')"),
  ]);
});
afterEach(() => reset());

it("lists the free times by day", async () => {
  const tools = fake([200, { status: "success", data: { "2027-01-13": [{ start: "2027-01-13T09:00:00Z" }], "2027-01-12": [{ start: START }, { start: "2027-01-12T10:30:00.000Z" }], "2027-01-14": [] } }]);
  expect(await findSlots(DB, tools, "acme", "2027-01-12", "2027-01-14")).toEqual({
    ok: true, calendar: { title: "Strategy Call", durationMinutes: 30, publicUrl: "https://cal.com/x" },
    days: [{ date: "2027-01-12", starts: [START, "2027-01-12T10:30:00.000Z"] }, { date: "2027-01-13", starts: ["2027-01-13T09:00:00.000Z"] }],
  });
  expect(sent[0]).toMatchObject({ url: "https://api.cal.com/v2/slots?eventTypeId=77&start=2027-01-12&end=2027-01-14&timeZone=UTC", headers: { Authorization: "Bearer the-key", "cal-api-version": "2024-09-04" } });
});

it("books, moves and cancels, and logs nothing about the visitor", async () => {
  const lines = [vi.spyOn(console, "log"), vi.spyOn(console, "error")];
  const booked = await createBooking(DB, fake([201, { data: { uid: "u1", title: "Call", start: START, location: "https://meet.example/1" } }]), "acme", request);
  expect(booked).toMatchObject({ ok: true, booking: { uid: "u1", title: "Call", start: START, meetingUrl: "https://meet.example/1" } });
  expect(sent[0]).toMatchObject({ url: "https://api.cal.com/v2/bookings", method: "POST", body: {
    start: START, eventTypeId: 77, attendee: { name: "Dana", email: "dana@example.com", timeZone: "Europe/Kyiv", language: "en" },
    metadata: { source: "smartcog-chat" }, bookingFieldsResponses: { "business-type": "saas" },
  } });

  expect(await rescheduleBooking(DB, fake([200, { data: { uid: "u2", start: START, location: "integrations:google:meet" } }]), "acme", "u1", START, "later")).toMatchObject({ ok: true, booking: { uid: "u2", title: "Strategy Call", meetingUrl: null } });
  expect(sent[1]!.url).toBe("https://api.cal.com/v2/bookings/u1/reschedule");
  expect(await cancelBooking(DB, fake([200, { data: {} }]), "acme", "u2", "no")).toEqual({ ok: true });
  expect(await createBooking(DB, fake([400, { error: { message: "dana@example.com is not a valid email" } }]), "acme", request)).toEqual({ ok: false, code: "INVALID_ATTENDEE" });
  expect(JSON.stringify(lines.flatMap((spy) => spy.mock.calls))).not.toMatch(/dana/i);
});

it("tries reading again, and a change only when it was never looked at", async () => {
  expect(await findSlots(DB, fake("down", [503, {}], [200, { data: {} }]), "acme", "2027-01-12", "2027-01-12")).toMatchObject({ ok: true, days: [] });
  expect(waits).toEqual([1_000, 2_000]);
  sent = [];
  expect(await createBooking(DB, fake("down"), "acme", request)).toEqual({ ok: false, code: "UNREACHABLE" });
  expect(await createBooking(DB, fake([500, {}]), "acme", request)).toEqual({ ok: false, code: "UNREACHABLE" });
  expect(sent).toHaveLength(2);
  expect(await createBooking(DB, fake([429, {}], [201, { data: { uid: "u", start: START } }]), "acme", request)).toMatchObject({ ok: true });
  expect(await createBooking(DB, fake([409, { error: { message: "User either already has booking at this time or is not available" } }]), "acme", request)).toEqual({ ok: false, code: "SLOT_UNAVAILABLE" });
  expect(await createBooking(DB, fake([200, { data: { odd: true } }]), "acme", request)).toEqual({ ok: false, code: "BOOKING_FAILED" });
});

it("does nothing for a company without a calendar, or a suspended one", async () => {
  expect(await createBooking(DB, fake(), "rival", request)).toEqual({ ok: false, code: "NO_CALENDAR" });
  expect(await cancelBooking(DB, fake(), "rival", "u1", "")).toEqual({ ok: false, code: "NO_CALENDAR" });
  await DB.prepare("UPDATE companies SET status = 'suspended'").run();
  expect(await findSlots(DB, fake(), "acme", "2027-01-12", "2027-01-12")).toEqual({ ok: false, code: "NO_CALENDAR" });
  expect(sent).toEqual([]);
});
