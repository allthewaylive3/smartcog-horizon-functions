// vitest.config.ts
// Runs the tests inside Cloudflare's own runtime, with a real D1 and the dashboard's real migrations, which
// come with the shared contracts.
import migrations from "@smartcog/shared/testing/migrations.json" with { type: "json" };
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-08-01",
        d1Databases: ["DB"],
        bindings: { TEST_MIGRATIONS: migrations, CAL_EU_API_KEY: "test-key" },
      },
    }),
  ],
});
