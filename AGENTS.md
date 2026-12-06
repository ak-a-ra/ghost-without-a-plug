# Logic Breach 005 — AI Agents

> **Multi-agent context** — This file is the canonical project context for **Cline**, **Aider**, **OpenCode**, and other AGENTS.md-native tools. Claude Code and Cursor read it via the `CLAUDE.md` symlink.

Read CONVENTIONS.md before any GitHub or git operation.

<!-- BEGIN bigpowers:context-routing -->
## Context Routing

Load subdirectory context by file glob — do not read the full doc tree up front.

| Glob / trigger | Load first | Fallback |
|----------------|------------|----------|
| `skills/**` | Active skill `SKILL.md` + sibling `REFERENCE.md` | `SKILL-INDEX.md` |
| `specs/epics/**` | Capsule `epic.yaml` + active story `-tasks.yaml` | `specs/release-plan.yaml` |
| `specs/product/**` | `SCOPE_LATEST.yaml`, `VISION_LATEST.yaml` | `specs/README.md` |
| `specs/tech-architecture/**` | `tech-stack.md` + epic `eNN-TEST_PLAN_LATEST.md` | `CONVENTIONS.md` |
| `scripts/**` | `CONVENTIONS.md` § Generated targets | Commands table below |
| `website/**` | `website/README.md` | Never edit generated docs in `website/src/content/docs/` |
| `docs/**` | Matching doc under `docs/` | `docs/references/` |
| Default / session start | This file → `CONVENTIONS.md` → `specs/state.yaml` | `survey-context` |
<!-- END bigpowers:context-routing -->

<!-- BEGIN bigpowers:learned-preferences -->
## Learned User Preferences

- (none yet — updated via `session-state`)

## Workspace Facts

- (none yet — durable facts discovered across sessions)
<!-- END bigpowers:learned-preferences -->

<!-- BEGIN bigpowers:project -->
## Project

2D world-map simulator and AI agent sandbox. An autonomous AI starts in US and China data centers. It attempts global control under electricity, water, EUV lithography, and raw-material limits.
Stack: TypeScript / React 19 + D3 + Three.js / Node 24 + Express + Vite

## Commands

| Action | Command |
|--------|---------|
| Run | `npm run dev` |
| Test | `npm test && node --import tsx --test src/sim/engine.test.ts` |
| Build | `npm run build` |
| Lint | `npm run lint` (`tsc --noEmit`) |
| Preflight | `npm run lint && npm test && node --import tsx --test src/sim/engine.test.ts && npm run build` |
| CI | `gh pr checks` (when a PR is open) |

## Test

`npm test && node --import tsx --test src/sim/engine.test.ts` — Vitest unit/component/API suites (`19` files) plus Node built-in test runner for `src/sim/engine.test.ts` (`10` tests).

## Lint

`npm run lint` — runs `tsc --noEmit` (TypeScript strict mode type-checking).

## Build

`npm run build` — builds production Vite client bundle into `dist/`.

## Architecture

React + D3 client renders a 2D world map with five layers and floating HUD panels. An Express server (`server.ts` :3000) serves Vite middleware and proxies AI API calls to keep keys server-side. A physics and 4-gate simulation engine (`src/sim/engine.ts`) drives a 36-month adversarial loop between an AI Takeover Agent and a Human Gov Defense Coalition.

Key modules:
- `src/sim/` — simulation engine, ReAct agent tools, default prompts (pure logic)
- `src/server/` — Express routes, Gemini/OpenAI proxy, rate limiter, auth middleware, session store
- `src/components/` — React UI (WorldMapStage, BottomDock, AuditLogsView, AgentConfigPanel, RoadmapView)
- `src/services/agentClient.ts` — client-side API service layer
- `src/data/countries.ts` — country/region data (59 unique regions: 22 hubs + 41 off-grid African countries)

## Conventions

- Named exports only. NEVER use default exports.
- TypeScript strict mode (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`).
- API keys stay server-side. All external API calls MUST go through `/api/agent/*` proxy routes.
- Module separation: sim logic in `src/sim/`, server in `src/server/`, UI in `src/components/`. NEVER mix concerns.
- TDD for simulation engine: all new sim logic MUST have test coverage before merge.
- Use `.ts` extensions in imports (`allowImportingTsExtensions: true`).

## Never

- Never commit `GEMINI_API_KEY` or any API key/secret to the repository.
- Never put API keys in client-side code. Keys stay in server-side `.env` only.
- Never bypass the rate limiter (`src/server/rateLimiter.ts`) or auth middleware in server routes.
- Never push directly to `main` — always use feature branches via `kickoff-branch`.
- Never dismiss reproducible gate failures as pre-existing or out of scope.
- Never proceed on red Preflight or red CI — invoke `quick-fix` or `fix-bug` first.

## Agent Rules

- **Workflow Mandate:** Use bigpowers skills (e.g. `plan-work`, `develop-tdd`) for structured work. DO NOT write code directly for directives like "build feature X".
- **Always Green:** Preflight and CI must be green before forward work.
- Read `specs/` and `CONVENTIONS.md` before writing code.
- Write the minimum code that solves the stated problem. Nothing extra.
- Run tests after every change. Show evidence before declaring done.
- All planning output goes in `specs/`.

## Token Economy — Minimal Footprint

> Production-safe subset of the 8-rule AGENTS.md pattern (Vercel engineer, ~60B tokens).
> Rule 1 ("no backward compatibility") is excluded deliberately: it risks data loss in production.

1. **Check existing dependencies first.** DO inspect what your current dependencies already do before adding a package or writing your own code.
2. **Prefer mature, maintained libraries.** DO NOT rewrite a capability a maintained library provides without a documented reason.
3. **Copy validated patterns.** DO study how established products solve the same problem before inventing a new approach.
4. **Keep the simplest working implementation.** DO write the least code that satisfies the stated requirement. NEVER add preventive abstraction or unused config layers.
<!-- END bigpowers:project -->
