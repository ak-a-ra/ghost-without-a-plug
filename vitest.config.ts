import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // globals:true also enables @testing-library/react auto-cleanup between
    // component tests (it registers a global afterEach).
    globals: true,
    // Component tests opt into jsdom via the `// @vitest-environment jsdom`
    // per-file pragma (environmentMatchGlobs was removed in vitest 3+).
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // src/sim/engine.test.ts uses the Node built-in runner (node:test) per
    // AGENTS.md; vitest owns only vitest-style suites.
    exclude: ["src/sim/engine.test.ts", "node_modules/**"],
    // Coverage gates (e01s04 task 3): SCOPE success criteria
    coverage: {
      provider: "v8",
      include: ["src/server/**", "src/services/**"],
      thresholds: {
        // e01s04 gate: global floor + per-glob 95% (statements/lines/functions only;
        // branches are excluded from per-glob to avoid flaky gating on hard-to-hit branches)
        global: { lines: 80, functions: 80, branches: 80, statements: 80 },
        "src/server/**": { lines: 95, functions: 95, statements: 95 },
        "src/services/**": { lines: 95, functions: 95, statements: 95 },
      },
    },
  },
});
