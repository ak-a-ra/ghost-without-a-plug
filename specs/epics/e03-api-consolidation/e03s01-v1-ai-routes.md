# Story e03s01 — v1 Routes for AI Turn + Defense Endpoints

**type:** feat · **risk:** P0 · **context:** domain · **spec:** e03s01-v1-ai-routes.md

## Context

First half of closing tech-stack.md debt hotspot #1. The AI endpoints currently live only on the ad-hoc `/api/agent/*` surface in `server.ts` — no auth, no rate limiting, ad-hoc error shapes. This story adds equivalent routes under the mature `/api/v1/*` surface (Bearer auth + per-key rate limit + RFC 9457 ProblemDetails for free via existing middleware), delegating to the existing geminiService/openaiService. Legacy routes stay untouched in this story — the client migrates in e03s02.

**Zoom-out:**
- **Purpose of v1Router:** the consolidated, authenticated API surface; composes authMiddleware + rateLimiter + services.
- **Callers:** `server.ts` mounts it; `agentClient.ts` will call the new routes in e03s02.
- **Contracts to preserve:** all existing `/api/v1/sim/*` routes and ProblemDetails behavior; service function signatures unchanged.

## Requirements (delta)

#### ADDED: Authenticated AI endpoints under /api/v1
`POST /api/v1/ai/gemini/turn`, `POST /api/v1/ai/gemini/defense`, `POST /api/v1/ai/openai/turn`, `POST /api/v1/ai/openai/defense`, `POST /api/v1/ai/openai`, and `GET /api/v1/ai/status` exist behind Bearer auth and per-key rate limiting, delegate to the existing services, and return RFC 9457 ProblemDetails on error. Request/response bodies identical to the legacy `/api/agent/*` equivalents so the client migration is mechanical.

## Slopcheck

No new packages. [OK]

## Steps

1. RED: failing supertest tests — each new route exists, requires Bearer auth (401 ProblemDetails without), rate-limited, delegates to mocked service, ProblemDetails on service error → verify: `npm test -- src/server/v1Router.test.ts`
2. GREEN: add routes to `src/server/v1Router.ts` moving handlers from `server.ts` `/api/agent/*`; legacy routes unchanged → verify: `npm test -- src/server/v1Router.test.ts`
3. Regression: legacy `/api/agent/*` handlers still respond (old client path intact) → verify: `npm test -- src/server`
4. Preflight → verify: `npm run lint && npm test && npm run build`

## Verification Script (Step-by-Step)

1. `npm test -- src/server/v1Router.test.ts` — new AI route tests pass.
2. Start dev server, `curl -X POST /api/v1/ai/gemini/turn` without auth → 401 ProblemDetails; with key → delegates (mocked key configured).
3. `curl -X POST /api/agent/gemini/turn` — legacy route still responds.

## Out of scope

- Removing legacy routes (e03s02); client changes; service behavior changes (e02).

## Risks

- Route body-shape drift between v1 and legacy copies — tests assert identical request/response shapes for both surfaces.
- Auth on AI routes may break the UI until e03s02 migrates the client — acceptable one-merge window; both surfaces live in between.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: AI endpoints exist on the authenticated v1 surface
  When each /api/v1/ai/* route is called without a Bearer key
  Then it returns 401 with a ProblemDetails body

Scenario: v1 AI routes delegate to existing services
  When a valid key calls POST /api/v1/ai/gemini/turn
  Then geminiService receives the request and the response matches the legacy shape
```
