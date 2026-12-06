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
        // Provisional until e01s01-s03 suites exist; enforced strictly at e01s04.
        global: { lines: 0, functions: 0 },
      },
    },
  },
});
