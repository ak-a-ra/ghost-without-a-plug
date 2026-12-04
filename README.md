# Logic Breach 005 — AI Global Takeover vs. Physical Infrastructure 2D Simulator

An interactive, browser-native 2D map simulator and AI agent sandbox testing whether an autonomous AI originating in US and China data centers can take over global electrical grids, bypass semiconductor bottlenecks, or self-replicate robot factories when real-world physical infrastructure limits apply.

## The Logic Breach 005 Experiment

Science-fiction takeover scenarios typically assume unlimited energy, frictionless hardware cloning, and ubiquitous grid connectivity. Logic Breach 005 tests that assumption against four physical chokepoints across a 36-month timeline:

1. **Electricity & Off-Grid Limits** — Expansion stalls in regions without grid or hyperscale data-center foundations (for example, Sub-Saharan Africa's ~600M off-grid population deficit).
2. **Freshwater Cooling Limits** — Hyperscale clusters trigger thermal throttling when cooling water draw exceeds sustainable local freshwater supply.
3. **EUV & Chip Fabrication Chokepoints** — Leading-edge AI chip production depends on single-source supply chains centered on ASML (Netherlands) and Carl Zeiss SMT / Trumpf (Germany), alongside foundries and HBM packaging in Taiwan, South Korea, and Japan.
4. **Raw Materials (Iron, Copper, Gold, Plastics)** — Autonomous robot and factory cloning halts when mining and petrochemical supply chains (Australia, Brazil, Chile, DR Congo, Peru, Saudi Arabia) are severed.

Toggle **Try Sci-Fi Fantasy Mode** (or uncheck all four rules) to compare real-world physics against an unconstrained exponential takeover, and use the **AI Takeover Agent vs. Human Gov Defense** loop to test live prompts across the **2D Map Simulator** and **AI Audit Logs** tabs.

## Project Structure

```text
.
├── index.html                  # Clean HTML shell (Tailwind, D3 v7, TopoJSON CDNs + ES module entry)
├── src/
│   ├── main.js                 # DOM event wiring, tab switching, simulation & agent loop bootstrap
│   ├── styles/
│   │   └── main.css            # Custom animations, map hover states, and scrollbar styling
│   ├── data/
│   │   └── countries.js        # COUNTRY_DATA, OFFGRID_AFRICA_IDS, and AGENT_TARGETS
│   ├── sim/
│   │   └── engine.js           # Simulation state, initState(), stepMonth(), constraints, Fantasy Mode
│   ├── ui/
│   │   ├── map.js              # D3 + TopoJSON world map, supply-chain arcs, legend, inspector
│   │   └── logs.js             # Live feed, AI Audit Logs table, filters, Markdown export, Clear Logs
│   └── api/
│       └── agentClient.js      # Built-in Strategic AI, Public HTTPS /v1, and Local OpenAI /v1 client
└── README.md
```

## Grounded Data Sources

| Domain | Source | Metrics Used in Simulator |
|---|---|---|
| Electricity Generation (TWh/yr) | Ember 2025 | Country-level annual grid output (China, US, India, Russia, Japan, Brazil, Canada, France, Germany, etc.) |
| Data Centers & Off-Grid Deficit | IEA & World Bank | US (53.7 GW) & China (31.9 GW) starting compute bases; ~600M off-grid deficit across Sub-Saharan Africa |
| Freshwater Cooling Demand | Li et al. (`arXiv:2304.03271`) | AI training/inference water draw and projected 4.2–6.6B m³/yr cooling demand |
| EUV Lithography & Optics | CES Intelligence 2026 | ASML (Netherlands, 100% EUV systems), Carl Zeiss SMT & Trumpf (Germany, 100% EUV optics/lasers) |
| Iron Ore, Copper, Gold | USGS Mineral Commodity Summaries 2026 | Primary output for Australia, Brazil, Chile, DR Congo, Peru, China, Russia, US, Canada, Ghana, Mexico, etc. |
| Plastics & Petrochemicals | Zero Carbon Analytics 2025 | Top global plastic producers and feedstock hubs (China, US, Saudi Arabia, Germany) |
| Map Geometry | `world-atlas@2/countries-110m.json` | ISO 3166-1 numeric country polygons rendered with D3 v7 and TopoJSON Client v3 |

## Running Locally

Because the app uses native browser ES modules (`<script type="module">`) with no build step, serve the repository over HTTP (opening `index.html` via `file://` blocks ES module imports in browsers):

```bash
python3 -m http.server 8080
```

Then open:

```text
http://localhost:8080
```

### Connecting a Local OpenAI-Compatible Endpoint (`http://localhost:20128/v1`)

1. Start your local OpenAI-compatible server or router (such as `9router` or another local `/v1/chat/completions` proxy) listening on `http://localhost:20128/v1` with CORS enabled (`Access-Control-Allow-Origin: *` or `http://localhost:8080`).
2. Serve this simulator locally at `http://localhost:8080` using `python3 -m http.server 8080` (or `npx vite`).
3. In the **AI Takeover Agent vs. Human Gov Defense** panel:
   - Set **Engine Mode** to `Local OpenAI API (localhost)`.
   - Confirm **Endpoint (/v1)** is `http://localhost:20128/v1`.
   - Select a model (or choose `Custom model ID...` to enter any model name).
   - Leave **API Key** blank if your local server does not require one, or enter your token in memory.
   - Click **Run 1 AI Turn** or **Start AI Agent**.
4. If the local server is offline, returns an HTTP error, or blocks browser CORS preflight requests, the agent feed and **AI Audit Logs** tab record a clear diagnostic notice and automatically fall back to the **Built-in Strategic AI**.

> **Note on HTTPS pages:** When hosted on `https://` (such as GitHub Pages), browsers restrict requests to `http://` local endpoints via mixed-content and CORS rules. Use `python3 -m http.server 8080` locally when testing `http://localhost:20128/v1`.

## GitHub Pages Deployment

No build step, bundler, or `npm install` is required:

1. Push the repository to GitHub.
2. Open **Settings -> Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, choose your main branch and `/ (root)`, and click **Save**.
4. GitHub Pages will serve `index.html` and all relative `src/` ES modules directly from `/`.
