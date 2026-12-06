---
okf_kind: concept
okf_version: "0.1"
type: Bug
id: "BUG-2026-12-06-ssrf-openai-endpoint-bypass"
title: "OpenAI endpoint validator allows loopback, RFC1918, and IPv6-mapped SSRF targets"
category: bug
tier: extended
severity: high
status: fixed
generator: scripts/sync-bugs-registry.sh
references:
    - specs/bugs/BUG-2026-12-06-ssrf-openai-endpoint-bypass.md
---

# OpenAI endpoint validator allows loopback, RFC1918, and IPv6-mapped SSRF targets

**Bug:** BUG-2026-12-06-ssrf-openai-endpoint-bypass | **Severity:** high | **Status:** fixed | **Scope:** server-ai-proxy
**Tier:** extended

See `specs/bugs/BUG-2026-12-06-ssrf-openai-endpoint-bypass.md` for full investigation and fix details.
