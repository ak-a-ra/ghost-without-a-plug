# Conventions

[`constitution.md`](constitution.md) synthesizes this project's doctrine (this file, AGENTS.md, docs/PRINCIPLES.md, docs/references/*.md). This file remains fully authoritative.

## Conventional Commits & Semantic Versioning

All changes MUST follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) and [Semantic Versioning 2.0.0](https://semver.org/).
- Format: `<type>(<scope>): <description>` (space after colon mandatory).
- Types: `feat` (minor), `fix`/`perf` (patch), `docs`/`chore`/`style`/`refactor`/`test` (no bump). `BREAKING CHANGE:` or `!` triggers major.

## GitHub & Git Operations

- No direct work on `main` or `master`. Every task MUST start with a feature branch or worktree via `kickoff-branch`.
- **Integrate:** Use `gh pr create` + `gh pr merge --squash` via `release-branch`. Solo profile: `bash scripts/land-branch.sh <branch> "<msg>"` after release gates.
- Never push directly to `main`/`master` except via `land-branch.sh` (`GIT_BIGPOWERS_LAND=1`). Use `gh` over git/curl/fetch.
- **Git Attribution:** NEVER include `Co-authored-by`, `Co-Authored-By`, or any AI attribution footer in git commits. All commits must appear solely authored by the human user.
- **Pre-Merge Verification Gates:** Run `bash scripts/run-verification-gates.sh` (compliance → G-04 self-test) before any merge.

## Agent Workflow Mandates

**AGENTS MUST NEVER BYPASS THE BIGPOWERS WORKFLOW.**
- **No Direct Coding:** Never write code directly for directives like "build feature X". Route feature work through bigpowers skills (`survey-context`, `plan-work`, `develop-tdd`, `verify-work`).
- **Verification Mandate:** Every story must include runnable `verify:` commands. Verify every change with tests. Provide step-by-step UAT to user.
- **Traceability Mandate:** Every story MUST have ≥1 `story: eNNsNN` tag in implementing code or tests (`bash scripts/trace-stories.sh --strict`).
- **Scenario ID Format (e46s04+):** Critical-path scenarios use format `SC-eNNsYY-P{0|1|2|3}-NN` in `eNN-TEST_PLAN_LATEST.md` and tests.
- **Stream Continuity:** Output continuously in chunks of ~200 lines. Never pause or go silent.

## Always Green & Discovered Defects

- **Always Green (Shift Left):** Preflight (`npm run lint && node --import tsx --test src/**/*.test.ts && npm run build`) and CI (`gh pr checks`) must be green before forward work.
- **Discovered Defects (fix-or-log):** Any reproducible gate failure requires `quick-fix` or `fix-bug` (separate commit). Banned dismissive phrases: "pre-existing", "unrelated to this session", "not introduced by my changes", "out of scope".

## Risk Tiers (Effective Rule Matrix)

Human-readable source of truth for verification depth. Compile: `bash scripts/compile-rule-matrix.sh` (→ `specs/rule-matrix.json`).

### P0 — Critical (never violate)
- **[always-green]**: Preflight and CI must be green before forward work.
- **[no-direct-coding]**: Route feature work through bigpowers skills — no ad-hoc implementation without a plan in `specs/`.
- **[traceability]**: Every story has ≥1 `story: eNNsNN` tag in implementing code or tests.
- **[no-generated-edits]**: Never edit `.cursor/rules/`, `.gemini/`, or `website/src/content/docs/` directly. (`sync-skills.sh`)

### P1 — High (fix before merge)
- **[conventional-commits]**: All commits follow Conventional Commits; semantic-release owns version bumps.
- **[verify-per-story]**: Every story/task has runnable `verify:` commands; `verify-work` confirms before done.
- **[test-on-change]**: New functions and bug fixes include tests; regressions get regression tests.
- **[branch-protection]**: No direct work on `main`/`master`; feature branches via `kickoff-branch`.

### P2 — Medium (address in same epic or next)
- **[file-size-cap]**: Source files under 300 lines unless listed in § File-Size Exceptions.
- **[handoff-signaling]**: Critical-path skills write `handoff.next_skill` to `state.yaml`.
- **[delta-requirements]**: Behavior changes require `ADDED`/`MODIFIED`/`REMOVED`/`RENAMED` tags in requirement specs.

### P3 — Low (best effort)
- **[boy-scout]**: Leave touched files at least as clean as found.
- **[terse-when-heavy]**: Switch to `terse-mode` when context exceeds ~20 turns.
- **[skill-naming]**: Verb-noun kebab-case under `skills/`; documented exceptions only.

## specs/ — All Planning Output Goes Here

Every skill writes written output to `specs/` at root. See [specs/README.md](specs/README.md) for full schema.
- **YAML cockpit:** `specs/state.yaml` (session & handoff), `specs/release-plan.yaml` (WSJF index), `specs/execution-status.yaml` (story done/todo SoT).
- **Generated targets:** Never edit `.cursor/rules/`, `.gemini/extensions/bigpowers/`, `.pi/`, or `website/src/content/docs/` directly — run `bash scripts/sync-skills.sh`.

## Code Style & Clean Architecture

- **Size limits:** Functions: 4–20 lines (split if longer). Source files: under 300 lines (SRP; fits single context window).
- **Quality heuristics:** One responsibility per function/module (SRP). Stepdown Rule (G34). Demeter's Law.
- **Names:** specific and unique (<5 hits in repo). Avoid `data`, `handler`, `Manager`, `Service`. Names describe side-effects (N7).
- **Types:** explicit typing mandatory — no `any`, no untyped public APIs. No magic numbers/strings (G25).
- **Errors & remediation:** Throw typed exceptions with offending value, expected shape, and actionable remediation hint.
- **Boy Scout Rule:** Leave every file touched at least as clean as found. Remove dead code (no commented-out code).
- **Portability:** Never use `\d` or `\D` in regex (PCRE-only; breaks on GNU grep in Linux CI). Use `[0-9]`.
- **Comments:** Write WHY, not WHAT. Never strip comments on refactor. Complex logic must include provenance links.

## Stack Conventions

### TypeScript Strict Mode

- `strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` — all enabled in `tsconfig.json`.
- Named exports only. NEVER use default exports.
- Explicit typing mandatory. No `any`, no untyped public APIs.
- `moduleResolution: "bundler"` — use `.ts` extensions in imports (`allowImportingTsExtensions: true`).

### Module Separation

- `src/sim/` — simulation engine, agent tools, default prompts (pure logic, no DOM or Express dependencies).
- `src/server/` — Express routes, middleware, API services (Gemini proxy, OpenAI proxy, rate limiter, auth, session store).
- `src/components/` — React UI components (WorldMapStage, BottomDock, AuditLogsView, AgentConfigPanel, etc.).
- `src/services/` — client-side service layer (agentClient).
- `src/data/` — static data (country data, region catalogs).
- `src/types/` — shared TypeScript types (sim.ts).
- `src/api/` — client-side API contracts.
- NEVER mix concerns across module boundaries. Sim engine must not import React or Express.

### API Key Security

- `GEMINI_API_KEY` stays server-side only. NEVER expose API keys in client-side code.
- Never commit `.env` files with real values. Keep `.env` in `.gitignore`.
- All external API calls MUST go through server proxy routes (`/api/agent/gemini/*`, `/api/agent/openai`).

## Defensive Code Categories

The following defensive code patterns apply to this project:

| Category | Status | Implementation |
|----------|--------|----------------|
| **Rate Limit** | Implemented | `src/server/rateLimiter.ts` — per-minute RPM limiting on AI API endpoints |
| **Retry** | Required | External API calls (Gemini, OpenAI) MUST implement retry with exponential backoff |
| **Circuit Breaker** | Required | External API failures MUST trip a circuit breaker to prevent cascade failures |
| **Timeout** | Required | All external API calls and simulation steps MUST have configurable timeouts |

## Tests (F.I.R.S.T)

- Fast, Independent, Repeatable, Self-Validating, Timely. Headless single-command runs.
- Test runner: `node --import tsx --test src/**/*.test.ts` (Node built-in test runner with tsx loader).
- Boundary conditions (T5): test exact edges (empty, min, max, off-by-one).
- Public interfaces only (T8): test observable behavior, never private state.
- No ignored tests without explicit ambiguity note (T4).
- TDD for simulation engine: all new sim logic in `src/sim/` MUST have test coverage before merge.

## Detailed References

- Skill Naming & Exceptions: [docs/references/skill-naming.md](docs/references/skill-naming.md)
- Tombstone Aliases: [docs/references/tombstones.md](docs/references/tombstones.md)
- Catalog Freeze: [docs/references/catalog-freeze.md](docs/references/catalog-freeze.md)
- File-Size Exceptions: [docs/references/file-size-exceptions.md](docs/references/file-size-exceptions.md)
- Reference SSOT Sync: [docs/references/ssot-sync.md](docs/references/ssot-sync.md)
- Toolchain (bts, sqz, RTK): [docs/references/agent-tooling.md](docs/references/agent-tooling.md)
