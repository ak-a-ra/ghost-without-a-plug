# Story e02s01 — Gemini Timeout, Backoff Retry, Circuit Breaker

**type:** fix · **risk:** P0 · **context:** domain · **spec:** e02s01-gemini-defenses.md

## Context

Closes tech-stack.md debt hotspot #3: `src/server/geminiService.ts` awaits `@google/genai` with no timeout, no retry, and no circuit breaker — a hung Gemini call blocks a session indefinitely, violating CONVENTIONS.md's defensive-code rule for external APIs. This story ports the proven semantics of the OpenAI path (90s `AbortController` timeout, pinned by e01s02 task 3) and adds exponential backoff retry plus a circuit breaker, TDD: failing tests first.

**Zoom-out:**
- **Purpose of module:** sole Gemini integration point; translates LLM responses into ReAct sim actions.
- **Callers:** legacy `/api/agent/gemini/turn` in `server.ts` (until e03), later `/api/v1/ai/*`.
- **Contracts to preserve:** request/response shapes from `src/api/contracts.ts`; the malformed-response parsing contract pinned by e01s02 task 4; `src/sim/` untouched.

## Requirements (delta)

#### MODIFIED: Gemini turn dispatch resilience
**Before:** `geminiService.ts` awaits the Gemini SDK call directly — no timeout; a hung call blocks forever; transient 429/5xx fails the turn immediately; repeated provider outages keep hammering the API.
**After:** SDK call wrapped with a 90s `AbortController` timeout (matching the OpenAI path); transient failures retry with exponential backoff (bounded attempts); a circuit breaker opens after N consecutive failures, short-circuits with a ProblemDetails 503, and half-opens after a cooldown to probe recovery.

## Slopcheck

No new packages — timeout/retry/breaker implemented inline (small, well-understood patterns). [OK] zero-dependency approach per Token Economy rule 4.

## Steps

1. RED: failing tests — Gemini aborts at 90s timeout; retry with exponential backoff on transient failure (bounded attempts); breaker opens after N consecutive failures, 503 ProblemDetails while open, half-open probe after cooldown → verify: `npm test -- src/server/geminiService.test.ts`
2. GREEN: implement AbortController timeout + backoff retry + circuit breaker in `src/server/geminiService.ts`; do not touch `openaiService.ts` → verify: `npm test -- src/server/geminiService.test.ts`
3. Guard: e01s02 characterization + e01s04 mocked-Gemini integration still pass → verify: `npm test -- src/server`
4. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- src/server/geminiService.test.ts` — new timeout/retry/breaker tests pass.
2. Kill network or point SDK mock at a hanging endpoint in a local experiment — observe breaker open and 503 ProblemDetails returned instead of a hang.
3. Preflight green; `git diff --stat` shows only `geminiService.ts` + its tests.

## Out of scope

- Refactoring openaiService.ts (already defended; shared-helper extraction only if shapes already match).
- Any `src/sim/` change; any route-layer change (e03's job).

## Risks

- Fake-timer flakiness across timeout + backoff + breaker interactions — test each mechanism in isolation, then one combined test.
- Breaker state is module-level — reset it in test setup; document that a server restart resets the breaker (acceptable: in-memory store era).

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Hung Gemini call cannot block forever
  When the Gemini SDK call does not resolve within 90s
  Then the request aborts and the turn fails with a timeout error

Scenario: Transient failures retry with backoff
  When Gemini returns a transient failure
  Then the call retries with exponential backoff up to the bounded attempt count

Scenario: Circuit breaker protects against outage
  When consecutive Gemini failures reach the threshold
  Then further calls short-circuit with 503 ProblemDetails
  And after the cooldown a half-open probe is allowed
```
