# Story e03s02 — Migrate agentClient.ts to /api/v1, Remove Legacy Routes

**type:** refactor · **risk:** P0 · **context:** domain · **spec:** e03s02-migrate-client.md

## Context

Second half of debt hotspot #1. `src/services/agentClient.ts` (711 lines) still calls the unauthenticated `/api/agent/*` surface. This story points every client call at the `/api/v1/ai/*` equivalents added in e03s01, then deletes the legacy routes from `server.ts` — one surface remains. Sequenced after e03s01 so the app never loses its AI path.

**Zoom-out:**
- **Purpose of agentClient:** the client's only HTTP boundary to the server (AI turns, defense, session sync).
- **Callers:** WorldMapStage, BottomDock, AgentConfigPanel, ApiExplorerView via App state flow.
- **Contracts to preserve:** client-facing function signatures in agentClient.ts unchanged; response parsing behavior unchanged (e01s03 component tests + e01s01 v1Router tests guard both sides).

## Requirements (delta)

#### MODIFIED: Client AI calls target the authenticated v1 surface
**Before:** `agentClient.ts` fetches `/api/agent/gemini/turn`, `/api/agent/gemini/defense`, `/api/agent/openai/*`, `/api/agent/status` — unauthenticated, no rate limit.
**After:** the same calls target `/api/v1/ai/gemini/turn`, `/api/v1/ai/gemini/defense`, `/api/v1/ai/openai/*`, `/api/v1/ai/status` with Bearer auth. Legacy `/api/agent/*` routes are removed from `server.ts`; repo greps clean of `api/agent`.

## Slopcheck

No new packages. [OK]

## Steps

1. RED: failing client tests — agentClient Gemini/OpenAI turn, defense, status calls target `/api/v1/ai/*` with Bearer header (mock fetch) → verify: `npm test -- src/services/agentClient.test.ts`
2. GREEN: repoint all agentClient.ts fetch calls; signature-compatible → verify: `npm test -- src/services/agentClient.test.ts`
3. Delete `/api/agent/*` handlers from `server.ts`; grep clean → verify: `! grep -rn "api/agent" src/ server.ts && npm test`
4. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- src/services/agentClient.test.ts` — all calls hit `/api/v1/ai/*` with auth.
2. `grep -rn "api/agent" src/ server.ts` — zero hits.
3. Run dev server, exercise one Gemini turn from the UI — works against v1 route.

## Out of scope

- Error-visibility overhaul (e03s03); service/server behavior changes.

## Risks

- Auth key must reach agentClient from where the UI stores it — check existing key handling; if none exists client-side, surface the key input via existing AgentConfigPanel config (smallest change).
- Missed legacy call sites — grep gate at step 3 is the detector.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Client uses only the v1 surface
  When agentClient performs any AI call
  Then the request targets /api/v1/ai/* with a Bearer token

Scenario: Legacy surface is gone
  When the repo is searched for "api/agent"
  Then there are zero occurrences in src/ and server.ts
```
