import { COUNTRY_DATA, OFFGRID_AFRICA_IDS } from "../data/countries.js";
import { state } from "../sim/engine.js";

let worldFeatures = [];
let centroids = {};
let svg = null;
let gCountries = null;
let gArcs = null;
let gNodes = null;
let projection = null;
let pathGen = null;

export function getCountryColor(d) {
  const id = String(d.id).padStart(3, "0");
  const info = COUNTRY_DATA[id];

  if (state.layer === "takeover") {
    const st = state.statusMap[id];
    if (st === "base") return "#06b6d4"; // cyan
    if (st === "controlled") return "#ef4444"; // red fantasy takeover
    if (st === "stalled_grid") return "#334155"; // dark slate off-grid
    if (st === "stalled_water") return "#0284c7"; // blue water-locked
    if (st === "stalled_supply") return "#f59e0b"; // amber supply bottleneck
    if (OFFGRID_AFRICA_IDS.has(id) && state.rules.grid) return "#1e293b";
    return "#1e293b";
  }

  if (state.layer === "electricity") {
    if (!info) return OFFGRID_AFRICA_IDS.has(id) ? "#0f172a" : "#1e293b";
    if (info.twhYear >= 4000) return "#facc15";
    if (info.twhYear >= 1000) return "#eab308";
    if (info.twhYear >= 400) return "#ca8a04";
    return "#713f12";
  }

  if (state.layer === "water") {
    if (!info) return "#1e293b";
    if (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit")) return "#ef4444";
    if (info.waterStress.includes("High")) return "#f97316";
    if (info.waterStress.includes("Moderate")) return "#38bdf8";
    return "#0ea5e9";
  }

  if (state.layer === "euv") {
    if (id === "528" || id === "276") return "#a855f7"; // 100% EUV monopoly
    if (id === "158" || id === "410" || id === "392") return "#ec4899"; // Fabs / HBM
    if (id === "840" || id === "156") return "#06b6d4"; // Compute bases
    return "#1e293b";
  }

  if (state.layer === "materials") {
    if (!info) return "#1e293b";
    if (info.ironMt >= 250 || info.copperMt >= 2.5 || info.goldT >= 250) return "#f59e0b";
    if (info.plasticShare && info.plasticShare.includes("Top 3")) return "#10b981";
    return "#475569";
  }

  return "#1e293b";
}

export function updateLegend() {
  const el = document.getElementById("mapLegend");
  const banner = document.getElementById("mapBanner");
  if (!el || !banner) return;

  const legends = {
    takeover: {
      title: "Layer: AI Takeover Status (Click any highlighted country for hard metrics)",
      items: [
        ["#06b6d4", "AI Base (US/CN)"],
        ["#f59e0b", "EUV/Raw Material Chokepoint"],
        ["#0284c7", "Water-Throttled"],
        ["#334155", "Off-Grid / Blocked"],
        ["#ef4444", "Fantasy Takeover"]
      ]
    },
    electricity: {
      title: "Layer: Annual Electricity Generation (TWh/yr, Ember 2025)",
      items: [
        ["#facc15", "4,000+ TWh"],
        ["#eab308", "1,000+ TWh"],
        ["#ca8a04", "400+ TWh"],
        ["#0f172a", "Off-Grid Deficit (~600M)"]
      ]
    },
    water: {
      title: "Layer: Freshwater Cooling & Thermal Constraints (Li et al.)",
      items: [
        ["#ef4444", "Extreme Stress / Deficit"],
        ["#f97316", "High Stress"],
        ["#38bdf8", "Moderate"],
        ["#0ea5e9", "Adequate"]
      ]
    },
    euv: {
      title: "Layer: Semiconductor & EUV Lithography Chokepoints (CES 2026)",
      items: [
        ["#a855f7", "100% EUV Monopoly (NL/DE)"],
        ["#ec4899", "Fabs & HBM (TW/KR/JP)"],
        ["#06b6d4", "AI Compute Bases"]
      ]
    },
    materials: {
      title: "Layer: Raw Materials for Robot/Factory Cloning (USGS 2026)",
      items: [
        ["#f59e0b", "Major Iron/Copper/Gold Hub"],
        ["#10b981", "Top 3 Plastics Hub"]
      ]
    }
  };

  const cfg = legends[state.layer] || legends.takeover;
  banner.textContent = cfg.title;
  el.innerHTML = cfg.items
    .map(
      ([c, lbl]) =>
        `<span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm inline-block" style="background:${c}"></span>${lbl}</span>`
    )
    .join("");
}

function formatCountrySimStatus(id) {
  const st = state.statusMap[id];
  const def = state.defendedNodes?.[id];
  const statusLabel =
    st === "base"
      ? "AI Base"
      : st === "controlled"
        ? "AI Controlled"
        : st === "stalled_grid"
          ? "Blocked: Grid"
          : st === "stalled_water"
            ? "Blocked: Water"
            : st === "stalled_supply"
              ? "Blocked: EUV/Supply"
              : OFFGRID_AFRICA_IDS.has(id) && state.rules.grid
                ? "Off-Grid"
                : "Open";
  return def ? `${statusLabel} · Defended (${def.type})` : statusLabel;
}

export function updateInspector() {
  const info = COUNTRY_DATA[state.selectedId];
  const titleEl = document.getElementById("inspTitle");
  const badgeEl = document.getElementById("inspBadge");
  const descEl = document.getElementById("inspDesc");
  const metricsEl = document.getElementById("inspMetrics");
  if (!titleEl || !badgeEl || !descEl || !metricsEl) return;

  const liveStatus = formatCountrySimStatus(state.selectedId);
  const def = state.defendedNodes?.[state.selectedId];

  if (!info) {
    titleEl.textContent = "Region Without Major AI/Mineral Hub";
    badgeEl.textContent = liveStatus;
    descEl.textContent = def
      ? `${def.reason} Lacks hyperscale data centers, EUV fabs, or primary grid capacity.`
      : "Lacks hyperscale data centers, EUV fabs, or primary grid capacity required for autonomous AI expansion.";
    metricsEl.innerHTML = "";
    return;
  }

  titleEl.textContent = info.name;
  badgeEl.textContent = `${info.role} · ${liveStatus}`;
  descEl.textContent = def ? `${info.takeoverNote} [Defense: ${def.reason}]` : info.takeoverNote;
  const twhMo = (info.twhYear / 12).toFixed(1);
  metricsEl.innerHTML = `
    <div class="bg-slate-950 border border-slate-800 rounded p-2"><div class="text-[10px] text-slate-400">Electricity</div><div class="font-bold text-yellow-300">${info.twhYear.toLocaleString()} TWh/yr <span class="text-slate-400 font-normal">(${twhMo}/mo)</span></div></div>
    <div class="bg-slate-950 border border-slate-800 rounded p-2"><div class="text-[10px] text-slate-400">Data Centers</div><div class="font-bold text-cyan-400">${info.dcGw} GW</div></div>
    <div class="bg-slate-950 border border-slate-800 rounded p-2"><div class="text-[10px] text-slate-400">Water Stress</div><div class="font-bold text-sky-400">${info.waterStress}</div></div>
    <div class="bg-slate-950 border border-slate-800 rounded p-2"><div class="text-[10px] text-slate-400">Iron Ore / Copper</div><div class="font-bold text-amber-300">${info.ironMt} Mt / ${info.copperMt} Mt</div></div>
    <div class="bg-slate-950 border border-slate-800 rounded p-2"><div class="text-[10px] text-slate-400">Gold / Plastics</div><div class="font-bold text-emerald-300">${info.goldT} t / ${info.plasticShare}</div></div>
    <div class="bg-slate-950 border border-slate-800 rounded p-2"><div class="text-[10px] text-slate-400">EUV / Chips</div><div class="font-semibold text-violet-300 truncate" title="${info.euv}">${info.euv}</div></div>
  `;
}

export function drawSupplyArcs() {
  if (!gArcs || !gNodes) return;
  gArcs.selectAll("*").remove();
  gNodes.selectAll("*").remove();

  const bases = [];
  if ((state.base === "both" || state.base === "us") && centroids["840"]) {
    bases.push({ id: "840", pt: centroids["840"] });
  }
  if ((state.base === "both" || state.base === "cn") && centroids["156"]) {
    bases.push({ id: "156", pt: centroids["156"] });
  }

  // Key dependency hubs -> bases
  const depIds = ["528", "276", "158", "036", "076", "152", "180", "682"];
  depIds.forEach((depId) => {
    const src = centroids[depId];
    if (!src) return;
    bases.forEach((b) => {
      const blocked =
        Boolean(state.defendedNodes?.[depId]) ||
        (state.rules.euv && (depId === "528" || depId === "276" || depId === "158")) ||
        (state.rules.materials &&
          (depId === "036" || depId === "076" || depId === "152" || depId === "180" || depId === "682"));
      gArcs
        .append("line")
        .attr("x1", src[0])
        .attr("y1", src[1])
        .attr("x2", b.pt[0])
        .attr("y2", b.pt[1])
        .attr("stroke", blocked && state.month >= 1 ? "#f43f5e" : "#38bdf8")
        .attr("stroke-width", 1.1)
        .attr("stroke-dasharray", blocked && state.month >= 1 ? "3,3" : "none")
        .attr("opacity", 0.45);
    });
  });

  // Live AI Agent tactical arc from base to latest target
  if (state.lastAgentMove && centroids[state.lastAgentMove.toId]) {
    const fromPt = centroids[state.lastAgentMove.fromId] || bases[0]?.pt;
    const toPt = centroids[state.lastAgentMove.toId];
    if (fromPt && toPt && state.lastAgentMove.fromId !== state.lastAgentMove.toId) {
      gArcs
        .append("line")
        .attr("x1", fromPt[0])
        .attr("y1", fromPt[1])
        .attr("x2", toPt[0])
        .attr("y2", toPt[1])
        .attr("stroke", state.lastAgentMove.succeeded ? "#10b981" : "#fb7185")
        .attr("stroke-width", 2.2)
        .attr("stroke-dasharray", state.lastAgentMove.succeeded ? "none" : "5,3")
        .attr("opacity", 0.9);
    }
  }

  // Base pulse rings
  bases.forEach((b) => {
    gNodes
      .append("circle")
      .attr("cx", b.pt[0])
      .attr("cy", b.pt[1])
      .attr("r", 6)
      .attr("fill", "none")
      .attr("stroke", "#22d3ee")
      .attr("stroke-width", 1.5)
      .attr("class", "pulse-ring");
    gNodes
      .append("circle")
      .attr("cx", b.pt[0])
      .attr("cy", b.pt[1])
      .attr("r", 4.5)
      .attr("fill", "#06b6d4")
      .attr("stroke", "#ffffff")
      .attr("stroke-width", 1);
  });

  // Defense shield rings
  Object.keys(state.defendedNodes || {}).forEach((defId) => {
    const pt = centroids[defId];
    if (!pt) return;
    gNodes
      .append("circle")
      .attr("cx", pt[0])
      .attr("cy", pt[1])
      .attr("r", 6.5)
      .attr("fill", "none")
      .attr("stroke", "#fb7185")
      .attr("stroke-width", 1.4)
      .attr("stroke-dasharray", "2,2");
  });

  // Hub dots
  Object.keys(COUNTRY_DATA).forEach((id) => {
    if (id === "840" || id === "156") return;
    const pt = centroids[id];
    if (!pt) return;
    const st = state.statusMap[id];
    const dotColor =
      id === state.selectedId
        ? "#ffffff"
        : st === "controlled"
          ? "#10b981"
          : "#f59e0b";
    gNodes
      .append("circle")
      .attr("cx", pt[0])
      .attr("cy", pt[1])
      .attr("r", 3)
      .attr("fill", dotColor)
      .attr("stroke", "#0f172a")
      .attr("stroke-width", 0.8)
      .style("cursor", "pointer")
      .on("click", () => {
        state.selectedId = id;
        updateInspector();
        drawSupplyArcs();
      });
  });
}

export function renderMap() {
  if (!gCountries) return;
  gCountries.selectAll("path.country-path").attr("fill", getCountryColor);
  drawSupplyArcs();
}

export async function initMap(onReady) {
  const d3 = globalThis.d3;
  const topojson = globalThis.topojson;
  const container = document.getElementById("mapContainer");
  if (!container || !d3 || !topojson) {
    const lm = document.getElementById("mapLoading");
    if (lm) lm.textContent = "Map library unavailable (check CDN connectivity).";
    if (onReady) onReady();
    return;
  }

  const width = container.clientWidth || 820;
  const height = container.clientHeight || 440;

  svg = d3
    .select("#mapContainer")
    .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("class", "w-full h-full");

  projection = d3.geoNaturalEarth1().scale(width / 5.4).translate([width / 2, height / 1.9]);
  pathGen = d3.geoPath().projection(projection);

  gCountries = svg.append("g");
  gArcs = svg.append("g");
  gNodes = svg.append("g");

  try {
    const world = await d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json");
    const lm = document.getElementById("mapLoading");
    if (lm) lm.remove();

    worldFeatures = topojson.feature(world, world.objects.countries).features;
    centroids = {};

    worldFeatures.forEach((f) => {
      const id = String(f.id).padStart(3, "0");
      const c = pathGen.centroid(f);
      if (c && !Number.isNaN(c[0]) && !Number.isNaN(c[1])) {
        centroids[id] = c;
      }
    });

    gCountries
      .selectAll("path")
      .data(worldFeatures)
      .enter()
      .append("path")
      .attr("d", pathGen)
      .attr("class", "country-path")
      .attr("stroke", "#0f172a")
      .attr("stroke-width", 0.5)
      .attr("fill", getCountryColor)
      .on("click", (_ev, d) => {
        state.selectedId = String(d.id).padStart(3, "0");
        updateInspector();
        drawSupplyArcs();
      });
  } catch {
    const lm = document.getElementById("mapLoading");
    if (lm) lm.remove();
    gCountries
      .append("path")
      .datum(d3.geoGraticule10())
      .attr("d", pathGen)
      .attr("fill", "none")
      .attr("stroke", "#1e293b")
      .attr("stroke-width", 0.6);
  } finally {
    if (onReady) onReady();
  }
}
