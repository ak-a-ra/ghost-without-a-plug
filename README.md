<h1 align="center">Logic Breach 005</h1>

<p align="center">An interactive 2D world map simulator and AI agent sandbox testing whether an autonomous AI originating in US and China data centers can achieve global control when real-world electricity, water, EUV lithography, and raw-material limits apply.</p>

## Highlights

| Highlight | Why it matters |
|---|---|
| Four physical chokepoints | Models grid headroom, freshwater cooling budgets, ASML/Zeiss EUV lithography dependencies, and mineral/petrochemical supply chains across a 36-month timeline. |
| Sci-Fi Fantasy comparison | Lets you disable individual physics rules or toggle Fantasy Mode to compare constrained physical limits against unconstrained exponential takeover. |
| Adversarial AI vs. Defense loop | Pairs an AI Takeover Agent against a Human Gov Defense Coalition that can trip breakers, cut EUV exports, revoke water permits, and impose mineral embargoes. |
| Five-layer 2D world map | Renders Takeover Status, Electricity, Water, EUV & Chips, and Materials layers with D3, TopoJSON, pan/zoom controls, and floating HUD panels. |
| Server-proxied AI engines | Connects to Gemini models with configurable Thinking Mode or custom OpenAI-compatible `/v1` endpoints while keeping API keys on the server. |
| Exportable audit transcript | Captures turn-by-turn decisions, compute/reach telemetry, and physical outcomes with category filters and Markdown export. |

## Architecture

```text
┌───────────────────────┐        HTTP / JSON         ┌───────────────────────────┐
│   React + D3 Client   │───────────────────────────▶│   Express + Vite Server   │
│  (2D Map, HUD, Dock)  │◀───────────────────────────│     (server.ts :3000)     │
└───────────────────────┘                            └─────────────┬─────────────┘
            │                                                      │
            │ Local Simulation Loop                                ├────▶ Gemini API (/api/agent/gemini/*)
            ▼                                                      │
┌───────────────────────┐                                          └────▶ OpenAI Proxy (/api/agent/openai)
│   Physics & 4-Gate    │
│  Engine (36 Months)   │
└───────────────────────┘
```

## Quick Install

Install Node.js dependencies from the repository root (requires Node.js and npm):

```bash
npm install
```

## Quick Start

1. Optional: copy `.env.example` to `.env` and set `GEMINI_API_KEY` if you want to run the server-side Gemini agent engine:

```bash
cp .env.example .env
```

2. Start the full-stack development server on port `3000`:

```bash
npm run dev
```

3. Open `http://localhost:3000` in your browser, select a starting data-center base and physics rules on the map HUD, and click **Start AI** or **1 Turn** to run the 36-month simulation. Use the top-bar menu button to switch between **2D Map Simulator**, **Setting**, and **AI Audit Logs**.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Starts `server.ts` via `tsx` with Express API routes and Vite middleware on port `3000`. |
| `npm run lint` | Runs TypeScript type-checking (`tsc --noEmit`). |
| `npm run build` | Builds the production Vite client bundle into `dist/`. |
| `npm start` | Runs `server.ts` via Node.js to serve `dist/` and `/api/agent/*` endpoints. |

## Configuration and Integrations

### Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | Optional | Enables server-side Gemini turns on `/api/agent/gemini/turn` and `/api/agent/gemini/defense`. |
| `PORT` | Optional | Overrides the default HTTP listen port (`3000`). |
| `NODE_ENV` | Optional | Set to `production` to serve static files from `dist/` after `npm run build`. |

### AI Engine Options (`Setting` View)

- **Gemini (Server Proxy)**: Supports `gemini-4-hydrogen` and `gemini-3.1-flash-lite` with configurable Thinking Mode (`none`, `low`, `mid`, `high`) and per-minute API rate limiting (`1`–`240` RPM).
- **Custom OpenAI-Compatible (`/v1`)**: Proxies `/chat/completions` requests through `POST /api/agent/openai` so local or hosted `/v1` endpoints work without browser CORS failures.
- **Human Gov Defense Fallback**: When defense is enabled and no Gemini key or custom endpoint is active, the client falls back to a deterministic defensive strategy while logging diagnostics in **AI Audit Logs**.

### Workspace Navigation

- **Header Menu**: A single clickable menu button (`2D Map Simulator`, `Setting`, `AI Audit Logs (N)`) works across desktop and mobile viewports and dismisses on selection, outside click, or `Escape`.
- **Theme Switch**: Toggles Light and Dark palettes persisted under `localStorage` key `lb005_theme`.
- **Bottom Dock**: Inspects per-country headroom and water budgets (**Country Inspector**), the **4-Gate Cloning & Decay** status, and live **Action Feed & Event Log** entries.

## Data Sources

| Domain | Source | Metrics Used in Simulator |
|---|---|---|
| Electricity Generation (TWh/yr) | Ember 2025 | Country-level annual grid output |
| Data Centers & Off-Grid Deficit | IEA & World Bank | Starting US (53.7 GW) & China (31.9 GW) compute bases; ~600M Sub-Saharan off-grid deficit |
| Freshwater Cooling Demand | Li et al. (`arXiv:2304.03271`) | AI training/inference cooling water budgets and throttling thresholds |
| EUV Lithography & Optics | CES Intelligence 2026 | Single-source EUV systems (ASML, Netherlands) and optics/lasers (Carl Zeiss SMT / Trumpf, Germany) |
| Iron Ore, Copper, Gold | USGS Mineral Commodity Summaries 2026 | Primary mineral production hubs for hardware and robotics |
| Plastics & Petrochemicals | Zero Carbon Analytics 2025 | Global petrochemical and plastics supply nodes |
| Map Geometry | `world-atlas@2/countries-110m.json` | ISO 3166-1 numeric country polygons rendered via `d3` and `topojson-client` |

## Roadmap

Planned additions for future releases (not yet implemented in application code):

- **Military Fight & Kinetic Escalation**: Add direct kinetic engagements between Human Coalition armed forces and AI-controlled autonomous units—covering physical data-center raids, drone/missile strikes on cloned robot factories, substation/EMP denial, collateral damage to grids, cooling infrastructure, and chip fabs, plus supply-convoy interdiction across contested regions.
- **Unknown / Neutral Cause Events**: Add an independent, unattributed neutral event source alongside the AI Takeover Agent and Human Gov Defense—modeling exogenous shocks such as heatwave-driven cooling water shortages, grid transformer failures, subsea cable faults, mining disruptions, or neutral policy shifts that affect both sides unpredictably.
- **Attribution Uncertainty in Logs**: Surface unattributed vs. attributed causes in the Action Feed and AI Audit Logs so neither faction immediately knows whether an outage was caused by sabotage, hardware decay, or a neutral world event.
- **Seeded Replay Presets**: Save and replay 36-month simulation seeds with configurable frequency for neutral/unknown cause events.
