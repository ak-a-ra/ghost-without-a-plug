# Story e01s01 — Server/API Unit Tests

**type:** feat · **risk:** P1 · **context:** infra · **spec:** e01s01-server-api-tests.md

## Context

`src/server/` (authMiddleware, rateLimiter, sessionStore, problemDetails, v1Router — 1,696 lines) has zero test coverage. This story establishes the server-layer half of the green baseline required by SCOPE before any behavior change (e02–e04). Tests characterize current behavior; no production code changes except test infrastructure (vitest + supertest devDependencies, `npm test` script).

**Zoom-out (mandate):**
- **Purpose of modules under test:** authMiddleware mints/validates Bearer API keys; rateLimiter enforces per-key request budgets; sessionStore manages sim session lifecycle on top of the frozen `src/sim/engine.ts`; problemDetails emits RFC 9457 error bodies; v1Router composes them into `/api/v1/*`.
- **Callers:** `server.ts` mounts v1Router; `src/services/agentClient.ts` consumes `/api/v1/sim/*` over fetch.
- **Contracts to preserve:** Bearer `Authorization` header, RFC 9457 ProblemDetails on errors, `/api/v1/sim/sessions` CRUD shapes from `src/api/contracts.ts`. Tests must not change any of these.

## Slopcheck

- `vitest` [OK] — mature, actively maintained, first-class TS/ESM support, android-arm64 clean (pure JS runner).
- `supertest` [OK] — de-facto standard for Express route testing, tiny surface.
- `@vitest/coverage-v8` [OK] — official coverage provider, no native binary.

## Steps

1. Add vitest, supertest, @vitest/coverage-v8 as devDependencies; add `"test": "vitest run"` and coverage config; verify install works on Termux android-arm64 → verify: `npm test 2>&1 | tail -3 && npm ls vitest supertest @vitest/coverage-v8`
2. Write `src/server/problemDetails.test.ts` — RFC 9457 shape (type/title/status/detail/instance), invalidParams passthrough → verify: `npm test -- src/server/problemDetails.test.ts`
3. Write `src/server/authMiddleware.test.ts` — key mint/list/revoke lifecycle; requireBearerAuth accepts valid Bearer key; rejects missing/invalid with 401 ProblemDetails → verify: `npm test -- src/server/authMiddleware.test.ts`
4. Write `src/server/rateLimiter.test.ts` — per-key budget enforcement; 429 ProblemDetails on exceed; reset behavior → verify: `npm test -- src/server/rateLimiter.test.ts`
5. Write `src/server/sessionStore.test.ts` — create/action/tick/reset/config lifecycle; unknown session → 404; state transitions consistent with `src/sim/engine.ts` contract → verify: `npm test -- src/server/sessionStore.test.ts`
6. Write `src/server/v1Router.test.ts` (supertest) — `/meta` + `/openapi.json` public; protected routes 401 without key; full session CRUD happy path with key → verify: `npm test -- src/server/v1Router.test.ts`
7. Full preflight green with new suite → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. Run `npm test` — observe server/API suites all pass.
2. Run `npm run lint && npm run build` — preflight stays green.
3. `git status` — only test files + package.json/lockfile changed; no production source modified.

## Out of scope

- AI service tests (e01s02), component tests (e01s03), integration tests (e01s04).
- Any change to server module behavior — characterization only.

## Risks

- supertest needs an Express app export; if `server.ts` doesn't export its app, extract app construction into a testable export (structure-only, no behavior change) — detect early at step 6.
- In-memory stores may share module-level state between tests — isolate with `vi.resetModules()` per test file.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Server layer is regression-guarded
  When "npm test" runs
  Then authMiddleware, rateLimiter, sessionStore, problemDetails, and v1Router suites pass
  And every protected /api/v1 route rejects unauthenticated requests in test evidence

Scenario: Preflight remains green
  When "npm run lint && npm test && npm run build" runs
  Then all three commands exit 0
```
