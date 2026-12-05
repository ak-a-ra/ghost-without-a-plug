# Story e03s03 — Error Visibility: No Silent Swallowing

**type:** fix · **risk:** P1 · **context:** domain · **spec:** e03s03-error-visibility.md

## Context

Closes tech-stack.md debt hotspot #4: `agentClient.ts` uses `.catch(() => {})` on several non-critical REST calls (session sync, action persistence) — failures invisible to the user. After e03s02 put all calls on the authenticated ProblemDetails surface, this story makes failures observable: parse ProblemDetails, propagate to callers, surface in the UI (BottomDock/AuditLogsView). Only genuinely ignorable background sync may log-and-continue — and must log.

**Zoom-out:**
- **Purpose of agentClient:** client HTTP boundary; now single-surface after e03s02.
- **Callers:** UI components + App state flow.
- **Contracts to preserve:** agentClient public signatures; ProblemDetails shape from server; component rendering behavior (e01s03 guards).

## Requirements (delta)

#### MODIFIED: AI and session call failures are visible
**Before:** non-critical REST calls in `agentClient.ts` swallow errors with `.catch(() => {})`; the user sees stale state with no indication of failure.
**After:** calls reject with parsed ProblemDetails; UI surfaces the failure (BottomDock turn log / AuditLogsView entry). Truly ignorable background sync logs the failure and continues — never silent.

## Slopcheck

No new packages. [OK]

## Steps

1. RED: failing tests — AI/session calls reject with parsed ProblemDetails; no `.catch(() => {})` on non-trivial calls → verify: `npm test -- src/services/agentClient.test.ts`
2. GREEN: replace silent catches with ProblemDetails propagation + UI surfacing; log-and-continue only for background sync, always logged → verify: `npm test -- src/services && ! grep -n 'catch(() => {})' src/services/agentClient.ts`
3. UI surfacing tests: failure entry renders in BottomDock/AuditLogsView → verify: `npm test -- src/components`
4. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- src/services` — error propagation tests pass.
2. `grep -n 'catch(() => {})' src/services/agentClient.ts` — zero hits.
3. Run dev server with server AI mock returning 500 — UI shows the failure in the turn log.

## Out of scope

- Server-side error handling (already ProblemDetails); retry logic (e02 covers Gemini path server-side).

## Risks

- Surfacing errors may spam the turn log on flaky sync — throttle/dedupe repeated identical errors in UI; note in implementation.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Failed calls are no longer silent
  When an AI or session call fails with a ProblemDetails response
  Then agentClient rejects with the parsed problem
  And the UI shows the failure in the turn log or audit view

Scenario: No silent swallowing remains
  When agentClient.ts is searched for 'catch(() => {})'
  Then there are zero occurrences
```
