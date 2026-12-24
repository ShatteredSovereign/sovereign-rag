import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "json"],
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts", "src/bin.ts"],
      thresholds: { lines: 90, functions: 85, branches: 85, statements: 90 },
    },
  },
});
