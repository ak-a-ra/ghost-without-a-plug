---
bug_id: BUG-2026-12-06-ssrf-openai-endpoint-bypass
status: fixed
severity: high
priority: p0
scope: server-ai-proxy
title: "OpenAI endpoint validator allows loopback, RFC1918, and IPv6-mapped SSRF targets"
date: 2026-12-06
risk_level: high
---
# BUG-2026-12-06-ssrf-openai-endpoint-bypass: OpenAI endpoint validator allows loopback, RFC1918, and IPv6-mapped SSRF targets

## Problem

- **Actual behavior**: The OpenAI-compatible proxy endpoint validator only rejects two exact hostnames (`169.254.169.254` and `metadata.google.internal`). Loopback addresses (`127.0.0.1`, `localhost`, `[::1]`), private RFC1918 networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), IPv6-mapped IPv4 metadata addresses (`[::ffff:169.254.169.254]`), trailing-dot metadata FQDNs (`metadata.google.internal.`), and other link-local/ULA ranges pass validation and are fetched server-side.
- **Expected behavior**: Endpoint validation must reject all loopback, unspecified, private RFC1918, carrier-grade NAT, link-local, unique-local IPv6, IPv6-mapped IPv4, and cloud metadata targets (including DNS resolution checks where applicable) with HTTP 403 before any outbound request is issued.
- **Security impact**: HIGH — Unauthenticated clients can read the default Bearer key from the public API discovery metadata endpoint, then invoke the OpenAI proxy endpoints with internal, loopback, or IPv6-mapped cloud metadata URLs to trigger Server-Side Request Forgery (SSRF) and inspect upstream error responses or probe internal ports.
- **How to reproduce**: Pass `http://127.0.0.1:3000/api/v1/admin/keys`, `http://10.0.0.1/v1`, or `http://[::ffff:169.254.169.254]/latest/meta-data/` to the OpenAI endpoint validator or proxy endpoints.

## Root Cause Analysis

### 1. Reproduce

Executed the endpoint validator directly against nine internal, loopback, private-network, and obfuscated metadata URLs in Node (`tsx`):

- `http://127.0.0.1:3000/api/v1/admin/keys` -> allowed (`http://127.0.0.1:3000/api/v1/admin/keys/chat/completions`)
- `http://localhost:3000/api/v1/meta` -> allowed
- `http://[::1]:3000/` -> allowed
- `http://10.0.0.1/v1`, `http://172.16.0.1/v1`, `http://192.168.1.1/v1` -> allowed
- `http://[::ffff:169.254.169.254]/latest/meta-data/` -> allowed
- `http://0x7f000001/v1` (normalized by URL parser to `127.0.0.1`) -> allowed
- `http://metadata.google.internal./computeMetadata/v1/` -> allowed

### 2. Isolate

Isolated to the URL validation helper in the OpenAI-compatible proxy service module, invoked prior to outbound `fetch` calls across all three OpenAI proxy handlers (agent turn, defense turn, and raw completion). The prior security review documented this guard as blocking localhost/loopback, private RFC1918, and link-local/metadata ranges, whereas the implementation only performs an exact two-string hostname comparison.

### 3. Hypothesize

1. **H1 (Primary)**: The validator relies on exact string equality against two literal metadata hostnames rather than normalizing hostnames, parsing IPv4/IPv6 CIDR ranges, unwrapping IPv6-mapped IPv4 literals, and validating resolved addresses. *Falsification*: Test loopback, RFC1918, IPv6-mapped metadata, and trailing-dot metadata URLs against the validator.
2. **H2 (Secondary)**: The public API discovery metadata endpoint exposes the active development Bearer key without authentication, allowing unauthenticated callers to reach the protected OpenAI proxy routes. *Falsification*: Call the discovery endpoint without an `Authorization` header and check for `defaultDevKey`.

### 4. Verify

- **H1 confirmed**: All 9 loopback, RFC1918, IPv6-mapped IPv4, hex-encoded IPv4, and trailing-dot metadata URLs passed validation without throwing HTTP 403.
- **H2 confirmed**: An unauthenticated request to the discovery metadata endpoint returned HTTP 200 containing the active `defaultDevKey`, which successfully authenticated subsequent session creation and API calls.
- **History**: Novel finding in `specs/bugs/registry.yaml` (empty prior registry); contradicts the SSRF control claim in `specs/security/REVIEW.md`.
- **Risk level**: High.

## Fix Approach

- Normalize hostnames (lowercase, strip brackets and trailing dots) and reject `localhost`, `.local`, `.internal`, cloud metadata hostnames, and non-public IPv4/IPv6 CIDR blocks (loopback, unspecified, RFC1918, CGNAT `100.64.0.0/10`, link-local `169.254.0.0/16` / `fe80::/10`, ULA `fc00::/7`, and IPv4-mapped IPv6 `::ffff:0:0/96` unwrapped recursively).
- Resolve hostnames via DNS lookup before `fetch` (or use a safe lookup agent) so public hostnames resolving to private/loopback/link-local IPs cannot bypass validation via DNS rebinding, and disable automatic HTTP redirects (`redirect: "manual"` or `"error"`) on outbound proxy `fetch` calls.
- Gate or omit sensitive dev key exposure on the discovery metadata endpoint when a non-default key is configured or outside local development mode.

## TDD Fix Plan

1. **RED**: Write unit tests on the OpenAI endpoint validator asserting HTTP 403 rejection for loopback (`127.0.0.1`, `localhost`, `[::1]`, `0.0.0.0`, `0x7f000001`), RFC1918 (`10.x`, `172.16.x`, `192.168.x`), link-local/ULA (`169.254.x.x`, `[fe80::1]`, `[fc00::1]`), IPv6-mapped IPv4 (`[::ffff:169.254.169.254]`, `[::ffff:127.0.0.1]`), and trailing-dot metadata FQDNs (`metadata.google.internal.`).
   **GREEN**: Implement canonical hostname normalization, IPv4/IPv6 CIDR classification, and IPv4-mapped IPv6 unwrapping in the endpoint validator throwing status 403.
   **verify**: `npx vitest run src/server/openaiService.test.ts`

2. **RED**: Write an integration/unit test for the OpenAI ReAct and completion proxy callers asserting that a public domain whose DNS lookup returns a private or loopback IP is rejected with HTTP 403 before `fetch` is called, and that `fetch` configures `redirect: "error"` (or `"manual"`).
   **GREEN**: Add async DNS resolution IP checks prior to `fetch` and disallow redirects on outbound OpenAI `fetch` requests.
   **verify**: `npx vitest run src/server/openaiService.test.ts src/server/openaiService.branches.test.ts`

3. **RED**: Write a router test asserting that when a custom server dev key is configured via environment variable, the unauthenticated discovery endpoint does not leak it in plaintext.
   **GREEN**: Redact or omit `defaultDevKey` from the unauthenticated discovery payload whenever a custom environment key is active.
   **verify**: `npx vitest run src/server/authMiddleware.test.ts src/server/v1Router.test.ts`

**REFACTOR**: Extract the IP/CIDR classification helpers into a small cohesive module if the validator exceeds single-function clarity, and update `specs/security/REVIEW.md` to match verified controls.

## Acceptance Criteria

- [x] Loopback, RFC1918, link-local, ULA, IPv6-mapped IPv4, trailing-dot metadata, and hex/numeric private IP URLs are rejected with HTTP 403.
- [x] DNS-resolved private/loopback IPs and HTTP redirects to internal targets are blocked before outbound network payload transfer.
- [x] Custom environment dev keys are never leaked on unauthenticated discovery endpoints.
- [x] All new tests pass.
- [x] Existing tests and preflight (`npm run lint && npm test && node --import tsx --test src/sim/engine.test.ts && npm run build`) pass.

## Resolution

- **Resolved by:** `e05s01` (`specs/epics/e05-bug-remediation/e05s01-endpoint-key-hardening.md`)
- **Changes:** Hardened `validateOpenAiEndpointUrl` and added `resolveAndValidateOpenAiEndpointUrl` in `src/server/openaiService.ts` with canonical hostname normalization, full IPv4/IPv6 CIDR and IPv4-mapped IPv6 blocking, async DNS resolution validation prior to `fetch`, and `redirect: "error"` + 3xx rejection. Updated `src/server/authMiddleware.ts` and `src/server/v1Router.ts` to omit `defaultDevKey` from `GET /api/v1/meta` whenever a custom `AUTH_DEV_KEY` is configured.
