# Project Context — Logic Breach 005

> Cold analysis derived from source code scan (2026-12-04). 26 source files, ~9,868 lines.

## Stack

### Runtime & Framework
- **Node.js 24** — server runtime (via `tsx` for dev, native `node` for prod)
- **Express 4.21** — HTTP server, PORT 3000, HOST 0.0.0.0
- **React 19.3** — SPA client (function components only, hooks-based)
- **Vite 8.4** — dev server middleware + production bundler (`dist/`)
- **TypeScript 7.0** — strict mode (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `allowImportingTsExtensions`)

### Libraries
| Library | Version | Role |
|---------|---------|------|
| `@google/genai` | ^3.7 | Gemini AI SDK — ReAct agent turns |
| `d3` | ^7.9 | 2D world map rendering (geoPath, geoOrthographic) |
| `three` | ^0.187 | 3D rendering (loaded for future globe mode) |
| `topojson-client` + `world-atlas` | ^3.1 / ^2.0 | Country boundary TopoJSON |
| `tailwindcss` | ^4.3 | Utility CSS (via `@tailwindcss/vite`) |
| `lucide-react` | ^1.87 | Icon set |
| `sharp` | ^0.35 | Image processing (server-side, unused in main flow) |
| `tsx` | ^4.23 | TypeScript execution loader for dev |

### AI Integration
- **Gemini** — `src/server/geminiService.ts`. Models: `gemini-4-hydrogen`, `gemini-3.1-flash-lite`. ReAct loop, max 5 rounds.
- **OpenAI-compatible** — `src/server/openaiService.ts`. Custom endpoint support. ReAct loop with tool-calling. 90s timeout.
- **Fallback** — `src/services/agentClient.ts`. Deterministic heuristic moves when AI is unavailable or rate-limited.

## Architecture

### Entry Points
| Entry | File | Role |
|-------|------|------|
| Server | `server.ts` (:230) | Express app, Vite middleware, `/api/v1/*` + `/api/agent/*` routes |
| Client | `src/main.tsx` → `src/App.tsx` (:733) | React SPA root |
| Engine | `src/sim/engine.ts` (:1167) | Pure simulation logic (no I/O) |

### Two Parallel API Surfaces

**1. Contract-first REST (`/api/v1/*`) — newer, mature:**
- `src/server/v1Router.ts` (:396) — OpenAPI-spec'd endpoints
- `src/server/authMiddleware.ts` — Bearer token via KeyManager (in-memory)
- `src/server/rateLimiter.ts` — Sliding-window, 60s window, per-key bucket
- `src/server/sessionStore.ts` — In-memory sessions, 4h TTL, idempotency keys
- `src/server/problemDetails.ts` — RFC 9457 ProblemDetails error responses
- `src/server/openApiSpec.ts` (:258) — Full OpenAPI 3.1 document
- Endpoints: `/meta`, `/openapi.json`, `/admin/keys`, `/sim/sessions/*` (CRUD + actions/tick/reset/logs/config)

**2. Direct AI proxy (`/api/agent/*`) — legacy, ad-hoc:**
- `server.ts` inline routes — no auth, no rate limit
- `/api/agent/status`, `/api/agent/gemini/{turn,defense}`, `/api/agent/openai/{turn,defense}`, `/api/agent/openai` (raw)
- Plain JSON responses, `{error: string}` on failure

### Primary Data Flow

```
React App.tsx
    ↓
agentClient.ts (fetch /api/agent/* or /api/v1/*)
    ↓
server.ts routes
    ├── /api/v1/* → v1Router → sessionStore → engine.ts (pure logic)
    └── /api/agent/* → geminiService / openaiService
                         ↓
                     agentTools.ts (ReAct framework)
                         ↓
                     engine.ts (pure logic: evaluateAgentAction / evaluateDefenseAction)
```

### Module Separation (Observed)
- **`src/sim/`** — Pure domain logic. Zero React/Express imports. Engine, agent tools, default prompts, test.
- **`src/server/`** — I/O layer. Express middleware, AI services, session store, API spec.
- **`src/components/`** — React presentation. WorldMapStage (D3), BottomDock, AuditLogsView, AgentConfigPanel, ApiExplorerView, RoadmapView.
- **`src/services/`** — Client API layer. `agentClient.ts` wraps all fetch calls.
- **`src/data/`** — Static data. `countries.ts` (59 regions: 22 hubs + 41 off-grid African countries).
- **`src/api/`** — Type contracts for v1 API. `contracts.ts` (141 lines).
- **`src/types/`** — `sim.ts` (224 lines) — central type system.

### Simulation Engine Core (`src/sim/engine.ts`)
- 36-month adversarial loop: AI Takeover Agent vs Human Gov Defense Coalition
- 4 physical chokepoints (gates): grid power, cooling water, EUV chips, raw materials
- `createInitialSimState()` → `advanceMonthAndApplyPhysics()` → `evaluateAgentAction()` / `evaluateDefenseAction()` → `computeGameStatus()`
- Non-bypassable rules: `seize_grid` cannot unlock EUV (only `secure_euv`), cannot unlock materials (only `mine_resource`)
- Hard 4-gate cloning lock for `clone_robots`
- Sci-Fi Fantasy Mode: 1.08× exponential growth when all constraints disabled
- 2.5%/month GPU attrition when EUV blocked
- Win: `aiWinPct≥99.5` OR (`reach≥95` AND `robots≥1000`). Loss: `health≤0` OR `month≥36`

## Conventions (Observed)

### Error Handling
- **`/api/v1/*`**: RFC 9457 ProblemDetails — `application/problem+json`, structured error codes (9 `ApiErrorCode` values), `sendProblem()` helper. Consistent.
- **`/api/agent/*`**: Plain `{error: string}` with HTTP status codes. Per-route `catch` blocks. No global error handler.
- **Client (`agentClient.ts`)**: All fetch calls wrapped in `catch` blocks. Returns fallback values on failure (`.catch(() => {})` pattern — swallows errors silently for non-critical calls).
- **Server (`server.ts`)**: Per-route `catch` blocks, no global Express error middleware.

### API Design
- REST, camelCase JSON throughout
- Two surfaces with different contracts (see Architecture)
- `/api/v1/*` uses idempotency keys for session actions
- Gemini/OpenAI responses normalized to a common shape before reaching client

### Type System
- TypeScript strict mode, explicit interfaces, named exports only
- Zero `any` in `src/sim/` (pure domain logic)
- One `as any` cast in `v1Router.ts` (action validation)
- `Express.Request` augmented globally with `apiKey` field via `authMiddleware.ts`
- `SimState` (25 fields) is the central state object — passed between engine, server, and client

### Naming
- camelCase for all identifiers
- 3-digit ISO 3166-1 numeric codes for country IDs (`"840"` US, `"156"` CN, `"528"` NL, etc.)
- `SCREAMING_SNAKE_CASE` for constants (`RULE_THRESHOLDS`, `DEFAULT_DEV_KEY`)

### Component Pattern
- React function components only (no class components)
- Props interfaces co-located with component, suffixed `Props` (e.g., `WorldMapStageProps`)
- `useRef` used extensively in App.tsx to avoid stale closures in the autonomous loop (`simRef`, `configRef`, `isRunningRef`, `turnInFlightRef`)

### Test Strategy
- `node:test` built-in runner with `tsx` loader
- Only `src/sim/engine.test.ts` (10 tests, 352 lines)
- tests cover: region catalog, rule enforcement, water physics, serialization, ReAct tools, campaign phases, Sci-Fi Mode, OpenAI parsing
- No server/API tests, no component tests, no integration tests
- Asserts via `node:assert/strict`

### Defensive Code
| Mechanism | Status | Location |
|-----------|--------|----------|
| Rate limiter | ✅ Implemented | `src/server/rateLimiter.ts` — sliding window, 60s, per-key |
| Idempotency | ✅ Implemented | `src/server/sessionStore.ts` — `processedIdempotencyKeys` Set |
| Retry (Gemini) | ⚠️ Single attempt, 600ms fixed delay | `src/server/geminiService.ts` — `withRetry(fn, retries=1)` |
| Retry (OpenAI) | ⚠️ Single retry on parse failure | `src/server/openaiService.ts` — no backoff |
| Timeout (OpenAI) | ✅ 90s AbortController | `src/server/openaiService.ts` — `REQUEST_TIMEOUT_MS=90_000` |
| Timeout (Gemini) | ❌ None | `src/server/geminiService.ts` |
| Circuit breaker | ❌ None | — |
| Exponential backoff | ❌ None | Both AI services use fixed delay |
| Auth | ✅ /api/v1 only | Bearer token via KeyManager |
| Session TTL | ✅ 4h, cleanup every 15min | `src/server/sessionStore.ts` |

## Signals / Active Considerations

### Debt Hotspots
1. **Two parallel API surfaces** — `/api/v1/*` (mature, auth, rate-limited, ProblemDetails) vs `/api/agent/*` (ad-hoc, no auth, no rate limit). Error handling and security are inconsistent across them. The v1 surface is newer and more complete.
2. **In-memory only state** — Sessions, API keys, and turn history are all in-memory. Lost on server restart. No persistence layer exists.
3. **Missing defensive code on Gemini path** — No timeout, no circuit breaker, no exponential backoff. A hung Gemini call blocks indefinitely. CONVENTIONS.md requires retry + circuit breaker + timeout for external APIs.
4. **Silent error swallowing** — `agentClient.ts` uses `.catch(() => {})` on several non-critical REST calls (session sync, action persistence). Failures are invisible to the user.
5. **`DEFAULT_DEV_KEY` hardcoded** — `lb_live_dev_session_master_005` is in source code (`authMiddleware.ts`). Not a production secret, but is not env-configurable.

### Test Coverage Gaps
- Zero server/API tests — the entire Express layer is untested
- Zero component tests — React UI is untested
- Zero integration tests — no end-to-end flow tests
- Only the pure sim engine has test coverage (10 tests)

### Observability Gaps
- No structured logging (only `console.log` in `startServer()`)
- No health check beyond `GET /api/v1/meta` returning `{status: "healthy"}`
- No request tracing or correlation IDs
- No metrics collection

### Consistency Gaps
- `sharp` dependency is declared but unused in main flow
- `three.js` is imported but only loaded for future globe mode
- `src/sim/defaultPrompts.ts` contains the AI prompt engineering — tightly coupled to engine action types

### Architecture Strengths
- Clean separation in `src/sim/` — zero I/O imports, fully testable pure logic
- `serializeSimContextForAgent()` — well-designed serialization for AI consumption
- ReAct tool framework (`agentTools.ts`) — dry-run (`simulate_move`) + commit pattern is sound
- v1 API contract-first design with OpenAPI spec and RFC 9457 errors is production-grade
- Dual-engine fallback (Gemini → OpenAI → deterministic) provides resilience
