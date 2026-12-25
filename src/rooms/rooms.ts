// src/rooms/rooms.ts
// What makes a hotel room different from other products: it is sold by the night, between two dates, and may
// sit in a cart before it has any.

import type { CartLine, LineAnswer } from "@smartcog/shared/shopServiceContracts";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_NIGHTS = 60;

interface Room {
  id: string;
  name: string;
  price_minor: number;
}

// A room is one line whatever its dates, and may wait for them.
export function resolveRoom(room: Room, { checkIn, checkOut }: Record<string, string>): LineAnswer {
  const line = { lineId: room.id, productId: room.id };
  if (checkIn === undefined && checkOut === undefined) return { ok: true, line: { ...line, options: {} } };

  if (countNights({ checkIn: checkIn ?? "", checkOut: checkOut ?? "" }) === null) {
    return { ok: false, code: "dates", message: `${room.name} needs a check-in that hasn't passed and a check-out after it, at most ${MAX_NIGHTS} nights later.` };
  }
  return { ok: true, line: { ...line, options: { checkIn: checkIn!, checkOut: checkOut! } } };
}

// What a stay costs. Without dates it costs nothing yet, and can't be ordered.
export function priceStay(room: Room, line: CartLine) {
  const nights = countNights(line.options);
  const unitMinor = room.price_minor * (nights ?? 0);
  return {
    nights, nightMinor: room.price_minor, unitMinor, totalMinor: unitMinor * line.quantity,
    optionLabels: nights === null ? {} : { Dates: `${line.options.checkIn} to ${line.options.checkOut}` } as Record<string, string>,
  };
}

// The nights between two dates, or null when they can't be booked.
export function countNights({ checkIn, checkOut }: Record<string, string>, now = Date.now()): number | null {
  const from = readDate(checkIn);
  const to = readDate(checkOut);
  if (from === null || to === null) return null;

  // Somewhere it is still yesterday
  if (from < now - 2 * DAY_MS) return null;
  const nights = Math.round((to - from) / DAY_MS);
  return nights >= 1 && nights <= MAX_NIGHTS ? nights : null;
}

// Reads YYYY-MM-DD; null for anything else, the 31st of June included.
function readDate(text: string | undefined): number | null {
  if (text === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text) ? time : null;
}
