// src/kit/checks.ts
// The checks more than one entrypoint makes on what it is given.

import { z } from "zod";

export const companyIdSchema = z.string().min(1).max(100);
