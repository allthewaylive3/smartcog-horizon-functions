// src/appointments/appointmentService.ts
// ENTRY: the calendars, for the agents Worker. It checks what it is given; the logic is beside it.

import { WorkerEntrypoint } from "cloudflare:workers";
import type { BookingRequest, BookingServiceRpc } from "@smartcog/shared/bookingServiceContracts";
import { z } from "zod";
import { cancelBooking, createBooking, findSlots, rescheduleBooking } from "./appointments";
import type { CalComTools } from "./calCom";
import { companyIdSchema } from "../kit/checks";
import type { Env } from "../types";

const uidSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const startSchema = z.iso.datetime();
const reasonSchema = z.string().max(500);
const optionalText = z.string().min(1).max(2_000).nullable();
const requestSchema = z.object({
  start: startSchema,
  timeZone: z.string().min(1).max(100),
  attendee: z.object({
    name: z.string().min(1).max(200), email: z.email().max(200), phone: optionalText, businessType: optionalText, notes: optionalText,
  }),
});

// ============================================================================================
// AppointmentService: free times, and making, moving and cancelling an appointment.
// Why a class: a service binding calls its methods. Cloudflare makes one per call.
// ============================================================================================
export class AppointmentService extends WorkerEntrypoint<Env> implements BookingServiceRpc {
  // Nobody browses here
  override async fetch(): Promise<Response> {
    return new Response("not found", { status: 404 });
  }

  async findSlots(companyId: string, from: string, to: string): ReturnType<BookingServiceRpc["findSlots"]> {
    return findSlots(this.env.DB, this.#buildTools(), companyIdSchema.parse(companyId), z.iso.date().parse(from), z.iso.date().parse(to));
  }

  async createBooking(companyId: string, request: BookingRequest): ReturnType<BookingServiceRpc["createBooking"]> {
    return createBooking(this.env.DB, this.#buildTools(), companyIdSchema.parse(companyId), requestSchema.parse(request));
  }

  async rescheduleBooking(companyId: string, uid: string, start: string, reason: string): ReturnType<BookingServiceRpc["rescheduleBooking"]> {
    return rescheduleBooking(this.env.DB, this.#buildTools(), companyIdSchema.parse(companyId), uidSchema.parse(uid), startSchema.parse(start), reasonSchema.parse(reason));
  }

  async cancelBooking(companyId: string, uid: string, reason: string): ReturnType<BookingServiceRpc["cancelBooking"]> {
    return cancelBooking(this.env.DB, this.#buildTools(), companyIdSchema.parse(companyId), uidSchema.parse(uid), reasonSchema.parse(reason));
  }

  #buildTools(): CalComTools {
    return {
      apiKey: this.env.CAL_EU_API_KEY,
      fetch: (url, init) => fetch(url, init),
      wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    };
  }
}
