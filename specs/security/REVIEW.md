# Security Review — prod-hardening (e01–e04)

- **Branch:** `prod-hardening` (merge-base `main`)
- **Date:** 2026-12-06
- **Scope:** Full diff `git diff --merge-base main` across `server.ts`, `src/server/*`, `src/services/*`, `src/components/*`, `src/App.tsx`, `package.json`.
- **Verdict:** **PASS** — 0 HIGH/CRITICAL findings (confidence ≥ 8/10).

## Checked Boundaries

1. **Authentication & Authorization (`src/server/v1Router.ts`, `src/server/authMiddleware.ts`)**
   - `/api/v1/meta` and `/api/v1/openapi.json` are intentionally public per `e04s01-config-cleanup.md`.
   - Every `/api/v1/admin/*`, `/api/v1/sim/*`, and `/api/v1/ai/*` route sits behind `v1Router.use(requireBearerAuth)` and `v1Router.use(rateLimiterMiddleware)`.
   - Legacy unauthenticated `/api/agent/*` endpoints were removed from `server.ts`.
   - `AUTH_DEV_KEY` is environment-configurable with dev-only fallback (`lb_live_dev_session_master_005`); `listKeys()` masks plaintext keys (`••••••••`).

2. **SSRF (`src/server/openaiService.ts`)**
   - User-supplied `endpointUrl` on `/api/v1/ai/openai*` passes through `validateOpenAiEndpointUrl()`, blocking non-HTTP(S) schemes, localhost/loopback, private RFC1918, and link-local/cloud-metadata ranges.

3. **XSS & Code Execution (`src/App.tsx`, `src/components/*`)**
   - Zero occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `eval(`, `new Function`, or `child_process` in `src/`.
   - Surfaced `ProblemDetails` strings (`code`, `title`, `detail`) are rendered exclusively as React text nodes.

4. **Secrets Exposure**
   - `GEMINI_API_KEY` remains server-side only; `.env` is gitignored; `.env.example` holds placeholder/dev-fallback entries only.
