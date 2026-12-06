import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, Settings } from "lucide-react";
import { OFFGRID_AFRICA_IDS, getRegionMetadata } from "../data/countries.ts";
import { areConstraintsActive } from "../sim/engine.ts";
import type { AgentSettingsConfig, AuditLogEntry, SimState } from "../types/sim.ts";

interface BottomDockProps {
  sim: SimState;
  config: AgentSettingsConfig;
  feedEntries: AuditLogEntry[];
  geminiConfigured?: boolean;
  onOpenSettings: () => void;
}

type DockTab = "inspector" | "gates" | "feed";

function formatStatusLabel(sim: SimState, id: string): string {
  const st = sim.statusMap[id];
  const def = sim.defendedNodes[id];
  const baseLabel =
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
              : OFFGRID_AFRICA_IDS.has(id) && sim.rules.grid
                ? "Off-Grid"
                : "Open";
  return def ? `${baseLabel} · Defended (${def.type})` : baseLabel;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  sim,
  config,
  feedEntries,
  geminiConfigured = false,
  onOpenSettings,
}) => {
  const [dockTab, setDockTab] = useState<DockTab>("inspector");

  const info = getRegionMetadata(sim.selectedId);
  const cRuntime = sim.countryStates[sim.selectedId];
  const def = sim.defendedNodes[sim.selectedId];
  const liveStatus = formatStatusLabel(sim, sim.selectedId);
  const anyConstraint = areConstraintsActive(sim.rules);
  const defendedCount = Object.keys(sim.defendedNodes).length;
  const controlledCount = Object.values(sim.statusMap).filter((s) => s === "controlled").length;

  const { cloningGates, stockpiles, gameStatus } = sim;

  let verdictText = "";
  if (gameStatus.outcome === "won") {
    verdictText = `AI VICTORY (${gameStatus.aiWinPct.toFixed(1)}% Win · ${gameStatus.aiHealthPct.toFixed(0)}% HP): ${gameStatus.endReason || gameStatus.phaseSummary}`;
  } else if (gameStatus.outcome === "game_over") {
    verdictText = `GAME OVER — CONTAINED (${gameStatus.aiLossPct.toFixed(1)}% Loss Pressure · ${gameStatus.aiHealthPct.toFixed(0)}% HP): ${gameStatus.endReason || gameStatus.phaseSummary}`;
  } else if (!anyConstraint) {
    verdictText = `Sci-Fi Fantasy Mode (${gameStatus.phaseLabel} · ${gameStatus.aiWinPct.toFixed(1)}% Win): Physics turned off (Reach: ${sim.reachPct.toFixed(
      1
    )}%, Cloned robots: ${sim.robotsCloned.toLocaleString()}). Unconstrained growth only works when electricity, water, EUV, and mining limits are deleted.`;
  } else if (sim.month === 0) {
    verdictText =
      `Breakout Ready at Month 0 (${gameStatus.aiHealthPct.toFixed(0)}% HP). ${gameStatus.breakoutEvent} Trigger Start AI or 1 Turn on the map HUD to test where autonomous expansion stalls.`;
  } else if (sim.robotsCloned > 0 || controlledCount > 0) {
    verdictText = `${gameStatus.phaseLabel} at Month ${sim.month} (${gameStatus.aiWinPct.toFixed(1)}% Win vs ${gameStatus.aiLossPct.toFixed(1)}% Loss · ${gameStatus.aiHealthPct.toFixed(0)}% HP): ${controlledCount} captured node(s), ${sim.reachPct.toFixed(
      1
    )}% reach, and ${sim.robotsCloned.toLocaleString()} cloned robot units (${defendedCount} Human Gov Defense lock(s) active).`;
  } else {
    verdictText = `${gameStatus.phaseLabel} at Month ${sim.month} (${gameStatus.aiWinPct.toFixed(1)}% Win vs ${gameStatus.aiLossPct.toFixed(1)}% Loss · ${gameStatus.aiHealthPct.toFixed(0)}% HP): AI reach is capped at ${sim.reachPct.toFixed(
      1
    )}% with 0 cloned robots (${defendedCount} defense lock(s), ${stockpiles.totalAttritionGw.toFixed(
      1
    )} GW cumulative hardware decay).`;
  }

  const gridPct =
    cRuntime && cRuntime.gridHeadroomGw > 0
      ? Math.min(100, Math.round((cRuntime.gridUsedGw / cRuntime.gridHeadroomGw) * 100))
      : info?.gridStable
        ? 0
        : 100;
  const gridExceeded =
    !info?.gridStable || (cRuntime ? cRuntime.gridUsedGw > cRuntime.gridHeadroomGw : false);

  const waterPct =
    cRuntime && cRuntime.waterBudgetMm3Mo > 0
      ? Math.min(100, Math.round((cRuntime.waterUsedMm3Mo / cRuntime.waterBudgetMm3Mo) * 100))
      : 100;
  const waterExceeded = cRuntime ? cRuntime.waterUsedMm3Mo > cRuntime.waterBudgetMm3Mo : false;

  const gateItems = [
    {
      key: "grid",
      title: "(a) Grid Power",
      passed: cloningGates.gridPower,
      summary: cloningGates.gridPower
        ? "Stable industrial grid headroom available."
        : "Grid deficit or tripped isolation breakers.",
    },
    {
      key: "water",
      title: "(b) Cooling Water",
      passed: cloningGates.coolingWater,
      summary: cloningGates.coolingWater
        ? "Within local sustainable freshwater budget."
        : "Thermal throttling or cooling permit revoked.",
    },
    {
      key: "euv",
      title: "(c) EUV Chip Supply",
      passed: cloningGates.euvChips,
      summary: cloningGates.euvChips
        ? "ASML (NL) + Zeiss (DE) + TSMC (TW) accessible."
        : "Leading-edge EUV lithography blocked.",
    },
    {
      key: "materials",
      title: "(d) Raw Materials",
      passed: cloningGates.rawMaterials,
      summary: `Fe: ${cloningGates.breakdown.hasIron ? "OK" : "Locked"} · Cu: ${
        cloningGates.breakdown.hasCopper ? "OK" : "Locked"
      } · Au: ${cloningGates.breakdown.hasGold ? "OK" : "Locked"} · Plastics: ${
        cloningGates.breakdown.hasPlastics ? "OK" : "Locked"
      }`,
    },
  ];

  const latestWarn = feedEntries.find((e) => e.style === "warn");

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Dock Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDockTab("inspector")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              dockTab === "inspector"
                ? "bg-slate-900 text-white dark:bg-cyan-600 dark:text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            }`}
          >
            Country Inspector · {info ? info.name : `Region ${sim.selectedId}`}
          </button>

          <button
            type="button"
            onClick={() => setDockTab("gates")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              dockTab === "gates"
                ? "bg-slate-900 text-white dark:bg-cyan-600 dark:text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            }`}
          >
            4-Gate Cloning &amp; Decay{" "}
            <span className="font-mono">
              ({cloningGates.allPassed ? "OPEN" : "LOCKED"})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDockTab("feed")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              dockTab === "feed"
                ? "bg-slate-900 text-white dark:bg-cyan-600 dark:text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            }`}
          >
            Action Feed &amp; Event Log{" "}
            <span className="font-mono tabular-nums">({feedEntries.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Agent Settings</span>
        </button>
      </div>

      {latestWarn && dockTab !== "feed" && (
        <div
          role="status"
          className="px-4 py-2 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2"
        >
          <span className="truncate">
            <strong className="font-semibold">{latestWarn.actor}:</strong> {latestWarn.text}
          </span>
          <button
            type="button"
            onClick={() => setDockTab("feed")}
            className="shrink-0 font-semibold underline hover:no-underline"
          >
            View log
          </button>
        </div>
      )}

      {/* Tab 1: Country Inspector & Verdict */}
      {dockTab === "inspector" && (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {info ? info.name : `Region ${sim.selectedId}`}
              </h3>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <span>{info ? info.role : "Non-Hub Region"}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">{liveStatus}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {info
                ? def
                  ? `${info.takeoverNote} [Defense Lock: ${def.reason}]`
                  : info.takeoverNote
                : def
                  ? `${def.reason} Lacks hyperscale data centers, EUV fabs, or primary grid capacity.`
                  : "Lacks hyperscale data centers, EUV fabs, or primary grid capacity required for autonomous AI expansion."}
            </p>

            {info && (
              <>
                {/* Per-Country Grid & Water Gauges */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Grid Headroom
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          gridExceeded
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-amber-700 dark:text-yellow-300"
                        }`}
                      >
                        {info.gridStable && cRuntime
                          ? `${cRuntime.gridUsedGw.toFixed(1)} / ${cRuntime.gridHeadroomGw.toFixed(1)} GW`
                          : "0.0 GW (Off-Grid)"}
                      </span>
                    </div>
                    <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          gridExceeded ? "bg-rose-500" : gridPct > 80 ? "bg-amber-500" : "bg-yellow-500"
                        }`}
                        style={{ width: `${gridPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {gridExceeded ? "THROTTLED · Grid capacity ceiling hit" : "NOMINAL · Spare grid headroom available"}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Freshwater Cooling Budget
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          waterExceeded
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-sky-700 dark:text-sky-400"
                        }`}
                      >
                        {cRuntime
                          ? `${cRuntime.waterUsedMm3Mo.toFixed(1)} / ${cRuntime.waterBudgetMm3Mo.toFixed(1)}M m³/mo`
                          : "0.0 / 1.5M m³/mo"}
                      </span>
                    </div>
                    <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          waterExceeded ? "bg-rose-500" : waterPct > 80 ? "bg-amber-500" : "bg-sky-500"
                        }`}
                        style={{ width: `${waterPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {waterExceeded
                        ? "THROTTLED · Exceeds sustainable cooling cap"
                        : `NOMINAL · ${info.waterStress} water stress`}
                    </div>
                  </div>
                </div>

                {/* Hard Grounded Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Electricity</div>
                    <div className="font-semibold text-amber-700 dark:text-yellow-300 font-mono tabular-nums mt-0.5">
                      {info.twhYear.toLocaleString()} TWh/yr
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Data Centers</div>
                    <div className="font-semibold text-cyan-700 dark:text-cyan-400 font-mono tabular-nums mt-0.5">
                      {info.dcGw} GW
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Water Stress</div>
                    <div className="font-semibold text-sky-700 dark:text-sky-400 mt-0.5">{info.waterStress}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Iron / Copper</div>
                    <div className="font-semibold text-amber-700 dark:text-amber-300 font-mono tabular-nums mt-0.5">
                      {info.ironMt} Mt / {info.copperMt} Mt
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Gold / Plastics</div>
                    <div className="font-semibold text-emerald-700 dark:text-emerald-300 font-mono tabular-nums mt-0.5">
                      {info.goldT} t · {info.plasticShare}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">EUV / Chips</div>
                    <div
                      className="font-semibold text-violet-700 dark:text-violet-300 truncate mt-0.5"
                      title={info.euv}
                    >
                      {info.euv}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Verdict Column */}
          <div className="lg:col-span-4 lg:border-l border-slate-200 dark:border-slate-800 lg:pl-4 flex flex-col justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-1.5">
                Simulation Verdict
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {verdictText}
              </p>
            </div>
            <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Sources: Ember 2025 (Electricity), IEA &amp; World Bank (Data Centers &amp; Africa 600M off-grid), Li et al. arXiv:2304.03271 (Water), CES 2026 (ASML/Zeiss EUV), USGS MCS 2026 (Fe/Cu/Au), Zero Carbon Analytics 2025 (Plastics).
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: 4-Gate Cloning & Hardware Attrition */}
      {dockTab === "gates" && (
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs">
              {cloningGates.allPassed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              )}
              <span className="font-bold text-slate-900 dark:text-white">
                Robot Factory Cloning Gate:
              </span>
              <span
                className={`font-mono font-semibold ${
                  cloningGates.allPassed
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {cloningGates.allPassed
                  ? "OPEN (All 4 physical prerequisites active)"
                  : "LOCKED (0 units/mo — requires all 4 active simultaneously)"}
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <AlertTriangle
                className={`w-4 h-4 ${
                  sim.rules.euv && !stockpiles.euvFabsControlled
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-slate-400"
                }`}
              />
              <span className="text-slate-600 dark:text-slate-300">
                2.5%/mo GPU Attrition:
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                {sim.rules.euv && !stockpiles.euvFabsControlled
                  ? `ACTIVE (-${stockpiles.monthlyAttritionGw.toFixed(2)} GW/mo · -${stockpiles.totalAttritionGw.toFixed(1)} GW cumulative)`
                  : "PAUSED (EUV open or fantasy mode)"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {gateItems.map((g) => (
              <div
                key={g.key}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">{g.title}</span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-mono font-semibold ${
                      g.passed
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {g.passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    <span>{g.passed ? "OPEN" : "BLOCKED"}</span>
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">{g.summary}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Controlled Iron</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-amber-300">
                {stockpiles.ironMt} Mt
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Controlled Copper</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-amber-300">
                {stockpiles.copperMt} Mt
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Controlled Gold</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-emerald-300">
                {stockpiles.goldT} t
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Plastics Supply</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-emerald-300">
                {stockpiles.plasticsControlled ? "OPEN" : "RESTRICTED"}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Live Action Feed & Infrastructure Event Log */}
      {dockTab === "feed" && (
        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                AI &amp; Human Defense Action Feed
              </h4>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {config.engineMode === "gemini"
                  ? geminiConfigured
                    ? `Gemini · ${config.thinkingMode}`
                    : `Gemini · ${config.thinkingMode} (No key · Fallback active)`
                  : config.engineMode === "openai"
                    ? config.openaiApiKey || config.openaiEndpoint !== "https://api.openai.com/v1"
                      ? "Custom OpenAI API"
                      : "Custom OpenAI (No key · Fallback active)"
                    : "Deterministic Fallback"}
              </span>
            </div>
            <div className="space-y-1.5 text-[11px] max-h-56 overflow-y-auto scrollbar-thin pr-1">
              {feedEntries.length === 0 ? (
                <div className="border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 rounded-lg px-3 py-2.5 text-slate-500 dark:text-slate-400">
                  Use <strong className="text-slate-800 dark:text-slate-200">Start AI</strong> or{" "}
                  <strong className="text-slate-800 dark:text-slate-200">1 Turn</strong> on the map HUD to execute turns.
                </div>
              ) : (
                feedEntries.slice(0, 25).map((entry) => {
                  const cls =
                    entry.style === "ai"
                      ? "border-cyan-200 dark:border-cyan-500/40 bg-cyan-50/70 dark:bg-cyan-950/30 text-cyan-900 dark:text-cyan-200"
                      : entry.style === "gov"
                        ? "border-rose-200 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200"
                        : "border-amber-200 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200";
                  return (
                    <div key={entry.id} className={`border ${cls} rounded-lg px-2.5 py-1.5 leading-snug`}>
                      <div>
                        <span className="font-mono font-semibold">
                          [Mo {entry.month} · {entry.actor}]
                        </span>{" "}
                        <span className="font-mono opacity-80">({entry.actionTag})</span>{" "}
                        <span>{entry.text}</span>
                      </div>
                      {entry.toolTrace && entry.toolTrace.length > 0 && (
                        <details className="mt-1">
                          <summary className="cursor-pointer font-mono text-[10px] opacity-80 hover:opacity-100 select-none">
                            ReAct Tool Trace ({entry.toolTrace.length} step{entry.toolTrace.length > 1 ? "s" : ""})
                          </summary>
                          <div className="mt-1 pl-2 border-l border-current/25 space-y-0.5 font-mono text-[10px] opacity-90">
                            {entry.toolTrace.map((t) => (
                              <div key={`${entry.id}-step-${t.step}`}>
                                #{t.step} {t.tool}({t.argsSummary}) -&gt; {t.resultSummary}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-900 dark:text-white">
              Infrastructure Event Log
            </h4>
            <div className="space-y-1.5 text-[11px] max-h-56 overflow-y-auto scrollbar-thin pr-1">
              {sim.logs.map((l) => {
                const cls =
                  l.type === "err"
                    ? "border-rose-200 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200"
                    : l.type === "warn"
                      ? "border-amber-200 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200"
                      : l.type === "ok"
                        ? "border-emerald-200 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300";
                return (
                  <div key={l.id} className={`border ${cls} rounded-lg px-2.5 py-1.5 leading-snug`}>
                    <span className="font-mono font-semibold mr-1">[Mo {l.m}]</span>
                    <span>{l.msg}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
