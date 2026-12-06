# Story e05s02 — Non-Error Blocked Turn Contract & Serialized Client Sync

**type:** bugfix · **risk:** P1 · **context:** api-and-ui · **spec:** e05s02-blocked-turn-sync.md

## Context

Closes `BUG-2026-12-06-blocked-turn-409-sync-conflict`. Physics-blocked AI actions mutate `sessionStore` state and audit logs (`AGENT BLOCKED`), yet `v1Router.ts` previously returned HTTP `409 RULE_CONFLICT` without `state` or `auditEntry`, causing `agentClient.ts` and `App.tsx` to display spurious `API Sync` errors. In addition, `App.tsx` fired `resetRestSession`, `advanceRestMonth`, and `executeRestAction` concurrently with `void`, risking out-of-order server mutations.

## Requirements (delta)

#### MODIFIED: Physics-blocked simulation turns return HTTP 200 with outcome and updated state
**Before:** `POST /api/v1/sim/sessions/:sessionId/actions` returned `409 RULE_CONFLICT` without `state` or `auditEntry` whenever `result.success === false`, even though the session state and logs were updated with `AGENT BLOCKED`.
**After:** Recorded simulation turns blocked by game physics set `outcome: "blocked"` and `mutated: true` in `sessionStore.executeAction`, and `v1Router.ts` returns HTTP `200` containing `{ success: false, outcome: "blocked", message, state, auditEntry }`. Genuine non-mutating conflict rejections (`mutated: false` without `outcome: "blocked"`) continue returning HTTP `409 RULE_CONFLICT`.

#### ADDED: Serialized client-to-server simulation sync queue
**Before:** `App.tsx` invoked `resetRestSession`, `advanceRestMonth`, and `executeRestAction` with unawaited `void` calls and raised `sync_error` banners on blocked turns.
**After:** `App.tsx` serializes session sync requests (`reset` -> `tick` -> `ai` action -> `defense` action) through an in-memory promise queue, and `executeRestAction` handles HTTP `200` `outcome: "blocked"` responses without raising `ProblemDetails` errors or `API Sync` warnings.

## Slopcheck

No new packages. [OK]

## Steps

1. RED: Add failing tests (`// story: e05s02`) in `v1Router.test.ts`, `v1Router.errors.test.ts`, `integration.test.ts`, `agentClient.test.ts`, and `App.errorVisibility.test.tsx`.
2. GREEN: Update `src/api/contracts.ts`, `src/server/sessionStore.ts`, `src/server/v1Router.ts`, `src/server/openApiSpec.ts`, `src/services/agentClient.ts`, and `src/App.tsx`.
3. REFACTOR: Verify full test suite, coverage thresholds, lint, and production build.

## Verification Script (Step-by-Step)

1. `npx vitest run src/server/v1Router.test.ts src/server/v1Router.errors.test.ts src/server/integration.test.ts src/services/agentClient.test.ts src/components/App.errorVisibility.test.tsx` — blocked turn HTTP 200 contract, non-mutating 409 preservation, and UI sync behavior pass.

## Acceptance Criteria

```gherkin
Scenario: Physics-blocked turn returns HTTP 200 with updated state and auditEntry
  When POST /api/v1/sim/sessions/:sessionId/actions executes a move blocked by simulation physics
  Then the response status is 200 with success false, outcome "blocked", updated state, and the AGENT BLOCKED auditEntry
  And non-mutating rule conflicts continue returning 409 RULE_CONFLICT

Scenario: Client turn sync runs in causal order without spurious sync warnings on blocked turns
  When the user triggers turns or resets in the simulator UI
  Then session sync calls execute sequentially and blocked turns do not display an API Sync warning
```
