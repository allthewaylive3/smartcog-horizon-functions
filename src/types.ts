// src/types.ts
// What wrangler.toml and the secrets give this Worker.

export interface Env {
  DB: D1Database;
  CAL_EU_API_KEY: string;
}
