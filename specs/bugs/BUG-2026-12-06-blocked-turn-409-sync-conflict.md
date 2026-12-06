---
bug_id: BUG-2026-12-06-blocked-turn-409-sync-conflict
status: fixed
severity: medium
priority: p1
scope: api-client-sync
title: "Blocked simulation actions mutate session state while returning HTTP 409, causing false UI sync errors"
date: 2026-12-06
risk_level: medium
---
# BUG-2026-12-06-blocked-turn-409-sync-conflict: Blocked simulation actions mutate session state while returning HTTP 409, causing false UI sync errors

## Problem

- **Actual behavior**: When an autonomous or manual AI turn is blocked by simulation physics (e.g., EUV export lock, grid deficit, water scarcity, or active defense lock), the server action execution path mutates the session state and appends an `AGENT BLOCKED` log entry, yet the REST router responds with HTTP `409 RULE_CONFLICT` and omits the updated state and audit entry. The client treats the 409 response as an API sync failure and surfaces an `API Sync` error banner and `sync_error` audit entry in the UI.
- **Expected behavior**: Either blocked simulation turns are persisted as valid turn outcomes returning HTTP `200` with `success: false` (or `outcome: "blocked"`), updated `state`, and `auditEntry` so client-server sync succeeds cleanly without false error banners; or HTTP `409` responses must not mutate session state and the client must not treat expected simulation blocks as sync failures.
- **Security impact**: NONE — no security exploit path identified.
- **How to reproduce**: Start or step a turn where the AI targets a physics-locked node (such as attempting `secure_euv` on Netherlands while the EUV rule is active), or send `POST /api/v1/sim/sessions/{id}/actions` with `{ role: "ai", action: "secure_euv", targetRegion: "528" }`.

## Root Cause Analysis

### 1. Reproduce

Executed a Supertest request against the REST router for a fresh session with `{ role: "ai", action: "secure_euv", targetRegion: "528" }`:

- Response status: `409`, body `code: "RULE_CONFLICT"`, `detail: "ASML/Zeiss EUV export locks and cleanroom air-gaps halted capture in Netherlands."`
- Subsequent `GET /logs` on the same session returned the mutated log entry `AGENT BLOCKED [Netherlands · secure_euv]: ASML/Zeiss EUV export locks and cleanroom air-gaps halted capture in Netherlands.`

### 2. Isolate

Isolated to the boundary between three modules:
1. The session store action executor, which unconditionally persists `nextState`, pushes `auditEntry` to `turnHistory`, and records `idempotencyKey` even when `outcome === "blocked"` (`success = false`).
2. The REST action route handler, which branches on `!result.success` and emits HTTP `409 RULE_CONFLICT` without returning `state` or `auditEntry`.
3. The UI turn orchestrator and REST client, which fire-and-forget `advanceRestMonth`, `executeRestAction` (AI), `executeRestAction` (Defense), and `resetRestSession` without awaiting ordering, and pass any non-2xx error directly to the UI sync-error reporter.

### 3. Hypothesize

1. **H1 (Primary)**: The REST action route conflates a valid simulation turn whose outcome is `"blocked"` with an invalid HTTP `409` conflict, while the underlying session store has already committed the blocked turn to session state and turn history. *Falsification*: Send a valid `secure_euv` action against a locked region via the REST router, then inspect both the HTTP status and the session logs afterwards.
2. **H2 (Contributing)**: Unawaited fire-and-forget REST calls during turn execution and reset can arrive out of order on the server session store, causing state drift between client simulation state and server session state. *Falsification*: Inspect turn execution and reset handlers for unawaited async REST sync calls.

### 4. Verify

- **H1 confirmed**: The REST call returned HTTP `409 RULE_CONFLICT` while `GET /logs` proved the session mutated and recorded the `AGENT BLOCKED` event. Meanwhile, the client sync handler routes every non-2xx response into the UI `API Sync` error banner.
- **H2 confirmed**: The UI turn orchestrator and reset/restart handlers invoke `resetRestSession`, `advanceRestMonth`, and `executeRestAction` concurrently with `void` rather than serialized `await` sequencing.
- **History**: Novel finding in `specs/bugs/registry.yaml` (empty prior registry).
- **Risk level**: Medium.

## Fix Approach

- Separate genuine request/state rejections (such as an invalid/non-applicable action on an ended game) from valid simulation turns whose physics outcome is `"blocked"`. When the simulation engine evaluates a turn and records an `outcome: "blocked"` transition in session state, return HTTP `200` with `outcome: "blocked"`, `success: false`, `state`, and `auditEntry` (preserving `409 RULE_CONFLICT` only when a caller explicitly rejects or when no state mutation occurs).
- Serialize session REST sync operations (`reset` -> `tick` -> `ai action` -> `defense action`) in the client turn orchestrator so mutations execute in causal order.

## TDD Fix Plan

1. **RED**: Write a router/integration test asserting that executing a valid AI action that is blocked by simulation physics returns HTTP `200` with `outcome: "blocked"`, `state`, and `auditEntry` consistent with `GET /logs`, while explicit rule conflicts that do not mutate state still return HTTP `409`.
   **GREEN**: Update the session store action result contract to distinguish `mutated` / `outcome` from `409` non-mutating conflicts, and return HTTP `200` with full payload for recorded `"blocked"` turns.
   **verify**: `npx vitest run src/server/v1Router.test.ts src/server/v1Router.errors.test.ts src/server/integration.test.ts`

2. **RED**: Write a component test for the application turn runner asserting that a blocked AI turn (e.g., `secure_euv` on a locked region) does not display an `API Sync` error banner in the bottom dock or log a `sync_error` entry, and that session `tick` completes before `actions` is dispatched.
   **GREEN**: Await and serialize `resetRestSession`, `advanceRestMonth`, and `executeRestAction` in the UI turn loop and handle recorded blocked outcomes without triggering `sync_error`.
   **verify**: `npx vitest run src/components/App.errorVisibility.test.tsx src/services/agentClient.test.ts`

**REFACTOR**: Ensure OpenAPI schema definitions for action responses reflect `outcome` and `auditEntry` cleanly.

## Acceptance Criteria

- [x] Blocked AI turns synced via the REST actions endpoint do not emit HTTP 409 while mutating state.
- [x] Normal physics-blocked turns do not trigger spurious `API Sync` error notices in the UI.
- [x] Client-to-server session sync calls (`reset`, `tick`, `actions`) execute in strict causal order.
- [x] All new tests pass.
- [x] Existing tests and preflight (`npm run lint && npm test && node --import tsx --test src/sim/engine.test.ts && npm run build`) pass.

## Resolution

- **Resolved by:** `e05s02` (`specs/epics/e05-bug-remediation/e05s02-blocked-turn-sync.md`)
- **Changes:** Extended `ExecuteActionResponse` (`src/api/contracts.ts`) and `sessionStore.executeAction` (`src/server/sessionStore.ts`) with `outcome: "succeeded" | "blocked"` and `mutated`. Updated `src/server/v1Router.ts` and `src/server/openApiSpec.ts` to return HTTP `200` with `outcome`, `state`, and `auditEntry` for recorded blocked turns while preserving `409 RULE_CONFLICT` for non-mutating rule conflicts. Updated `executeRestAction` (`src/services/agentClient.ts`) and serialized session sync calls via `enqueueSync` in `src/App.tsx`.
