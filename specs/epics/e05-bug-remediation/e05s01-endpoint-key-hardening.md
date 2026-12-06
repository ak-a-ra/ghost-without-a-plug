# Story e05s01 — Outbound Endpoint Hardening & Discovery Key Redaction

**type:** security-bugfix · **risk:** P0 · **context:** server · **spec:** e05s01-endpoint-key-hardening.md

## Context

Closes `BUG-2026-12-06-ssrf-openai-endpoint-bypass`. `validateOpenAiEndpointUrl` in `src/server/openaiService.ts` previously blocked only two literal metadata strings (`169.254.169.254` and `metadata.google.internal`), leaving loopback, RFC1918, carrier-grade NAT, link-local, unique-local IPv6, IPv6-mapped IPv4, alternate numeric IPs, trailing-dot FQDNs, DNS rebinding, and redirects reachable. In addition, `GET /api/v1/meta` exposed `defaultDevKey` even when `AUTH_DEV_KEY` was customized.

## Requirements (delta)

#### MODIFIED: Outbound custom AI endpoint validation and redirect protection
**Before:** `validateOpenAiEndpointUrl` rejected only literal `169.254.169.254` and `metadata.google.internal` hosts and followed redirects during `fetch`.
**After:** URL canonicalization (`URL` parser + trailing-dot stripping + IPv4-mapped IPv6 unwrapping), IPv4/IPv6 private/loopback/link-local/CGNAT/ULA CIDR blocking, async pre-fetch DNS resolution verification (`resolveAndValidateOpenAiEndpointUrl`), and `redirect: "error"` reject all non-public targets with HTTP 403 before socket connection.

#### MODIFIED: Conditional discovery key exposure in `/api/v1/meta`
**Before:** `GET /api/v1/meta` always included `defaultDevKey` regardless of whether `AUTH_DEV_KEY` was customized.
**After:** `GET /api/v1/meta` includes `defaultDevKey` only when running on the fallback dev key; when a custom `AUTH_DEV_KEY` is configured, `defaultDevKey` is omitted from the payload.

## Slopcheck

No new packages. Uses Node built-in `node:net` and `node:dns/promises`. [OK]

## Steps

1. RED: Add failing tests (`// story: e05s01`) for private/loopback/metadata/IPv6-mapped/DNS-rebind/redirect blocking in `openaiService` and `defaultDevKey` omission when `AUTH_DEV_KEY` is set in `authMiddleware.test.ts` and `v1Router.test.ts`.
2. GREEN: Implement URL/CIDR/DNS/redirect hardening in `src/server/openaiService.ts` and conditional `defaultDevKey` redaction in `src/server/authMiddleware.ts` and `src/server/v1Router.ts`.
3. REFACTOR: Keep helpers concise, preserve pure/testable lookup injection, verify full server unit suite green.

## Verification Script (Step-by-Step)

1. `npx vitest run src/server/openaiService.test.ts src/server/openaiService.branches.test.ts src/server/authMiddleware.test.ts src/server/v1Router.test.ts` — all endpoint hardening and discovery redaction tests pass.

## Acceptance Criteria

```gherkin
Scenario: Private, loopback, metadata, DNS-rebound, and redirect targets are blocked
  When a custom OpenAI endpoint resolves to loopback, RFC1918, CGNAT, link-local, unique-local IPv6, metadata host, or redirects
  Then validateOpenAiEndpointUrl or resolveAndValidateOpenAiEndpointUrl throws an Error and fetch is not contacted or aborts redirects

Scenario: Discovery endpoint omits custom AUTH_DEV_KEY
  When AUTH_DEV_KEY is set to a non-empty custom value
  Then GET /api/v1/meta omits defaultDevKey
  When AUTH_DEV_KEY is unset or blank
  Then GET /api/v1/meta returns the built-in development fallback key
```
