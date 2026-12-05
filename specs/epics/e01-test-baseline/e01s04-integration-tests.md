# Story e01s04 — Integration Tests + Coverage Gate

**type:** feat · **risk:** P0 · **context:** infra · **spec:** e01s04-integration-tests.md

## Context

Closes the baseline: proves the layers tested in e01s01–s03 work **together** — full turn cycle through v1Router → sessionStore → `src/sim/engine.ts`, and the client-shaped AI request path with a mocked Gemini SDK. This is the plumbing e02/e03 will modify; these tests are the safety net under their diffs. Also enforces the SCOPE coverage gates (≥80% overall, ≥95% business logic).

**Zoom-out:**
- **Purpose:** v1Router composes auth → rate-limit → sessionStore → engine into `/api/v1/*`.
- **Callers:** `server.ts`; `agentClient.ts` (client side).
- **Contracts to preserve:** session lifecycle semantics, ProblemDetails errors, engine state transitions.

## Steps

1. `integration.test.ts` — create session (Bearer key) → execute action → tick → reset; engine state advances correctly end-to-end via supertest → verify: `npm test -- src/server/integration.test.ts`
2. Mocked-Gemini integration: client-shaped request → geminiService (mocked) → engine evaluation → response reflects new sim state → verify: `npm test -- src/server/integration.test.ts`
3. Coverage thresholds in vitest config: overall ≥80%, `src/server` + `src/services` ≥95% → verify: `npm test -- --coverage`
4. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- --coverage` — integration suites pass; coverage table shows thresholds met (build fails otherwise).
2. Preflight green.
3. Only test files + vitest config changed.

## Out of scope

- Real network AI calls (SDKs mocked); browser E2E.

## Risks

- Coverage threshold may expose uncovered branches in e01s01–s03 suites — fix by adding tests here, never by excluding files from coverage.
- Shared module-level store state across supertest calls — fresh app instance per test.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Full turn cycle works end-to-end
  When a session is created, an action executed, and the sim ticked via /api/v1
  Then engine state advances correctly and reset restores initial state

Scenario: AI path integration holds
  When a client-shaped request hits the AI route with a mocked Gemini SDK
  Then the response body reflects the new simulation state

Scenario: Coverage gates enforce SCOPE success criteria
  When coverage runs
  Then overall >= 80% and src/server + src/services >= 95%, or the suite fails
```
