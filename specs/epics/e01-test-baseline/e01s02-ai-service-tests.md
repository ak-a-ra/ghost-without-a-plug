# Story e01s02 — AI Service Tests with Mocked SDKs

**type:** feat · **risk:** P0 · **context:** infra · **spec:** e01s02-ai-service-tests.md

## Context

`src/server/geminiService.ts` (519 lines) and `src/server/openaiService.ts` (568 lines) — the external AI integration boundary — are untested. This story writes **characterization tests** with mocked SDKs: they pin current behavior (ReAct dispatch, parsing, error propagation, the OpenAI path's existing 90s AbortController timeout) so that e02's defensive rewrite of the Gemini path is guarded by evidence, not hope. P0 because this is the external-integration boundary.

**Discovery note (mandate):** the OpenAI path already uses `AbortController` with a 90s timeout (`openaiService.ts`); its exact abort semantics are what e02 task 1 mirrors on Gemini — this story's task 3 pins them by test.

**Zoom-out:**
- **Purpose:** translate LLM responses into sim actions (ReAct loop) and defense moves; the only modules that call external AI APIs.
- **Callers:** legacy `/api/agent/*` handlers in `server.ts` (until e03); v1Router after e03s01.
- **Contracts to preserve:** request/response shapes from `src/api/contracts.ts`; parsing contract that e02's retry must respect.

## Slopcheck

- `vi.mock` (vitest built-in) [OK] — mocks `@google/genai` and the OpenAI SDK without extra deps.

## Steps

1. Write `geminiService.test.ts` with mocked `@google/genai` — ReAct dispatch flow, response parsing, error propagation as they exist today → verify: `npm test -- src/server/geminiService.test.ts`
2. Write `openaiService.test.ts` with mocked OpenAI SDK — ReAct dispatch, defense endpoint, parsing, error propagation → verify: `npm test -- src/server/openaiService.test.ts`
3. Pin the OpenAI 90s timeout: mock that never resolves, assert abort at 90s (use fake timers) → verify: `npm test -- src/server/openaiService.test.ts`
4. Test malformed-LLM-response handling on both services (missing fields, invalid JSON, truncated output) — the parsing contract e02's retry must respect → verify: `npm test -- src/server`
5. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- src/server/geminiService.test.ts src/server/openaiService.test.ts` — all pass with SDKs mocked (no network).
2. Confirm zero real API calls: no `GEMINI_API_KEY` needed to run the suite.
3. Preflight green.

## Out of scope

- Adding timeout/retry/breaker to Gemini (e02) — these tests only pin current behavior.
- Refactoring either service.

## Risks

- Fake-timer + AbortController interactions are flake-prone — use vitest fake timers consistently; if flaky, assert on `AbortSignal` wiring instead of wall-clock.
- SDK mock surface may drift from real SDK types — keep mocks minimal and typed.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: AI services are characterization-tested
  When the gemini and openai service suites run with mocked SDKs
  Then ReAct dispatch, parsing, defense, and error propagation behavior is pinned
  And no test performs a real network call

Scenario: OpenAI timeout semantics are pinned
  When a mocked OpenAI call never resolves
  Then the test proves the request aborts at the 90s timeout
```
