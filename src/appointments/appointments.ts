// src/appointments/appointments.ts
// Finding free times, and making, moving and cancelling appointments in a company's own calendar.

import type { Booking, BookingFailure, BookingRequest, BookingServiceRpc } from "@smartcog/shared/bookingServiceContracts";
import { getCalendar } from "./calendarQueries";
import type { CalendarRow } from "./calendarQueries";
import { getSlots, sendBooking, sendCancellation } from "./calCom";
import type { CalComBooking, CalComTools } from "./calCom";

type Answer<Method extends keyof BookingServiceRpc> = ReturnType<BookingServiceRpc[Method]>;
const NO_CALENDAR: BookingFailure = { ok: false, code: "NO_CALENDAR" };

export async function findSlots(database: D1Database, tools: CalComTools, companyId: string, from: string, to: string): Answer<"findSlots"> {
  const calendar = await getCalendar(database, companyId);
  if (calendar === null) return NO_CALENDAR;

  const answer = await getSlots(tools, calendar.event_type_id, from, to);
  if (!answer.ok) return answer;
  return {
    ok: true,
    calendar: { title: calendar.title, durationMinutes: calendar.duration_minutes, publicUrl: calendar.public_url },
    days: Object.entries(answer.data)
      .map(([date, slots]) => ({ date, starts: slots.map((slot) => new Date(slot.start).toISOString()) }))
      .filter((day) => day.starts.length > 0)
      .sort((first, second) => first.date.localeCompare(second.date)),
  };
}

export async function createBooking(database: D1Database, tools: CalComTools, companyId: string, request: BookingRequest): Answer<"createBooking"> {
  const calendar = await getCalendar(database, companyId);
  if (calendar === null) return NO_CALENDAR;

  const { name, email, phone, businessType, notes } = request.attendee;
  // The two questions the calendar's own form asks
  const answers = { ...(businessType === null ? {} : { "business-type": businessType }), ...(notes === null ? {} : { notes }) };
  const answer = await sendBooking(tools, "create", "/bookings", {
    start: request.start,
    eventTypeId: calendar.event_type_id,
    attendee: { name, email, timeZone: request.timeZone, language: "en", ...(phone === null ? {} : { phoneNumber: phone }) },
    metadata: { source: "smartcog-chat" },
    ...(Object.keys(answers).length === 0 ? {} : { bookingFieldsResponses: answers }),
  });
  return answer.ok ? { ok: true, booking: readBooking(answer.data, calendar) } : answer;
}

export async function rescheduleBooking(database: D1Database, tools: CalComTools, companyId: string, uid: string, start: string, reason: string): Answer<"rescheduleBooking"> {
  const calendar = await getCalendar(database, companyId);
  if (calendar === null) return NO_CALENDAR;
  const answer = await sendBooking(tools, "reschedule", `/bookings/${encodeURIComponent(uid)}/reschedule`, { start, reschedulingReason: reason });
  return answer.ok ? { ok: true, booking: readBooking(answer.data, calendar) } : answer;
}

export async function cancelBooking(database: D1Database, tools: CalComTools, companyId: string, uid: string, reason: string): Answer<"cancelBooking"> {
  if ((await getCalendar(database, companyId)) === null) return NO_CALENDAR;
  const answer = await sendCancellation(tools, uid, reason);
  return answer.ok ? { ok: true } : answer;
}

function readBooking(booking: CalComBooking, calendar: CalendarRow): Booking {
  const link = [booking.meetingUrl, booking.location].find((one) => one?.startsWith("https://"));
  return {
    uid: booking.uid,
    title: booking.title ?? calendar.title,
    meetingUrl: link ?? null,
    start: new Date(booking.start).toISOString(),
    createdAt: booking.createdAt ?? new Date().toISOString(),
  };
}
