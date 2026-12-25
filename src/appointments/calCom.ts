// src/appointments/calCom.ts
// Talks to Cal.com's API v2. What a visitor typed goes to Cal.com and nowhere else: a log line here holds
// the kind of call and its status only.

import type { BookingFailure, BookingFailureCode } from "@smartcog/shared/bookingServiceContracts";
import { z } from "zod";

const API_BASE = "https://api.cal.com/v2";

// Each part of the API has its own version.
const SLOTS_VERSION = "2024-09-04";
const BOOKINGS_VERSION = "2024-08-13";

const TIMEOUT_MS = 10_000;
const MAX_TRIES = 3;

// What the calls need from outside, so a test can stand in for it.
export interface CalComTools {
  apiKey: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  wait: (milliseconds: number) => Promise<void>;
}

export type CalComAnswer = { ok: true; data: unknown } | BookingFailure;

const slotsSchema = z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.array(z.object({ start: z.string() })));
const bookingSchema = z.object({
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  title: z.string().nullish(),
  start: z.string(),
  meetingUrl: z.string().nullish(),
  location: z.string().nullish(),
  createdAt: z.string().nullish(),
});
export type CalComBooking = z.infer<typeof bookingSchema>;

export async function getSlots(tools: CalComTools, eventTypeId: number, from: string, to: string): Promise<{ ok: true; data: z.infer<typeof slotsSchema> } | BookingFailure> {
  const query = new URLSearchParams({ eventTypeId: String(eventTypeId), start: from, end: to, timeZone: "UTC" });
  return readAnswer(await call(tools, "slots", `/slots?${query}`, SLOTS_VERSION), slotsSchema);
}

export async function sendBooking(tools: CalComTools, kind: "create" | "reschedule", path: string, body: unknown): Promise<{ ok: true; data: CalComBooking } | BookingFailure> {
  return readAnswer(await call(tools, kind, path, BOOKINGS_VERSION, body), bookingSchema);
}

export async function sendCancellation(tools: CalComTools, uid: string, reason: string): Promise<CalComAnswer> {
  return call(tools, "cancel", `/bookings/${encodeURIComponent(uid)}/cancel`, BOOKINGS_VERSION, { cancellationReason: reason });
}

// Holds an answer to the shape we know. Another shape counts as no answer.
function readAnswer<T>(answer: CalComAnswer, schema: z.ZodType<T>): { ok: true; data: T } | BookingFailure {
  if (!answer.ok) return answer;
  const data = schema.safeParse(answer.data);
  if (data.success) return { ok: true, data: data.data };
  console.error(JSON.stringify({ event: "cal_com_answer_unknown", fields: data.error.issues.map((issue) => issue.path.join(".")) }));
  return { ok: false, code: "BOOKING_FAILED" };
}

// Makes one call. Reading is tried again when it fails. A change is tried again only when Cal.com said it
// was too busy to look at it: after any other failure it may have been made, and would be made twice.
async function call(tools: CalComTools, kind: string, path: string, version: string, body?: unknown): Promise<CalComAnswer> {
  for (let attempt = 1; ; attempt++) {
    const { status, data } = await callOnce(tools, path, version, body);
    if (status >= 200 && status < 300) return { ok: true, data };

    const mayRepeat = status === 429 || (body === undefined && status >= 500);
    if (mayRepeat && attempt < MAX_TRIES) {
      await tools.wait(1_000 * 2 ** (attempt - 1));
      continue;
    }
    console.error(JSON.stringify({ event: "cal_com_failed", kind, status, attempt }));
    return { ok: false, code: readFailure(status, data) };
  }
}

async function callOnce(tools: CalComTools, path: string, version: string, body: unknown): Promise<{ status: number; data: unknown }> {
  try {
    const response = await tools.fetch(`${API_BASE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${tools.apiKey}`, "cal-api-version": version, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await response.json()) as { data?: unknown; error?: unknown };
    return { status: response.status, data: response.ok ? answer.data : (answer.error ?? answer) };
  } catch {
    // No connection, no answer in time, or an answer that isn't JSON
    return { status: 599, data: null };
  }
}

// Finds out from Cal.com's own words what went wrong.
function readFailure(status: number, error: unknown): BookingFailureCode {
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "UNREACHABLE";
  if (status === 404) return "NOT_FOUND";
  const words = JSON.stringify(error).toLowerCase();
  if (/email|attendee|phone/.test(words)) return "INVALID_ATTENDEE";
  if (/slot|available|conflict|start/.test(words)) return "SLOT_UNAVAILABLE";
  return "BOOKING_FAILED";
}
