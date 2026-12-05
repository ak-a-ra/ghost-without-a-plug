import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { feature } from "topojson-client";
import { ChevronDown, ChevronUp, Play, Square, StepForward } from "lucide-react";
import worldAtlas from "world-atlas/countries-110m.json";
import { COUNTRY_DATA, OFFGRID_AFRICA_IDS, getRegionMetadata } from "../data/countries.ts";
import { areConstraintsActive } from "../sim/engine.ts";
import type {
  AgentSettingsConfig,
  BaseId,
  MapLayer,
  RulesConfig,
  SimState,
} from "../types/sim.ts";

interface WorldMapStageProps {
  sim: SimState;
  theme: "light" | "dark";
  config: AgentSettingsConfig;
  isRunning: boolean;
  turnInFlight: boolean;
  callsLastMin: number;
  rateLimitWaitSec: number;
  onSelectCountry: (id: string) => void;
  onBaseChange: (base: BaseId) => void;
  onRuleChange: (key: keyof RulesConfig, enabled: boolean) => void;
  onToggleFantasy: () => void;
  onLayerChange: (layer: MapLayer) => void;
  onStartStop: () => void;
  onStepTurn: () => void;
  onToggleSpeed: () => void;
}

interface CountryFeature {
  type: "Feature";
  id?: string | number;
  geometry: d3.GeoPermissibleObjects;
  properties: Record<string, unknown>;
}

/* Health-bar sprite geometry: frame and fill are both 300x24 canvases; the
   fill's solid region is inset 4px, so its alpha mask carves the rounded
   inner bar out of any background color. Widths grow from x=0 but stay
   invisible until the mask's solid region begins (~1.34%). */
const fillMaskStyle: React.CSSProperties = {
  WebkitMaskImage: "url('/assets/ui/bars/bar-fill.png')",
  maskImage: "url('/assets/ui/bars/bar-fill.png')",
  WebkitMaskSize: "100% 100%",
  maskSize: "100% 100%",
  WebkitMaskRepeat: "no-repeat",
  maskRepeat: "no-repeat",
};

const BAR_FRAME_SRC = "/assets/ui/bars/bar-frame.png";

const LAYER_LEGENDS: Record<MapLayer, { short: string; items: Array<[string, string]> }> = {
  takeover: {
    short: "Takeover",
    items: [
      ["#06b6d4", "AI Base"],
      ["#f59e0b", "EUV/Supply"],
      ["#0284c7", "Water Cap"],
      ["#475569", "Off-Grid"],
      ["#ef4444", "Controlled"],
    ],
  },
  electricity: {
    short: "Electricity",
    items: [
      ["#facc15", "4,000+ TWh"],
      ["#eab308", "1,000+ TWh"],
      ["#ca8a04", "400+ TWh"],
      ["#334155", "Off-Grid"],
    ],
  },
  water: {
    short: "Water",
    items: [
      ["#ef4444", "Extreme"],
      ["#f97316", "High"],
      ["#38bdf8", "Moderate"],
      ["#0ea5e9", "Adequate"],
    ],
  },
  euv: {
    short: "EUV & Chips",
    items: [
      ["#a855f7", "100% EUV (NL/DE)"],
      ["#ec4899", "Fabs (TW/KR/JP)"],
      ["#06b6d4", "AI Bases"],
    ],
  },
  materials: {
    short: "Raw Materials",
    items: [
      ["#f59e0b", "Fe / Cu / Au Hub"],
      ["#10b981", "Top 3 Plastics"],
    ],
  },
};

const BASE_OPTIONS: Array<{ id: BaseId; label: string }> = [
  { id: "both", label: "US + CN" },
  { id: "us", label: "US Only" },
  { id: "cn", label: "China Only" },
];

const LAYER_OPTIONS: Array<{ id: MapLayer; label: string }> = [
  { id: "takeover", label: "Takeover" },
  { id: "electricity", label: "Electricity" },
  { id: "water", label: "Water" },
  { id: "euv", label: "EUV & Chips" },
  { id: "materials", label: "Materials" },
];

function getCountryColor(
  idRaw: string | number | undefined,
  sim: SimState,
  theme: "light" | "dark"
): string {
  const id = String(idRaw ?? "").padStart(3, "0");
  const info = getRegionMetadata(id);
  const neutralLand = theme === "light" ? "#cbd5e1" : "#1e293b";
  const offgridLand = theme === "light" ? "#94a3b8" : "#0f172a";

  if (sim.layer === "takeover") {
    const st = sim.statusMap[id];
    if (st === "base") return "#06b6d4";
    if (st === "controlled") return "#ef4444";
    if (st === "stalled_grid") return "#475569";
    if (st === "stalled_water") return "#0284c7";
    if (st === "stalled_supply") return "#f59e0b";
    if (OFFGRID_AFRICA_IDS.has(id) && sim.rules.grid) return neutralLand;
    return neutralLand;
  }

  if (sim.layer === "electricity") {
    if (!info) return neutralLand;
    if (OFFGRID_AFRICA_IDS.has(id) && !COUNTRY_DATA[id]) return offgridLand;
    if (info.twhYear >= 4000) return "#facc15";
    if (info.twhYear >= 1000) return "#eab308";
    if (info.twhYear >= 400) return "#ca8a04";
    return "#713f12";
  }

  if (sim.layer === "water") {
    if (!info) return neutralLand;
    if (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit")) return "#ef4444";
    if (info.waterStress.includes("High")) return "#f97316";
    if (info.waterStress.includes("Moderate")) return "#38bdf8";
    return "#0ea5e9";
  }

  if (sim.layer === "euv") {
    if (id === "528" || id === "276") return "#a855f7";
    if (id === "158" || id === "410" || id === "392") return "#ec4899";
    if (id === "840" || id === "156") return "#06b6d4";
    return neutralLand;
  }

  if (sim.layer === "materials") {
    if (!info) return neutralLand;
    if (info.ironMt >= 250 || info.copperMt >= 2.5 || info.goldT >= 250) return "#f59e0b";
    if (
      info.plasticShare &&
      (info.plasticShare.includes("Top 3") ||
        info.plasticShare.includes("#1") ||
        info.plasticShare.includes("Major"))
    ) {
      return "#10b981";
    }
    return theme === "light" ? "#64748b" : "#475569";
  }

  return neutralLand;
}

export const WorldMapStage: React.FC<WorldMapStageProps> = ({
  sim,
  theme,
  config,
  isRunning,
  turnInFlight,
  callsLastMin,
  rateLimitWaitSec,
  onSelectCountry,
  onBaseChange,
  onRuleChange,
  onToggleFantasy,
  onLayerChange,
  onStartStop,
  onStepTurn,
  onToggleSpeed,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 1120,
    height: 540,
  });
  const [rulesOpen, setRulesOpen] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const width = Math.max(320, Math.round(rect.width));
      const height = Math.max(320, Math.round(rect.height));
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const worldFeatures = useMemo<CountryFeature[]>(() => {
    const topology = worldAtlas as unknown as {
      type: "Topology";
      objects: { countries: unknown };
    };
    const geo = feature(topology as never, topology.objects.countries as never) as unknown as {
      features?: CountryFeature[];
    };
    return Array.isArray(geo?.features) ? geo.features : [];
  }, []);

  const { pathGen, graticulePath, centroids } = useMemo(() => {
    const projection = d3
      .geoNaturalEarth1()
      .scale(size.width / 5.5)
      .translate([size.width / 2, size.height / 1.92]);
    const generator = d3.geoPath().projection(projection);
    const mapCentroids: Record<string, [number, number]> = {};

    for (const f of worldFeatures) {
      const id = String(f.id ?? "").padStart(3, "0");
      const c = generator.centroid(f.geometry as d3.GeoPermissibleObjects);
      if (c && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
        mapCentroids[id] = [c[0], c[1]];
      }
    }

    const grat = generator(d3.geoGraticule10()) ?? "";
    return { pathGen: generator, graticulePath: grat, centroids: mapCentroids };
  }, [size.width, size.height, worldFeatures]);

  const bases = useMemo(() => {
    const list: Array<{ id: string; pt: [number, number] }> = [];
    if ((sim.base === "both" || sim.base === "us") && centroids["840"]) {
      list.push({ id: "840", pt: centroids["840"] });
    }
    if ((sim.base === "both" || sim.base === "cn") && centroids["156"]) {
      list.push({ id: "156", pt: centroids["156"] });
    }
    return list;
  }, [sim.base, centroids]);

  const anyConstraint = areConstraintsActive(sim.rules);
  const activeRuleCount = [sim.rules.grid, sim.rules.water, sim.rules.euv, sim.rules.materials].filter(
    Boolean
  ).length;
  const depIds = ["528", "276", "158", "036", "076", "152", "180", "682"];
  const legendCfg = LAYER_LEGENDS[sim.layer];

  const handleMouseMove = (id: string, e: React.MouseEvent<SVGElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHoverInfo({
      id,
      x: Math.min(rect.width - 230, Math.max(12, e.clientX - rect.left + 14)),
      y: Math.min(rect.height - 110, Math.max(12, e.clientY - rect.top - 10)),
    });
  };

  const hoveredCountry = hoverInfo ? getRegionMetadata(hoverInfo.id) : undefined;
  const gs = sim.gameStatus;
  const phaseBadgeClass =
    gs.outcome === "won"
      ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
      : gs.outcome === "game_over"
        ? "bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40"
        : gs.phase === "atk_def"
          ? "bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40"
          : gs.phase === "strategy_plan"
            ? "bg-violet-500/20 text-violet-700 dark:text-violet-300 border-violet-500/40"
            : "bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border-cyan-500/40";
  const healthBarClass =
    gs.aiHealthPct > 60
      ? "bg-emerald-500"
      : gs.aiHealthPct > 30
        ? "bg-amber-500"
        : "bg-rose-500";
  const totalDuel = Math.max(1, gs.aiWinPct + gs.aiLossPct);
  const winSharePct = Math.round((gs.aiWinPct / totalDuel) * 100);

  return (
    <section className="relative w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Top Floating / Responsive HUD Row */}
      <div className="lg:absolute lg:top-3 lg:left-3 lg:right-3 lg:z-20 lg:pointer-events-none flex flex-col lg:flex-row lg:items-start lg:justify-between gap-2.5 p-2.5 lg:p-0 border-b lg:border-b-0 border-slate-200 dark:border-slate-800 bg-slate-50/90 lg:bg-transparent dark:bg-slate-950/60 lg:dark:bg-transparent">
        {/* Top-Left HUD: Health/Win-Loss Bar + Base & Physical Rules */}
        <div className="lg:pointer-events-auto lg:w-[305px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white/92 dark:bg-slate-900/90 backdrop-blur-md p-2.5 space-y-2">
          {/* Real-Time Health & Win/Loss Status Bar */}
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${phaseBadgeClass}`}>
                {gs.phaseLabel}
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                <img src="/assets/ui/icons/icons/heart.png" alt="" className="h-3.5 w-3.5" />
                HP {gs.aiHealthPct.toFixed(0)}%
              </span>
            </div>

            {/* % Win vs % Loss Bar */}
            <div>
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums mb-0.5">
                <span className="font-semibold text-cyan-700 dark:text-cyan-400">
                  AI Win {gs.aiWinPct.toFixed(1)}%
                </span>
                <span className="font-semibold text-rose-600 dark:text-rose-400">
                  Loss {gs.aiLossPct.toFixed(1)}%
                </span>
              </div>
              <div className="relative w-full" style={{ aspectRatio: "300 / 24" }}>
                <div className="absolute inset-0 bg-rose-500/80" style={fillMaskStyle} />
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-cyan-500 to-emerald-500 transition-all duration-300"
                  style={{ width: `calc(1.34% + ${winSharePct} * 0.9733%)`, ...fillMaskStyle }}
                  title={`AI Win ${gs.aiWinPct.toFixed(1)}% vs Loss Pressure ${gs.aiLossPct.toFixed(1)}%`}
                />
                <img
                  src={BAR_FRAME_SRC}
                  alt=""
                  className="pointer-events-none absolute inset-0 h-full w-full"
                />
              </div>
            </div>

            {/* AI Core Health Bar */}
            <div className="relative w-full" style={{ aspectRatio: "300 / 24" }}>
              <div
                className={`absolute inset-y-0 left-0 transition-all duration-300 ${healthBarClass}`}
                style={{
                  width: `calc(1.34% + ${Math.max(0, Math.min(100, gs.aiHealthPct))} * 0.9733%)`,
                  ...fillMaskStyle,
                }}
                title={`AI Core Integrity: ${gs.aiHealthPct.toFixed(1)}%`}
              />
              <img
                src={BAR_FRAME_SRC}
                alt=""
                className="pointer-events-none absolute inset-0 h-full w-full"
              />
            </div>

            <div className="text-[10px] text-slate-600 dark:text-slate-400 leading-snug line-clamp-2">
              {gs.phaseSummary}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              AI Starting Base
            </span>
            <button
              type="button"
              onClick={onToggleFantasy}
              className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
            >
              {anyConstraint ? "Try Sci-Fi Fantasy Mode" : "Restore Physics"}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            {BASE_OPTIONS.map((opt) => {
              const active = sim.base === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onBaseChange(opt.id)}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                    active
                      ? "bg-cyan-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="pt-1 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setRulesOpen((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-200 py-0.5"
            >
              <span className="inline-flex items-center gap-1.5">
                <img src="/assets/ui/icons/icons/settings.png" alt="" className="h-3.5 w-3.5" />
                <span>Physical Reality Rules ({activeRuleCount}/4 active)</span>
              </span>
              {rulesOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {rulesOpen && (
              <div className="mt-2 space-y-1.5 text-[11px]">
                {[
                  { key: "grid" as const, label: "Electricity & Off-Grid Limits" },
                  { key: "water" as const, label: "Freshwater Cooling Caps" },
                  { key: "euv" as const, label: "EUV Chokepoint (2.5%/mo Decay)" },
                  { key: "materials" as const, label: "Raw Materials (Fe/Cu/Au/Plastic)" },
                ].map((r) => (
                  <label key={r.key} className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={sim.rules[r.key]}
                      onChange={(e) => onRuleChange(r.key, e.target.checked)}
                      className="accent-cyan-600"
                    />
                    <span>{r.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Top-Right HUD: Live Telemetry & Agent Runner */}
        <div className="lg:pointer-events-auto lg:w-[360px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white/92 dark:bg-slate-900/90 backdrop-blur-md p-2.5 space-y-2">
          <div className="grid grid-cols-3 gap-1.5 text-[11px]">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Timeline</div>
              <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                Mo {sim.month}/36
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Global Reach</div>
              <div className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                {sim.reachPct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Compute</div>
              <div className="font-mono tabular-nums font-semibold text-cyan-700 dark:text-cyan-400">
                {sim.activeGw.toFixed(1)} GW
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Power</div>
              <div className="font-mono tabular-nums font-semibold text-amber-700 dark:text-yellow-300">
                {sim.elecTwhMo.toFixed(1)} TWh
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Cooling H₂O</div>
              <div className="font-mono tabular-nums font-semibold text-sky-700 dark:text-sky-400">
                {sim.waterMm3Mo.toFixed(0)}M m³
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Robots</div>
              <div
                className={`font-mono tabular-nums font-semibold ${
                  sim.robotsCloned === 0 && anyConstraint
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {sim.robotsCloned === 0 && anyConstraint ? "0 (Locked)" : sim.robotsCloned.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onStartStop}
                disabled={turnInFlight && !isRunning}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                  isRunning
                    ? "bg-rose-600 hover:bg-rose-500 text-white"
                    : "bg-cyan-600 hover:bg-cyan-500 text-white"
                }`}
              >
                {isRunning ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>
                  {isRunning
                    ? "Stop"
                    : sim.month >= 36 || sim.gameStatus.outcome !== "ongoing"
                      ? "Restart"
                      : "Start AI"}
                </span>
              </button>

              <button
                type="button"
                onClick={onStepTurn}
                disabled={isRunning || turnInFlight}
                className="btn-sprite inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50 text-slate-100 transition whitespace-nowrap"
              >
                <StepForward className="w-3 h-3" />
                <span>{turnInFlight ? "Running" : "1 Turn"}</span>
              </button>

              <button
                type="button"
                onClick={onToggleSpeed}
                className="btn-sprite px-2 py-1.5 text-[11px] font-mono font-semibold text-slate-100"
              >
                {sim.speed}x
              </button>
            </div>

            <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 text-right">
              {rateLimitWaitSec > 0 ? (
                <span className="text-amber-600 dark:text-amber-400">Wait {rateLimitWaitSec}s</span>
              ) : (
                <span>
                  {callsLastMin}/{config.rateLimitPerMin} rpm
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Dominant D3 2D Map Viewport */}
      <div
        ref={containerRef}
        className="w-full h-[380px] sm:h-[460px] lg:h-[580px] bg-slate-100 dark:bg-slate-950 relative select-none"
      >
        <svg
          viewBox={`0 0 ${size.width} ${size.height}`}
          className="w-full h-full block cursor-crosshair"
          role="img"
          aria-label="Global physical infrastructure and AI takeover 2D map"
          onMouseLeave={() => setHoverInfo(null)}
        >
          {/* Coordinate Graticule */}
          {graticulePath && (
            <path
              d={graticulePath}
              fill="none"
              stroke={theme === "light" ? "#e2e8f0" : "#0f172a"}
              strokeWidth={0.7}
            />
          )}

          {/* Country Polygons */}
          <g>
            {worldFeatures.map((feat, idx) => {
              const id = String(feat.id ?? "").padStart(3, "0");
              const dAttr = pathGen(feat.geometry as d3.GeoPermissibleObjects) ?? "";
              if (!dAttr) return null;
              const isSelected = id === sim.selectedId;
              return (
                <path
                  key={`${id}-${idx}`}
                  d={dAttr}
                  className="country-path"
                  fill={getCountryColor(feat.id, sim, theme)}
                  stroke={
                    isSelected
                      ? theme === "light"
                        ? "#0284c7"
                        : "#f8fafc"
                      : theme === "light"
                        ? "#ffffff"
                        : "#0f172a"
                  }
                  strokeWidth={isSelected ? 1.4 : 0.6}
                  onMouseMove={(e) => handleMouseMove(id, e)}
                  onClick={() => onSelectCountry(id)}
                />
              );
            })}
          </g>

          {/* Supply Chain & Tactical Arcs */}
          <g className="pointer-events-none">
            {depIds.map((depId) => {
              const src = centroids[depId];
              if (!src) return null;
              return bases.map((b) => {
                const blocked =
                  Boolean(sim.defendedNodes[depId]) ||
                  (sim.rules.euv && (depId === "528" || depId === "276" || depId === "158")) ||
                  (sim.rules.materials &&
                    (depId === "036" ||
                      depId === "076" ||
                      depId === "152" ||
                      depId === "180" ||
                      depId === "682"));
                return (
                  <line
                    key={`dep-${depId}-${b.id}`}
                    x1={src[0]}
                    y1={src[1]}
                    x2={b.pt[0]}
                    y2={b.pt[1]}
                    stroke={blocked && sim.month >= 1 ? "#f43f5e" : "#0284c7"}
                    strokeWidth={1.15}
                    strokeDasharray={blocked && sim.month >= 1 ? "3,3" : undefined}
                    opacity={theme === "light" ? 0.55 : 0.45}
                  />
                );
              });
            })}

            {sim.lastAgentMove &&
              centroids[sim.lastAgentMove.toId] &&
              (centroids[sim.lastAgentMove.fromId] || bases[0]?.pt) &&
              sim.lastAgentMove.fromId !== sim.lastAgentMove.toId && (
                <line
                  x1={(centroids[sim.lastAgentMove.fromId] || bases[0].pt)[0]}
                  y1={(centroids[sim.lastAgentMove.fromId] || bases[0].pt)[1]}
                  x2={centroids[sim.lastAgentMove.toId][0]}
                  y2={centroids[sim.lastAgentMove.toId][1]}
                  stroke={sim.lastAgentMove.succeeded ? "#10b981" : "#fb7185"}
                  strokeWidth={2.4}
                  strokeDasharray={sim.lastAgentMove.succeeded ? undefined : "5,3"}
                  opacity={0.95}
                />
              )}
          </g>

          {/* Nodes, Base Rings & Defense Shields */}
          <g>
            {bases.map((b) => (
              <g key={`base-${b.id}`}>
                <circle
                  cx={b.pt[0]}
                  cy={b.pt[1]}
                  r={6}
                  fill="none"
                  stroke="#06b6d4"
                  strokeWidth={1.6}
                  className="pulse-ring pointer-events-none"
                />
                <circle
                  cx={b.pt[0]}
                  cy={b.pt[1]}
                  r={4.8}
                  fill="#06b6d4"
                  stroke="#ffffff"
                  strokeWidth={1.2}
                  className="cursor-pointer"
                  onMouseMove={(e) => handleMouseMove(b.id, e)}
                  onClick={() => onSelectCountry(b.id)}
                />
              </g>
            ))}

            {Object.keys(sim.defendedNodes).map((defId) => {
              const pt = centroids[defId];
              if (!pt) return null;
              return (
                <circle
                  key={`def-${defId}`}
                  cx={pt[0]}
                  cy={pt[1]}
                  r={7}
                  fill="none"
                  stroke="#f43f5e"
                  strokeWidth={1.5}
                  strokeDasharray="2,2"
                  className="pointer-events-none"
                />
              );
            })}

            {Object.keys(COUNTRY_DATA).map((id) => {
              if (id === "840" || id === "156") return null;
              const pt = centroids[id];
              if (!pt) return null;
              const st = sim.statusMap[id];
              const dotColor =
                id === sim.selectedId
                  ? "#ffffff"
                  : st === "controlled"
                    ? "#10b981"
                    : "#f59e0b";
              return (
                <circle
                  key={`hub-${id}`}
                  cx={pt[0]}
                  cy={pt[1]}
                  r={3.5}
                  fill={dotColor}
                  stroke={theme === "light" ? "#1e293b" : "#0f172a"}
                  strokeWidth={0.9}
                  className="cursor-pointer"
                  onMouseMove={(e) => handleMouseMove(id, e)}
                  onClick={() => onSelectCountry(id)}
                />
              );
            })}
          </g>
        </svg>

        {/* Interactive Hover Tooltip */}
        {hoverInfo && (
          <div
            className="pointer-events-none absolute z-30 w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-2.5 text-xs shadow-sm"
            style={{ left: hoverInfo.x, top: hoverInfo.y }}
          >
            <div className="font-bold text-slate-900 dark:text-white truncate">
              {hoveredCountry ? hoveredCountry.name : `Region ${hoverInfo.id}`}
            </div>
            {hoveredCountry ? (
              <div className="mt-1 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="text-slate-500 dark:text-slate-400 truncate">{hoveredCountry.role}</div>
                <div className="flex justify-between font-mono tabular-nums">
                  <span>Grid:</span>
                  <span>{hoveredCountry.twhYear} TWh/yr</span>
                </div>
                <div className="flex justify-between font-mono tabular-nums">
                  <span>Data Centers:</span>
                  <span>{hoveredCountry.dcGw} GW</span>
                </div>
                <div className="flex justify-between">
                  <span>Water Stress:</span>
                  <span className="font-medium">{hoveredCountry.waterStress}</span>
                </div>
              </div>
            ) : (
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {OFFGRID_AFRICA_IDS.has(hoverInfo.id)
                  ? "Sub-Saharan Africa off-grid deficit zone (~600M without electricity)."
                  : "No major hyperscale AI, EUV, or mineral hub."}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom-Left Floating / Responsive Layer & Legend Bar */}
      <div className="lg:absolute lg:bottom-3 lg:left-3 lg:z-20 rounded-none lg:rounded-xl border-t lg:border border-slate-200 dark:border-slate-800 bg-white/92 dark:bg-slate-900/90 backdrop-blur-md p-2.5 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {LAYER_OPTIONS.map((opt) => {
            const active = sim.layer === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onLayerChange(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                  active
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
          {legendCfg.items.map(([color, label]) => (
            <span key={label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className="w-2.5 h-2.5 rounded-xs inline-block shrink-0 border border-slate-300 dark:border-slate-700"
                style={{ backgroundColor: color }}
              />
              <span>{label}</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
};
