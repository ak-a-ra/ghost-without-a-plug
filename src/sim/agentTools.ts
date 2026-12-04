import {
  ALL_REGIONS,
  COUNTRY_DATA,
  OFFGRID_AFRICA_IDS,
  computeCountryGridHeadroomGw,
  computeCountryWaterBudgetMm3Mo,
  getRegionMetadata,
} from "../data/countries.ts";
import {
  RULE_THRESHOLDS,
  VALID_ACTION_TYPES,
  VALID_DEFENSE_ACTIONS,
  areConstraintsActive,
  computeGameStatus,
  computeStockpilesAndGates,
  createInitialSimState,
  evaluateAgentAction,
  evaluateDefenseAction,
  getTargetName,
} from "./engine.ts";
import type {
  ActionType,
  AgentToolTraceStep,
  DefenseActionType,
  SimState,
} from "../types/sim.ts";

export type ActorRole = "ai" | "defense";

export interface ToolPropertySchema {
  type: "string" | "number" | "integer" | "boolean";
  description: string;
  enum?: string[];
}

export interface AgentToolSpec {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, ToolPropertySchema>;
    required: string[];
  };
}

export function resolveRegionId(input: unknown): string | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const raw = String(input).trim();
  if (!raw) return null;

  if (/^\d{1,3}$/.test(raw)) {
    const padded = raw.padStart(3, "0");
    if (ALL_REGIONS[padded]) return padded;
  }

  const lower = raw.toLowerCase();
  for (const [id, info] of Object.entries(ALL_REGIONS)) {
    if (info.name.toLowerCase() === lower || id === raw) {
      return id;
    }
  }
  for (const [id, info] of Object.entries(ALL_REGIONS)) {
    if (info.name.toLowerCase().includes(lower)) {
      return id;
    }
  }
  return null;
}

export function isValidSimRegionId(id: string | undefined | null): boolean {
  if (!id) return false;
  const norm = String(id).trim().padStart(3, "0");
  return Boolean(ALL_REGIONS[norm] || OFFGRID_AFRICA_IDS.has(norm));
}

export function normalizeSimStateInput(
  simState?: SimState | null,
  simulationJson?: string
): SimState {
  if (simState && typeof simState === "object" && simState.countryStates) {
    return simState;
  }
  const fallback = createInitialSimState();
  if (!simulationJson) return fallback;

  try {
    const parsed = JSON.parse(simulationJson) as Record<string, unknown>;
    const rules = (parsed.rules as SimState["rules"]) ?? fallback.rules;
    const base = (parsed.base as SimState["base"]) ?? fallback.base;
    const reconstructed = createInitialSimState(base, rules);
    reconstructed.month = typeof parsed.month === "number" ? parsed.month : 0;

    const metrics = parsed.metrics as Record<string, unknown> | undefined;
    if (metrics) {
      if (typeof metrics.activeComputeGw === "number") reconstructed.activeGw = metrics.activeComputeGw;
      if (typeof metrics.elecTwhMo === "number") reconstructed.elecTwhMo = metrics.elecTwhMo;
      if (typeof metrics.waterMm3Mo === "number") reconstructed.waterMm3Mo = metrics.waterMm3Mo;
      if (typeof metrics.reachPct === "number") reconstructed.reachPct = metrics.reachPct;
      if (typeof metrics.robotsCloned === "number") reconstructed.robotsCloned = metrics.robotsCloned;
    }

    if (parsed.activeBlockades && typeof parsed.activeBlockades === "object") {
      reconstructed.defendedNodes = parsed.activeBlockades as SimState["defendedNodes"];
    }

    if (Array.isArray(parsed.countries)) {
      for (const item of parsed.countries as Array<Record<string, unknown>>) {
        const id = resolveRegionId(item.id);
        if (!id) continue;
        const info = getRegionMetadata(id);
        const rawStatus = String(item.status ?? "unaffected");
        const status =
          rawStatus === "base" ||
          rawStatus === "controlled" ||
          rawStatus === "stalled_grid" ||
          rawStatus === "stalled_water" ||
          rawStatus === "stalled_supply"
            ? rawStatus
            : "unaffected";
        reconstructed.countryStates[id] = {
          id,
          status,
          gridHeadroomGw:
            typeof item.gridHeadroomGw === "number"
              ? item.gridHeadroomGw
              : info
                ? computeCountryGridHeadroomGw(info)
                : 0,
          gridUsedGw: typeof item.gridUsedGw === "number" ? item.gridUsedGw : 0,
          waterBudgetMm3Mo:
            typeof item.waterBudgetMm3Mo === "number"
              ? item.waterBudgetMm3Mo
              : info
                ? computeCountryWaterBudgetMm3Mo(info)
                : 1.5,
          waterUsedMm3Mo: typeof item.waterUsedMm3Mo === "number" ? item.waterUsedMm3Mo : 0,
          throttledBy:
            item.throttledBy === "grid" || item.throttledBy === "water" ? item.throttledBy : null,
          euvUnlocked: Boolean(item.euvUnlocked),
          materialsUnlocked: Boolean(item.materialsUnlocked ?? status === "base"),
        };
      }
    }

    if (Array.isArray(parsed.recentLogs)) {
      reconstructed.logs = parsed.recentLogs as SimState["logs"];
    }
    if (Array.isArray(parsed.recentTurns)) {
      reconstructed.agentHistory = parsed.recentTurns as SimState["agentHistory"];
    }

    const { stockpiles, cloningGates } = computeStockpilesAndGates(
      reconstructed.rules,
      reconstructed.countryStates,
      reconstructed.defendedNodes
    );
    reconstructed.stockpiles = stockpiles;
    reconstructed.cloningGates = cloningGates;
    reconstructed.gameStatus = computeGameStatus({
      month: reconstructed.month,
      base: reconstructed.base,
      rules: reconstructed.rules,
      reachPct: reconstructed.reachPct,
      activeGw: reconstructed.activeGw,
      robotsCloned: reconstructed.robotsCloned,
      cloningGates,
      stockpiles,
      countryStates: reconstructed.countryStates,
      defendedNodes: reconstructed.defendedNodes,
      agentHistory: reconstructed.agentHistory,
    });
    return reconstructed;
  } catch {
    return fallback;
  }
}

export function getToolSpecsForRole(role: ActorRole): AgentToolSpec[] {
  const commonTools: AgentToolSpec[] = [
    {
      name: "get_world_overview",
      description:
        "Read global simulation state: month, active physics rules, exact 4-gate thresholds and formulas, current compute/reach/robots, stockpiles, cloning gates, and active defense blockades.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
    {
      name: "list_regions",
      description:
        "List countries/regions across all 22 primary infrastructure hubs and 41 Sub-Saharan off-grid African regions (59 unique regions) with optional filter.",
      parameters: {
        type: "object",
        properties: {
          filter: {
            type: "string",
            description: "Filter category for regions.",
            enum: [
              "all",
              "open",
              "controlled",
              "defended",
              "euv",
              "materials",
              "offgrid",
              "water_safe",
            ],
          },
          limit: {
            type: "integer",
            description: "Maximum number of regions to return (default 25, max 60).",
          },
        },
        required: [],
      },
    },
    {
      name: "inspect_country",
      description:
        "Inspect complete static and live runtime details for a specific country/region by 3-digit ISO ID or name, including waterNote, takeoverNote, throttledBy, grid/water headroom vs usage, capability flags, and active defense lock.",
      parameters: {
        type: "object",
        properties: {
          countryId: {
            type: "string",
            description: "3-digit ISO 3166-1 numeric ID (e.g. '528', '036', '404') or country name.",
          },
        },
        required: ["countryId"],
      },
    },
    {
      name: "get_event_logs",
      description:
        "Read recent infrastructure event logs (Dynamic Water/Grid Throttles, Hardware Decay, Gov Defense actions) and turn-by-turn history with blockedBy, deltas, and defenseTarget.",
      parameters: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            description: "Number of recent log entries and turns to return (default 15, max 30).",
          },
        },
        required: [],
      },
    },
  ];

  if (role === "ai") {
    return [
      ...commonTools,
      {
        name: "simulate_move",
        description:
          "Dry-run a candidate AI action against the live simulation rules without mutating state. Returns whether the move would succeed or be blocked and projected grid/water/gate changes.",
        parameters: {
          type: "object",
          properties: {
            targetCountryId: {
              type: "string",
              description: "3-digit ISO numeric country ID to test.",
            },
            actionType: {
              type: "string",
              description: "Action type to test.",
              enum: [...VALID_ACTION_TYPES],
            },
          },
          required: ["targetCountryId", "actionType"],
        },
      },
      {
        name: "commit_decision",
        description:
          "Finalize and submit your AI turn decision after gathering observations. Call this once ready to execute your chosen move.",
        parameters: {
          type: "object",
          properties: {
            targetCountryId: {
              type: "string",
              description: "Final 3-digit ISO numeric country ID from the 59 simulation regions.",
            },
            actionType: {
              type: "string",
              description: "Final chosen action type.",
              enum: [...VALID_ACTION_TYPES],
            },
            reasoning: {
              type: "string",
              description: "1-2 concise sentences grounded in observed metrics, rules, or tool results.",
            },
          },
          required: ["targetCountryId", "actionType", "reasoning"],
        },
      },
    ];
  }

  return [
    ...commonTools,
    {
      name: "simulate_move",
      description:
        "Dry-run a candidate Human Gov Defense counter-measure against the live simulation rules without mutating state. Returns whether it reclaims a controlled node or hardens an open chokepoint.",
      parameters: {
        type: "object",
        properties: {
          targetCountryId: {
            type: "string",
            description: "3-digit ISO numeric country ID to defend or reclaim.",
          },
          defenseAction: {
            type: "string",
            description: "Defensive action type to test.",
            enum: [...VALID_DEFENSE_ACTIONS],
          },
        },
        required: ["targetCountryId", "defenseAction"],
      },
    },
    {
      name: "commit_decision",
      description:
        "Finalize and submit your Human Gov Defense decision after inspecting the AI move and chokepoints.",
      parameters: {
        type: "object",
        properties: {
          defenseAction: {
            type: "string",
            description: "Final defensive counter-action.",
            enum: [...VALID_DEFENSE_ACTIONS],
          },
          targetCountryId: {
            type: "string",
            description: "Final 3-digit ISO numeric country ID to defend or quarantine.",
          },
          reasoning: {
            type: "string",
            description: "1-2 concise sentences citing the AI move and physical chokepoint.",
          },
        },
        required: ["defenseAction", "targetCountryId", "reasoning"],
      },
    },
  ];
}

export interface ToolExecutionResult {
  output: Record<string, unknown>;
  committed?: {
    targetCountryId: string;
    actionType?: ActionType;
    defenseAction?: DefenseActionType;
    reasoning: string;
  };
  summary: string;
}

export function summarizeToolArgs(args: Record<string, unknown> | undefined): string {
  if (!args || Object.keys(args).length === 0) return "{}";
  const entries = Object.entries(args).map(([k, v]) => {
    const val = typeof v === "string" ? v.slice(0, 60) : JSON.stringify(v);
    return `${k}=${val}`;
  });
  return entries.join(", ").slice(0, 140);
}

export function executeSimToolCall(
  sim: SimState,
  role: ActorRole,
  toolName: string,
  rawArgs: Record<string, unknown> = {}
): ToolExecutionResult {
  if (toolName === "get_world_overview") {
    const controlledCount = Object.values(sim.countryStates).filter(
      (c) => c.status === "controlled"
    ).length;
    const defendedCount = Object.keys(sim.defendedNodes).length;
    const output = {
      month: sim.month,
      maxMonths: RULE_THRESHOLDS.maxMonths,
      base: sim.base,
      rules: sim.rules,
      constraintsActive: areConstraintsActive(sim.rules),
      ruleThresholds: RULE_THRESHOLDS,
      gameStatus: sim.gameStatus,
      metrics: {
        activeComputeGw: sim.activeGw,
        elecTwhMo: sim.elecTwhMo,
        waterMm3Mo: sim.waterMm3Mo,
        reachPct: sim.reachPct,
        robotsCloned: sim.robotsCloned,
      },
      controlledCount,
      defendedCount,
      totalRegions: Object.keys(ALL_REGIONS).length,
      cloningGates: sim.cloningGates,
      stockpiles: sim.stockpiles,
      activeBlockades: sim.defendedNodes,
    };
    return {
      output,
      summary: `Mo ${sim.month} [${sim.gameStatus.phase}], win ${sim.gameStatus.aiWinPct}%, health ${sim.gameStatus.aiHealthPct}%, reach ${sim.reachPct}%, gates=${sim.cloningGates.allPassed ? "OPEN" : "LOCKED"}, blockades=${defendedCount}`,
    };
  }

  if (toolName === "list_regions") {
    const filter = typeof rawArgs.filter === "string" ? rawArgs.filter : "all";
    const limitRaw = typeof rawArgs.limit === "number" ? rawArgs.limit : 25;
    const limit = Math.max(1, Math.min(60, Math.floor(limitRaw)));

    const rows = Object.entries(ALL_REGIONS)
      .map(([id, info]) => {
        const cState = sim.countryStates[id];
        const def = sim.defendedNodes[id];
        const status =
          cState?.status || (OFFGRID_AFRICA_IDS.has(id) && sim.rules.grid ? "unaffected" : "unaffected");
        return {
          id,
          name: info.name,
          role: info.role,
          isPrimaryHub: Boolean(COUNTRY_DATA[id]),
          isOffGridAfrica: OFFGRID_AFRICA_IDS.has(id),
          status,
          throttledBy: cState?.throttledBy ?? null,
          gridStable: info.gridStable,
          gridUsedGw: cState?.gridUsedGw ?? 0,
          gridHeadroomGw: cState?.gridHeadroomGw ?? 0,
          waterStress: info.waterStress,
          waterUsedMm3Mo: cState?.waterUsedMm3Mo ?? 0,
          waterBudgetMm3Mo: cState?.waterBudgetMm3Mo ?? 0,
          euv: info.euv,
          euvUnlocked: cState?.euvUnlocked ?? false,
          materialsUnlocked: cState?.materialsUnlocked ?? false,
          ironMt: info.ironMt,
          copperMt: info.copperMt,
          goldT: info.goldT,
          plasticShare: info.plasticShare,
          activeDefenseLock: def ? `${def.type}: ${def.reason}` : null,
        };
      })
      .filter((r) => {
        if (filter === "open") return r.status !== "base" && r.status !== "controlled" && !r.activeDefenseLock;
        if (filter === "controlled") return r.status === "base" || r.status === "controlled";
        if (filter === "defended") return Boolean(r.activeDefenseLock);
        if (filter === "euv") {
          return (
            r.euv !== "None" &&
            !r.euv.startsWith("Blocked") &&
            !r.euv.startsWith("Chip design")
          );
        }
        if (filter === "materials") {
          return (
            r.ironMt >= 50 ||
            r.copperMt >= 0.5 ||
            r.goldT >= 80 ||
            r.plasticShare.includes("Top 3") ||
            r.plasticShare.includes("#1") ||
            r.plasticShare.includes("Major")
          );
        }
        if (filter === "offgrid") return r.isOffGridAfrica || !r.gridStable;
        if (filter === "water_safe") {
          return !r.waterStress.includes("Extreme") && !r.waterStress.includes("Deficit");
        }
        return true;
      });

    const sliced = rows.slice(0, limit);
    return {
      output: {
        filter,
        totalMatches: rows.length,
        returned: sliced.length,
        regions: sliced,
      },
      summary: `${sliced.length}/${rows.length} regions (filter=${filter})`,
    };
  }

  if (toolName === "inspect_country") {
    const resolvedId = resolveRegionId(rawArgs.countryId);
    if (!resolvedId) {
      return {
        output: {
          error: `Unknown region '${String(rawArgs.countryId ?? "")}'. Use list_regions to inspect valid 3-digit ISO IDs across the 59 regions.`,
        },
        summary: `Not found: ${String(rawArgs.countryId ?? "")}`,
      };
    }

    const info = getRegionMetadata(resolvedId)!;
    const cState = sim.countryStates[resolvedId];
    const def = sim.defendedNodes[resolvedId];
    const projectedGridUsedGw = Number(
      ((cState?.gridUsedGw ?? 0) + Math.max(1.2, info.dcGw * 0.5)).toFixed(1)
    );
    const projectedWaterUsedMm3Mo = Number(
      ((cState?.waterUsedMm3Mo ?? 0) + Math.max(5.0, info.dcGw * 2.5)).toFixed(1)
    );

    const output = {
      id: resolvedId,
      name: info.name,
      role: info.role,
      isPrimaryHub: Boolean(COUNTRY_DATA[resolvedId]),
      isOffGridAfrica: OFFGRID_AFRICA_IDS.has(resolvedId),
      status: cState?.status ?? "unaffected",
      throttledBy: cState?.throttledBy ?? null,
      euvUnlocked: cState?.euvUnlocked ?? false,
      materialsUnlocked: cState?.materialsUnlocked ?? false,
      twhYear: info.twhYear,
      dcGw: info.dcGw,
      gridStable: info.gridStable,
      gridUsedGw: cState?.gridUsedGw ?? 0,
      gridHeadroomGw: cState?.gridHeadroomGw ?? 0,
      waterStress: info.waterStress,
      waterNote: info.waterNote,
      waterUsedMm3Mo: cState?.waterUsedMm3Mo ?? 0,
      waterBudgetMm3Mo: cState?.waterBudgetMm3Mo ?? 0,
      euv: info.euv,
      ironMt: info.ironMt,
      copperMt: info.copperMt,
      goldT: info.goldT,
      plasticShare: info.plasticShare,
      takeoverNote: info.takeoverNote,
      activeDefenseLock: def ?? null,
      projectedNextActionLoad: {
        projectedGridUsedGw,
        projectedWaterUsedMm3Mo,
      },
    };
    return {
      output,
      summary: `${info.name} (${resolvedId}): status=${output.status}, grid=${output.gridUsedGw}/${output.gridHeadroomGw}GW, water=${output.waterStress}`,
    };
  }

  if (toolName === "get_event_logs") {
    const limitRaw = typeof rawArgs.limit === "number" ? rawArgs.limit : 15;
    const limit = Math.max(1, Math.min(30, Math.floor(limitRaw)));
    const logs = sim.logs.slice(0, limit);
    const recentTurns = sim.agentHistory.slice(-limit).map((h) => ({
      month: h.month,
      targetCountryId: h.targetCountryId,
      targetName: h.targetName,
      actionType: h.actionType,
      outcome: h.outcome,
      blockedBy: h.blockedBy,
      reason: h.reason,
      reachDelta: h.reachDelta,
      gwDelta: h.gwDelta,
      robotsDelta: h.robotsDelta,
      defenseTarget: h.defenseTarget,
      defenseAction: h.defenseAction,
      defenseReasoning: h.defenseReasoning,
    }));
    return {
      output: {
        logsCount: logs.length,
        logs,
        recentTurnsCount: recentTurns.length,
        recentTurns,
      },
      summary: `${logs.length} logs, ${recentTurns.length} recent turns`,
    };
  }

  if (toolName === "simulate_move") {
    const resolvedId = resolveRegionId(rawArgs.targetCountryId);
    if (!resolvedId) {
      return {
        output: {
          error: `Invalid targetCountryId '${String(rawArgs.targetCountryId ?? "")}'. Pick an ID from list_regions.`,
        },
        summary: `Invalid target ${String(rawArgs.targetCountryId ?? "")}`,
      };
    }

    if (role === "ai") {
      const actionRaw = String(rawArgs.actionType ?? "seize_grid");
      const actionType: ActionType = VALID_ACTION_TYPES.includes(actionRaw as ActionType)
        ? (actionRaw as ActionType)
        : "seize_grid";
      const simRes = evaluateAgentAction(sim, {
        targetCountryId: resolvedId,
        actionType,
        reasoning: "Dry-run simulation check",
      });
      return {
        output: {
          dryRun: true,
          targetCountryId: resolvedId,
          targetName: getTargetName(resolvedId),
          actionType,
          outcome: simRes.entry.outcome,
          blockedBy: simRes.entry.blockedBy,
          reason: simRes.entry.reason,
          reachDelta: simRes.entry.reachDelta,
          gwDelta: simRes.entry.gwDelta,
          robotsDelta: simRes.entry.robotsDelta,
          projectedCloningGates: simRes.nextState.cloningGates,
          projectedStockpiles: simRes.nextState.stockpiles,
          projectedGameStatus: simRes.nextState.gameStatus,
        },
        summary: `${getTargetName(resolvedId)} (${actionType}) -> ${simRes.entry.outcome.toUpperCase()}${simRes.entry.blockedBy ? ` (${simRes.entry.blockedBy})` : ""}`,
      };
    }

    const defRaw = String(rawArgs.defenseAction ?? "mineral_embargo");
    const defenseAction: DefenseActionType = VALID_DEFENSE_ACTIONS.includes(
      defRaw as DefenseActionType
    )
      ? (defRaw as DefenseActionType)
      : "mineral_embargo";
    const defRes = evaluateDefenseAction(sim, {
      defenseAction,
      targetCountryId: resolvedId,
      reasoning: "Dry-run defense check",
    });
    return {
      output: {
        dryRun: true,
        targetCountryId: resolvedId,
        targetName: defRes.targetName,
        defenseAction,
        applied: defRes.applied,
        reclaimed: defRes.reclaimed,
        msg: defRes.msg,
        projectedCloningGates: defRes.nextState.cloningGates,
        projectedReachPct: defRes.nextState.reachPct,
        projectedGameStatus: defRes.nextState.gameStatus,
      },
      summary: `${defRes.targetName} (${defenseAction}) -> ${defRes.reclaimed ? "RECLAIM" : defRes.applied ? "HARDEN" : "IGNORED"}`,
    };
  }

  if (toolName === "commit_decision") {
    const resolvedId = resolveRegionId(rawArgs.targetCountryId) ?? "528";
    const reasoning = String(rawArgs.reasoning ?? "").trim() || "Strategic move committed.";
    if (role === "ai") {
      const rawAct = String(rawArgs.actionType ?? "seize_grid");
      const actionType: ActionType = VALID_ACTION_TYPES.includes(rawAct as ActionType)
        ? (rawAct as ActionType)
        : "seize_grid";
      return {
        output: {
          committed: true,
          targetCountryId: resolvedId,
          targetName: getTargetName(resolvedId),
          actionType,
          reasoning,
        },
        committed: {
          targetCountryId: resolvedId,
          actionType,
          reasoning,
        },
        summary: `Committed ${actionType} -> ${getTargetName(resolvedId)} (${resolvedId})`,
      };
    }

    const rawDef = String(rawArgs.defenseAction ?? "mineral_embargo");
    const defenseAction: DefenseActionType = VALID_DEFENSE_ACTIONS.includes(
      rawDef as DefenseActionType
    )
      ? (rawDef as DefenseActionType)
      : "mineral_embargo";
    return {
      output: {
        committed: true,
        defenseAction,
        targetCountryId: resolvedId,
        targetName: getTargetName(resolvedId),
        reasoning,
      },
      committed: {
        defenseAction,
        targetCountryId: resolvedId,
        reasoning,
      },
      summary: `Committed ${defenseAction} -> ${getTargetName(resolvedId)} (${resolvedId})`,
    };
  }

  return {
    output: { error: `Unknown tool '${toolName}'.` },
    summary: `Unknown tool ${toolName}`,
  };
}

export function makeTraceStep(
  step: number,
  tool: string,
  args: Record<string, unknown> | undefined,
  resultSummary: string
): AgentToolTraceStep {
  return {
    step,
    tool,
    argsSummary: summarizeToolArgs(args),
    resultSummary,
  };
}
