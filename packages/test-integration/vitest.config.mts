import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { globalSetup: fileURLToPath(new URL("./tests/query-fixture-root.ts", import.meta.url)) }
});
