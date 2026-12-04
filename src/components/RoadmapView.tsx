import React, { useMemo, useState } from "react";
import {
  Cable,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Droplets,
  Map,
  Pickaxe,
  ShieldAlert,
  SlidersHorizontal,
  Zap,
} from "lucide-react";

type RoadmapStage = "all" | "live" | "next" | "later";

interface RoadmapItem {
  id: string;
  phase: "live" | "next" | "later";
  horizon: string;
  category: string;
  title: string;
  summary: string;
  impactScope: string;
  icon: typeof Zap;
  mechanics: string[];
}

const ROADMAP_ITEMS: RoadmapItem[] = [
  {
    id: "live-core",
    phase: "live",
    horizon: "01. Live Now",
    category: "Core Simulation",
    title: "Two-Actor Adversarial Engine & 4-Gate Physics",
    summary:
      "Monthly turns pit the AI Takeover Agent against Human Gov Defense across real-world electricity headroom, freshwater cooling caps, ASML/Zeiss EUV access, and Fe/Cu/Au/plastics stockpiles.",
    impactScope: "AI Agent · Human Gov Defense · 4 Physical Gates",
    icon: CheckCircle2,
    mechanics: [
      "Autonomous Gemini / OpenAI / deterministic fallback turn decisions",
      "2.5%/mo GPU hardware attrition when EUV lithography stays locked",
      "Real-time Country Inspector, 5-layer D3 world map, and Markdown audit transcripts",
    ],
  },
  {
    id: "neutral-cause-layer",
    phase: "next",
    horizon: "02. Next Release",
    category: "Unknown Cause · Neutral",
    title: "Neutral Third-Party & Unknown Cause Event Layer",
    summary:
      "Introduces a third, unaligned simulation actor that triggers stochastic physical shocks belonging to neither the AI Agent nor Human Gov Defense. Events initially log as 'Unknown Cause' until infrastructure telemetry resolves—or remain permanently unattributed.",
    impactScope: "Affects Both Factions · Unattributed Origin",
    icon: Compass,
    mechanics: [
      "Runs between AI and Defense moves on select months with neutral slate/amber log styling",
      "Applies symmetric or location-based stress to grid headroom, water budgets, or supply routes",
      "Optional forensic attribution delay so AI and Defense prompts must adapt under ambiguity",
    ],
  },
  {
    id: "neutral-grid-solar",
    phase: "next",
    horizon: "02. Next Release",
    category: "Unknown Cause · Neutral",
    title: "Geomagnetic Storms & Extreme Weather Grid Trips",
    summary:
      "Natural or unattributed high-voltage disturbances (solar CMEs, heatwave peak loads, winter freezes) temporarily shrink country grid headroom regardless of whether a node is AI-controlled or defended.",
    impactScope: "Grid Gate · Temporary Headroom Drop",
    icon: Zap,
    mechanics: [
      "Reduces regional gridHeadroomGw for 1–3 months before automatic grid recovery",
      "Can stall AI expansion mid-turn without Human Defense spending an action",
      "Tests whether backup capacity margins survive unscheduled regional load spikes",
    ],
  },
  {
    id: "neutral-water-drought",
    phase: "next",
    horizon: "02. Next Release",
    category: "Unknown Cause · Neutral",
    title: "El Niño Mega-Droughts & Cooling Basin Deficits",
    summary:
      "Neutral hydrological shifts tighten sustainable freshwater caps across high-stress basins, forcing sudden thermal throttling on hyperscale compute clusters.",
    impactScope: "Water Gate · Basin Cooling Cap",
    icon: Droplets,
    mechanics: [
      "Lowers waterBudgetMm3Mo across arid hubs (US Southwest, Mediterranean, East Asia)",
      "Raises cooling pressure equally on baseline hubs and newly seized data centers",
      "Appears directly on the Water map layer as a neutral seasonal anomaly",
    ],
  },
  {
    id: "neutral-subsea-cables",
    phase: "later",
    horizon: "03. Planned Later",
    category: "Unknown Cause · Neutral",
    title: "Unattributed Subsea Fiber & Interconnect Faults",
    summary:
      "Anchor drags, undersea seismic shifts, or unknown-cause cable cuts sever cross-oceanic coordination links, isolating regional compute clusters and raising coordination latency.",
    impactScope: "Network Topology · Cross-Region Sync",
    icon: Cable,
    mechanics: [
      "Temporarily breaks visual and operational transfer arcs between continents",
      "Blocks multi-region cyber persuasion or remote supply coordination until repaired",
      "Logs as 'Unknown Cause: Subsea Link Interrupted' in Action Feed & AI Audit Logs",
    ],
  },
  {
    id: "neutral-fab-mining",
    phase: "later",
    horizon: "03. Planned Later",
    category: "Unknown Cause · Neutral",
    title: "Neutral Cleanroom Outages & Port Logistics Shocks",
    summary:
      "Seismic tremors near lithography corridors, rare-gas shortages, or civilian port congestion pause EUV wafer throughput and mineral shipments independently of government embargoes.",
    impactScope: "EUV & Materials Gates · Multi-Turn Recovery",
    icon: Cpu,
    mechanics: [
      "Triggers temporary fab or port stand-downs with multi-month recovery timers",
      "Accelerates GPU hardware attrition while replacement parts wait at bottlenecks",
      "Prevents single-track stockpiling strategies from assuming static supply lines",
    ],
  },
  {
    id: "neutral-mining-disruption",
    phase: "later",
    horizon: "03. Planned Later",
    category: "Unknown Cause · Neutral",
    title: "Civilian Demand Surges & Resource Bottlenecks",
    summary:
      "Non-combat industrial demand waves, copper/iron transit strikes, or municipal water prioritization shift raw material availability without explicit military or government intervention.",
    impactScope: "Materials Gate · Neutral Market Friction",
    icon: Pickaxe,
    mechanics: [
      "Throttles Fe, Cu, Au, and petrochemical plastics extraction rates for 1–2 turns",
      "Forces AI planning to diversify extraction targets across multiple continents",
    ],
  },
  {
    id: "neutral-controls",
    phase: "later",
    horizon: "03. Planned Later",
    category: "Configuration & Telemetry",
    title: "Neutral Volatility Controls & Causal Attribution Ledger",
    summary:
      "Setting controls and audit log filters dedicated to tuning Unknown Cause frequency (Calm, Realistic, Volatile) and inspecting whether an outage came from AI, Defense, or Neutral Chaos.",
    impactScope: "Setting Panel · AI Audit Logs",
    icon: SlidersHorizontal,
    mechanics: [
      "Add 'Neutral / Unknown Events' toggle and frequency preset inside Setting",
      "Add 'Unknown / Neutral' actor filter alongside AI Agent and Human Gov Defense in Audit Logs",
      "Deterministic replay seed option for reproducible stress testing",
    ],
  },
];

interface RoadmapViewProps {
  onViewMap: () => void;
}

export const RoadmapView: React.FC<RoadmapViewProps> = ({ onViewMap }) => {
  const [stageFilter, setStageFilter] = useState<RoadmapStage>("all");

  const counts = useMemo(() => {
    return {
      all: ROADMAP_ITEMS.length,
      live: ROADMAP_ITEMS.filter((i) => i.phase === "live").length,
      next: ROADMAP_ITEMS.filter((i) => i.phase === "next").length,
      later: ROADMAP_ITEMS.filter((i) => i.phase === "later").length,
    };
  }, []);

  const visibleItems = useMemo(() => {
    if (stageFilter === "all") return ROADMAP_ITEMS;
    return ROADMAP_ITEMS.filter((item) => item.phase === stageFilter);
  }, [stageFilter]);

  return (
    <section className="max-w-7xl w-full mx-auto flex-1 p-4 flex flex-col gap-4">
      {/* Header Summary Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1.5 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Simulation Roadmap</span>
            <span aria-hidden="true">·</span>
            <span>Logic Breach 005</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">3 Phases</span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Upcoming Simulation Mechanics &amp; Neutral Unknown-Cause Events
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Currently, every turn is driven strictly by two opposing actors: the AI Takeover Agent and Human Gov Defense. Future releases introduce a third, unaligned{" "}
            <strong className="text-slate-900 dark:text-white font-semibold">
              Unknown Cause / Neutral Event
            </strong>{" "}
            layer—modeling grid trips, droughts, subsea cable faults, and supply shocks that belong to neither faction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onViewMap}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white transition whitespace-nowrap"
          >
            <Map className="w-4 h-4" />
            <span>Back to 2D Map Simulator</span>
          </button>
        </div>
      </div>

      {/* Stage Filter Bar & Neutral Actor Explainer Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: "all", label: "All Milestones", count: counts.all },
              { id: "live", label: "Live Now", count: counts.live },
              { id: "next", label: "Next · Neutral Events", count: counts.next },
              { id: "later", label: "Later", count: counts.later },
            ] as Array<{ id: RoadmapStage; label: string; count: number }>
          ).map((tab) => {
            const active = stageFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStageFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap ${
                  active
                    ? "bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {tab.label}{" "}
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Live in Simulator</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Next: Neutral / Unknown Cause</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            <span>Later Expansion</span>
          </span>
        </div>
      </div>

      {/* Milestone Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const statusLabel =
            item.phase === "live"
              ? "LIVE NOW"
              : item.phase === "next"
                ? "PLANNED NEXT"
                : "PLANNED LATER";
          const statusColor =
            item.phase === "live"
              ? "text-emerald-700 dark:text-emerald-400"
              : item.phase === "next"
                ? "text-amber-700 dark:text-amber-400"
                : "text-slate-600 dark:text-slate-400";

          return (
            <article
              key={item.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {item.horizon}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category}</span>
                  </div>
                  <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold ${statusColor}`}>
                    {item.phase === "live" ? (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : item.phase === "next" ? (
                      <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{statusLabel}</span>
                  </span>
                </div>

                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 p-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-cyan-700 dark:text-cyan-400 shrink-0">
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug">
                      {item.title}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {item.summary}
                    </p>
                  </div>
                </div>

                <ul className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs text-slate-700 dark:text-slate-300">
                  {item.mechanics.map((point) => (
                    <li key={point} className="flex items-start gap-2 leading-relaxed">
                      <span className="text-slate-400 dark:text-slate-500 select-none" aria-hidden="true">
                        —
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                Scope: {item.impactScope}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
