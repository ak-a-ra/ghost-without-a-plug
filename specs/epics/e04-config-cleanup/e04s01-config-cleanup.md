# Story e04s01 — Env-Configurable Dev Key + Dependency Cleanup

**type:** refactor · **risk:** P1 · **context:** infra · **spec:** e04s01-config-cleanup.md

## Context

Closes tech-stack.md debt hotspot #5 (hardcoded dev master key in `src/server/authMiddleware.ts`) and removes the declared-but-unused `sharp` dependency. Runs last — the e01 baseline guards this cleanup.

**Zoom-out:**
- **Purpose of authMiddleware:** key minting/validation for the v1 surface; the dev master key is the bootstrap credential.
- **Callers:** v1Router middleware chain; `/api/v1/meta` exposes the default dev key.
- **Contracts to preserve:** Bearer auth behavior; `/meta` shape; all e01 tests green.

## Requirements (delta)

#### MODIFIED: Dev master key is environment-configurable
**Before:** dev master key hardcoded in `authMiddleware.ts`; `/api/v1/meta` always reports that fixed value.
**After:** keyManager reads the dev master key from `AUTH_DEV_KEY`; when unset it falls back to the current hardcoded value (dev-only convenience, in-memory store era — persistence deferred per SCOPE). `.env.example` documents the variable; `/meta` reflects the configured key.

#### REMOVED: sharp dependency
**Before:** `sharp` declared in package.json dependencies (unused by any import).
**After:** (removed) — no module imports it; lockfile updated; install surface shrinks (notably relevant on android-arm64).

## Slopcheck

No new packages. [OK]

## Steps

1. RED: failing test — keyManager reads `AUTH_DEV_KEY`; fallback to current value when unset; `/meta` reflects configured key → verify: `npm test -- src/server/authMiddleware.test.ts`
2. GREEN: wire `AUTH_DEV_KEY` through authMiddleware; update `.env.example` → verify: `npm test -- src/server/authMiddleware.test.ts`
3. Remove `sharp` from package.json; grep confirms no imports; lockfile updates → verify: `! grep -n '"sharp"' package.json && ! grep -rn "from 'sharp'" src/ server.ts && npm test`
4. Final preflight + coverage gate per SCOPE success criteria → verify: `npm run lint && npm test -- --coverage && npm run build`

## Verification Script (Step-by-Step)

1. `AUTH_DEV_KEY=testkey123 npm test -- src/server/authMiddleware.test.ts` — env-configured key honored; unset env → fallback honored.
2. `grep '"sharp"' package.json` — zero hits.
3. Full `npm run lint && npm test -- --coverage && npm run build` — release 1.1.0 preflight green.

## Out of scope

- Key persistence (deferred per SCOPE); production secret management; rotating the hardcoded default.

## Risks

- Removing the fallback entirely would break existing dev setups — kept deliberately; documented.
- sharp in optional platform packages of the lockfile — verify lockfile regenerates cleanly on Termux.

## §17 Acceptance Criteria (Gherkin)

```gherkin
Scenario: Dev key is environment-configurable
  When AUTH_DEV_KEY is set
  Then keyManager validates against that value and /meta reports it
  When AUTH_DEV_KEY is unset
  Then the current hardcoded fallback applies

Scenario: Unused dependency removed
  When package.json is inspected
  Then sharp is absent and no module imports it
```
