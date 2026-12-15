import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url));

// Runs inside `firebase emulators:exec` (see the test:firebase script).
export default defineConfig({
  resolve: {
    alias: {
      "@": path("./src"),
      "server-only": path("./tests/firebase/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/firebase/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
