# Story e01s03 — React Component Tests

**type:** feat · **risk:** P1 · **context:** infra · **spec:** e01s03-component-tests.md

## Context

`src/components/` — six React components, 3,068 lines, zero coverage. This story pins existing rendering behavior (render, sample data, empty states, primary interactions) so later stories that touch the API surface (e03) don't silently break the UI. Rendering tests only — no new UI.

**Zoom-out:**
- **Purpose:** WorldMapStage renders the D3/Three map layers; BottomDock shows turn logs/panels; AgentConfigPanel edits agent config; AuditLogsView/RoadmapView/ApiExplorerView display data.
- **Callers:** `App.tsx` composes them; they read via `src/services/agentClient.ts`.
- **Contracts to preserve:** current props and rendering — tests characterize, never refactor.

## Slopcheck

- `@testing-library/react` [OK] — standard React 19 testing library, pure JS, android-arm64 clean.
- `jsdom` [OK] — vitest's standard DOM environment; note heavy emscripten-adjacent deps are absent, pure JS — Termux-safe.

## Steps

1. Add `@testing-library/react` + jsdom environment to vitest config → verify: `npm test -- src/components/smoke.test.tsx`
2. `WorldMapStage.test.tsx` — renders with sample country data, empty state, layer toggles → verify: `npm test -- src/components/WorldMapStage.test.tsx`
3. `BottomDock.test.tsx` — turn log entries, empty log, panel switching → verify: `npm test -- src/components/BottomDock.test.tsx`
4. `AgentConfigPanel.test.tsx` — form renders, edit + save flows → verify: `npm test -- src/components/AgentConfigPanel.test.tsx`
5. `AuditLogsView` / `RoadmapView` / `ApiExplorerView` render with sample data → verify: `npm test -- src/components`
6. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- src/components` — all six component suites pass.
2. Preflight green.
3. No component source modified — only new test files.

## Out of scope

- UI/UX changes, new visualizations (out of scope per SCOPE).
- E2E browser testing.

## Risks

- D3 + Three.js in jsdom may lack WebGL/canvas — stub heavy rendering paths or assert on container markup rather than pixels; detect at step 2.
- Lucide icons / world-atlas data imports may need test aliases — resolve in step 1 config.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Components render under test
  When each component suite runs in jsdom
  Then every component renders with sample data without crashing
  And empty states and primary interactions behave as today
```
