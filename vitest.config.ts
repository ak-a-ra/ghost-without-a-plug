import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // src/sim/engine.test.ts uses the Node built-in runner (node:test) per
    // AGENTS.md; vitest owns only vitest-style suites.
    exclude: ["src/sim/engine.test.ts", "node_modules/**"],
    // Coverage gates (e01s04 task 3): SCOPE success criteria
    coverage: {
      provider: "v8",
      include: ["src/server/**", "src/services/**"],
      thresholds: {
        // Provisional until e01s01-s03 suites exist; enforced strictly at e01s04.
        global: { lines: 0, functions: 0 },
      },
    },
  },
});
