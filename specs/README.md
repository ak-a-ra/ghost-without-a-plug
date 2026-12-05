# Specs

All planning documents for Logic Breach 005.

## Structure

```
specs/
├── state.yaml                  → session: active_flow, epic, git, handoff
├── release-plan.yaml           → target version, WSJF epic index
├── execution-status.yaml       → flat story/epic status
├── planning-status.yaml        → discover-phase checklist
├── product/
│   ├── SCOPE_LATEST.yaml       → what is in/out of scope
│   ├── VISION_LATEST.yaml      → product vision
│   └── GLOSSARY_LATEST.yaml    → domain language glossary
├── tech-architecture/
│   ├── tech-stack.md           → stack, architecture, gray areas
│   ├── TEST_PLAN_LATEST.md     → test architecture per epic
│   ├── DESIGN_PLAN_LATEST.md   → design decisions
│   ├── SECURITY_PLAN_LATEST.md → security hardening plan
│   ├── REFACTOR_LATEST.md      → refactor plans
│   └── IMPACT_LATEST.md        → change impact analysis
├── adr/                        → architecture decision records
├── verifications/              → verification gate evidence
├── epics/
│   └── archive/                → completed epic capsules
└── bugs/
    └── registry.yaml           → bug registry
```

## Conventions

- YAML-first for structured data. Markdown for prose documents.
- All planning output goes here — never in code comments or ad-hoc docs.
- `state.yaml` carries `workflow_mode` (`team-pr` | `solo-git`, default `solo-git`).
- Every story has ≥1 `story: eNNsNN` tag in implementing code.
- Every story/task has runnable `verify:` commands.
