// src/index.ts
// ENTRY: what other Workers can reach. The shops and the calendars have an entrypoint each, because a
// thread's agent works with them step by step. Every other function is behind this one door.

import { WorkerEntrypoint } from "cloudflare:workers";
import type { FunctionAnswer, FunctionCall, FunctionDescription, FunctionsServiceRpc } from "@smartcog/shared/functionsServiceContracts";
import { z } from "zod";
import { listFunctions, runFunction } from "./functions";
import { companyIdSchema } from "./kit/checks";
import type { Env } from "./types";

export { AppointmentService } from "./appointments/appointmentService";
export { ShopService } from "./shop/shopService";

const callSchema = z.object({
  name: z.string().max(100),
  companyId: companyIdSchema,
  clientId: z.string().max(100),
  threadId: z.string().max(100),
  input: z.record(z.string(), z.unknown()),
  memory: z.record(z.string(), z.unknown()).nullable(),
});

// ============================================================================================
// FunctionsService: the functions that describe themselves.
// Why a class: a service binding calls its methods. Cloudflare makes one per call.
// ============================================================================================
export default class FunctionsService extends WorkerEntrypoint<Env> implements FunctionsServiceRpc {
  // Nobody browses here
  override async fetch(): Promise<Response> {
    return new Response("not found", { status: 404 });
  }

  async listFunctions(): Promise<FunctionDescription[]> {
    return listFunctions();
  }

  async runFunction(call: FunctionCall): Promise<FunctionAnswer> {
    return runFunction(this.env.DB, callSchema.parse(call));
  }
}
