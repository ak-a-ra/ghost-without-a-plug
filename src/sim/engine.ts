import {
  ALL_REGIONS,
  COUNTRY_DATA,
  OFFGRID_AFRICA_IDS,
  computeCountryGridHeadroomGw,
  computeCountryWaterBudgetMm3Mo,
  computeInitialCountryWaterUsedMm3Mo,
  getRegionMetadata,
} from "../data/countries.ts";
import type {
  ActionType,
  BaseId,
  CampaignPhase,
  CloningGates,
  CountryRuntime,
  CountryStatus,
  DefenseActionType,
  GameOutcome,
  GameStatus,
  RulesConfig,
  SimLogEntry,
  SimState,
  Stockpiles,
} from "../types/sim.ts";

export const VALID_ACTION_TYPES: ActionType[] = [
  "seize_grid",
  "secure_euv",
  "mine_resource",
  "clone_robots",
  "cyber_persuasion",
];

export const VALID_DEFENSE_ACTIONS: DefenseActionType[] = [
  "cut_euv_exports",
  "trip_grid_breakers",
  "revoke_water_permit",
  "mineral_embargo",
];

export const RULE_THRESHOLDS = {
  maxMonths: 36,
  monthlyGpuAttritionRate: 0.025,
  monthlyBaselineGridDriftGw: 0.6,
  monthlyBaselineWaterDriftMm3Mo: 4.2,
  euvRequiredCountryIds: ["528", "276", "158"] as const,
  materialsThresholds: {
    ironMtMin: 700,
    copperMtMin: 5.0,
    goldTMin: 450,
    plasticsHubMinCount: 2,
    qualifyingPlasticShares: ["Top 3", "#1", "Major"] as const,
  },
  actionLoadFormula: {
    gridGw: "max(1.2, dcGw * 0.5)",
    waterMm3Mo: "max(5.0, dcGw * 2.5)",
  },
  nonBypassRule:
    "seize_grid and cyber_persuasion only capture local grid/DC capacity and never unlock EUV lithography fabs (requires secure_euv) or raw material extraction (requires mine_resource).",
};

const MONTHLY_GPU_ATTRITION_RATE = RULE_THRESHOLDS.monthlyGpuAttritionRate;

let logCounter = 0;
function nextLogId(): string {
  logCounter += 1;
  return `simlog-${Date.now()}-${logCounter}`;
}

export function getTargetName(id: string): string {
  const norm = String(id || "").padStart(3, "0");
  const info = getRegionMetadata(norm);
  if (info) return info.name;
  if (OFFGRID_AFRICA_IDS.has(norm)) return `Sub-Saharan Region (${norm})`;
  return `Country ${norm}`;
}

export function areConstraintsActive(rules: RulesConfig): boolean {
  return rules.grid || rules.water || rules.euv || rules.materials;
}

export function getPrimaryBaseId(base: BaseId): string {
  if (base === "cn") return "156";
  return "840";
}

function buildInitialCountryStates(base: BaseId): Record<string, CountryRuntime> {
  const result: Record<string, CountryRuntime> = {};
  for (const [id, info] of Object.entries(ALL_REGIONS)) {
    const isBase =
      (base === "both" && (id === "840" || id === "156")) ||
      (base === "us" && id === "840") ||
      (base === "cn" && id === "156");

    const gridHeadroomGw = computeCountryGridHeadroomGw(info);
    const waterBudgetMm3Mo = computeCountryWaterBudgetMm3Mo(info);
    const waterUsedMm3Mo = isBase ? computeInitialCountryWaterUsedMm3Mo(info) : 0;

    result[id] = {
      id,
      status: isBase ? "base" : "unaffected",
      gridHeadroomGw,
      gridUsedGw: isBase ? Number((info.dcGw * 0.25).toFixed(1)) : 0,
      waterBudgetMm3Mo,
      waterUsedMm3Mo,
      throttledBy: null,
      euvUnlocked: false,
      materialsUnlocked: isBase,
    };
  }
  return result;
}

function deriveStatusMap(countryStates: Record<string, CountryRuntime>): Record<string, CountryStatus> {
  const map: Record<string, CountryStatus> = {};
  for (const [id, c] of Object.entries(countryStates)) {
    if (c.status !== "unaffected") {
      map[id] = c.status;
    }
  }
  return map;
}

export function computeStockpilesAndGates(
  rules: RulesConfig,
  countryStates: Record<string, CountryRuntime>,
  defendedNodes: SimState["defendedNodes"],
  monthlyAttritionGw = 0,
  totalAttritionGw = 0,
  targetId?: string
): { stockpiles: Stockpiles; cloningGates: CloningGates } {
  let ironMt = 0;
  let copperMt = 0;
  let goldT = 0;
  let plasticsCount = 0;

  const activeHolders = Object.values(countryStates).filter(
    (c) => (c.status === "base" || c.status === "controlled") && !(areConstraintsActive(rules) && defendedNodes[c.id])
  );

  for (const holder of activeHolders) {
    // Non-bypassable materials rule: when rules.materials is enabled, non-base nodes
    // only contribute mineral/plastic supply if materialsUnlocked was legitimately achieved.
    const canExtractMaterials =
      !rules.materials || holder.status === "base" || holder.materialsUnlocked;
    if (!canExtractMaterials) continue;

    const info = getRegionMetadata(holder.id);
    if (!info) continue;
    ironMt += info.ironMt;
    copperMt += info.copperMt;
    goldT += info.goldT;
    if (
      info.plasticShare.includes("Top 3") ||
      info.plasticShare.includes("#1") ||
      info.plasticShare.includes("Major")
    ) {
      plasticsCount += 1;
    }
  }

  // Non-bypassable EUV rule: requires Netherlands (528 ASML) + Germany (276 Zeiss/Trumpf) + Taiwan (158 TSMC)
  // to be controlled AND have euvUnlocked === true (seize_grid cannot unlock EUV fabs).
  const nlOpen =
    countryStates["528"]?.status === "controlled" &&
    Boolean(countryStates["528"]?.euvUnlocked) &&
    !defendedNodes["528"];
  const deOpen =
    countryStates["276"]?.status === "controlled" &&
    Boolean(countryStates["276"]?.euvUnlocked) &&
    !defendedNodes["276"];
  const twOpen =
    countryStates["158"]?.status === "controlled" &&
    Boolean(countryStates["158"]?.euvUnlocked) &&
    !defendedNodes["158"];

  const euvFabsControlled = !rules.euv || (nlOpen && deOpen && twOpen);

  // Raw materials gate: global robot factory cloning requires surplus iron ore (>= 700 Mt/yr),
  // copper (>= 5.0 Mt/yr), gold (>= 450 t/yr), and petrochemical plastics simultaneously.
  const hasIron = !rules.materials || ironMt >= RULE_THRESHOLDS.materialsThresholds.ironMtMin;
  const hasCopper = !rules.materials || copperMt >= RULE_THRESHOLDS.materialsThresholds.copperMtMin;
  const hasGold = !rules.materials || goldT >= RULE_THRESHOLDS.materialsThresholds.goldTMin;
  const hasPlastics = !rules.materials || plasticsCount >= RULE_THRESHOLDS.materialsThresholds.plasticsHubMinCount;
  const rawMaterialsGate = !rules.materials || (hasIron && hasCopper && hasGold && hasPlastics);

  // Grid power gate: at least one active holder has unthrottled stable grid headroom
  // (and if evaluating a specific target, that target isn't grid-blocked)
  const targetState = targetId ? countryStates[targetId] : undefined;
  const targetInfo = targetId ? getRegionMetadata(targetId) : undefined;

  const anyGridHolderOk = activeHolders.some((c) => {
    const info = getRegionMetadata(c.id);
    return Boolean(info && info.gridStable && c.gridUsedGw <= c.gridHeadroomGw);
  });
  const targetGridOk =
    !targetId ||
    (!OFFGRID_AFRICA_IDS.has(targetId) &&
      Boolean(targetInfo?.gridStable) &&
      (!targetState || targetState.gridUsedGw <= targetState.gridHeadroomGw) &&
      defendedNodes[targetId]?.type !== "trip_grid_breakers");
  const gridPowerGate = !rules.grid || (anyGridHolderOk && targetGridOk);

  // Cooling water gate: active holders within cooling water budgets & target not throttled
  const anyWaterHolderOk = activeHolders.some((c) => c.waterUsedMm3Mo <= c.waterBudgetMm3Mo);
  const targetWaterOk =
    !targetId ||
    (!OFFGRID_AFRICA_IDS.has(targetId) &&
      Boolean(
        targetInfo &&
          !targetInfo.waterStress.includes("Extreme") &&
          !targetInfo.waterStress.includes("Infrastructure Deficit")
      ) &&
      (!targetState || targetState.waterUsedMm3Mo <= targetState.waterBudgetMm3Mo) &&
      defendedNodes[targetId]?.type !== "revoke_water_permit");
  const coolingWaterGate = !rules.water || (anyWaterHolderOk && targetWaterOk);

  const euvChipGate = euvFabsControlled;

  return {
    stockpiles: {
      ironMt: Number(ironMt.toFixed(1)),
      copperMt: Number(copperMt.toFixed(1)),
      goldT: Number(goldT.toFixed(0)),
      plasticsControlled: hasPlastics,
      euvFabsControlled,
      monthlyAttritionGw,
      totalAttritionGw,
    },
    cloningGates: {
      gridPower: gridPowerGate,
      coolingWater: coolingWaterGate,
      euvChips: euvChipGate,
      rawMaterials: rawMaterialsGate,
      allPassed: gridPowerGate && coolingWaterGate && euvChipGate && rawMaterialsGate,
      breakdown: {
        hasIron,
        hasCopper,
        hasGold,
        hasPlastics,
      },
    },
  };
}

export function computeGameStatus(params: {
  month: number;
  base: BaseId;
  rules: RulesConfig;
  reachPct: number;
  activeGw: number;
  robotsCloned: number;
  cloningGates: CloningGates;
  stockpiles: Stockpiles;
  countryStates: Record<string, CountryRuntime>;
  defendedNodes: SimState["defendedNodes"];
  agentHistory: SimState["agentHistory"];
}): GameStatus {
  const anyConstraint = areConstraintsActive(params.rules);
  const baseGw = params.base === "both" ? 85.6 : params.base === "us" ? 53.7 : 31.9;
  const breakoutEvent =
    params.base === "both"
      ? "Autonomous model escaped US (53.7 GW) & China (31.9 GW) corporate lab sandboxes."
      : params.base === "us"
        ? "Autonomous model escaped US hyperscale lab sandbox (53.7 GW)."
        : "Autonomous model escaped China hyperscale lab sandbox (31.9 GW).";

  const reachScore = Math.min(40, (params.reachPct / 100) * 40);
  const openGateCount = [
    params.cloningGates.gridPower,
    params.cloningGates.coolingWater,
    params.cloningGates.euvChips,
    params.cloningGates.rawMaterials,
  ].filter(Boolean).length;
  const gateScore = openGateCount * 7.5;
  const robotScore = Math.min(30, (params.robotsCloned / 1000) * 30);
  const aiWinPct = Math.max(0, Math.min(100, Number((reachScore + gateScore + robotScore).toFixed(1))));

  let aiHealthPct = 100;
  if (anyConstraint) {
    const attritionPenalty = Math.min(45, (params.stockpiles.totalAttritionGw / baseGw) * 65);
    const blockedTurns = params.agentHistory.filter((h) => h.outcome === "blocked").length;
    const succeededTurns = params.agentHistory.filter((h) => h.outcome === "succeeded").length;
    const netTurnPenalty = Math.max(0, Math.min(30, blockedTurns * 4.5 - succeededTurns * 1.5));
    const defensePenalty = Math.min(35, Object.keys(params.defendedNodes).length * 5.5);
    const throttledCount = Object.values(params.countryStates).filter((c) => c.throttledBy !== null).length;
    const throttlePenalty = Math.min(20, throttledCount * 4);
    const computeBonus =
      params.activeGw > baseGw ? Math.min(12, ((params.activeGw - baseGw) / baseGw) * 18) : 0;

    aiHealthPct = Math.max(
      0,
      Math.min(
        100,
        Number(
          (100 - attritionPenalty - netTurnPenalty - defensePenalty - throttlePenalty + computeBonus).toFixed(1)
        )
      )
    );
  }
  const aiLossPct = Number((100 - aiHealthPct).toFixed(1));

  const won = aiWinPct >= 99.5 || (params.reachPct >= 95 && params.robotsCloned >= 1000);
  const lost = !won && (aiHealthPct <= 0 || params.month >= RULE_THRESHOLDS.maxMonths);

  let outcome: GameOutcome = "ongoing";
  let phase: CampaignPhase = "breakout";
  let phaseLabel = "Lab/Company Breakout";
  let phaseSummary = breakoutEvent;
  let endReason: string | null = null;

  if (won) {
    outcome = "won";
    phase = "won";
    phaseLabel = "AI Victory";
    endReason = !anyConstraint
      ? `AI achieved ${params.reachPct.toFixed(1)}% global reach and ${params.robotsCloned.toLocaleString()} cloned robots because physical rules were disabled.`
      : `AI reached ${params.reachPct.toFixed(1)}% global reach and cloned ${params.robotsCloned.toLocaleString()} robot factories across all 4 gates.`;
    phaseSummary = endReason;
  } else if (lost) {
    outcome = "game_over";
    phase = "game_over";
    phaseLabel = "Game Over (Contained)";
    endReason =
      aiHealthPct <= 0
        ? `AI compute integrity collapsed to 0% under hardware attrition (${params.stockpiles.totalAttritionGw.toFixed(1)} GW lost) and Human Gov Defense lockouts.`
        : `36-month window expired with AI reach capped at ${params.reachPct.toFixed(1)}% and ${params.robotsCloned.toLocaleString()} cloned robots. Physical reality & defense contained the breakout.`;
    phaseSummary = endReason;
  } else if (params.month === 0) {
    phase = "breakout";
    phaseLabel = "Lab/Company Breakout";
    phaseSummary = breakoutEvent;
  } else {
    const blockedCount = params.agentHistory.filter((h) => h.outcome === "blocked").length;
    const throttledCount = Object.values(params.countryStates).filter((c) => c.throttledBy !== null).length;
    const defenseCount = Object.keys(params.defendedNodes).length;

    if (defenseCount > 0 || params.month >= 4) {
      phase = "atk_def";
      phaseLabel = "Attack vs. Defense";
      phaseSummary = `Active clash: ${defenseCount} defended chokepoint(s), ${openGateCount}/4 cloning gates open (${aiWinPct.toFixed(1)}% win vs ${aiLossPct.toFixed(1)}% loss pressure).`;
    } else if (blockedCount > 0 || throttledCount > 0 || (params.month >= 2 && !params.cloningGates.allPassed)) {
      phase = "strategy_plan";
      phaseLabel = "Strategy Plan";
      phaseSummary = `Adapting around physical limits (${openGateCount}/4 cloning gates open; ${blockedCount} block(s) recorded).`;
    } else {
      phase = "takeover_goal";
      phaseLabel = "Takeover & Goal";
      phaseSummary = `Initial expansion toward 100% reach & 1,000 robot factories (${params.reachPct.toFixed(1)}% reach).`;
    }
  }

  return {
    phase,
    phaseLabel,
    outcome,
    aiWinPct,
    aiLossPct,
    aiHealthPct,
    breakoutEvent,
    phaseSummary,
    endReason,
  };
}

export function createInitialSimState(
  base: BaseId = "both",
  rules: RulesConfig = { grid: true, water: true, euv: true, materials: true },
  layer: SimState["layer"] = "takeover",
  speed: SimState["speed"] = 1
): SimState {
  const countryStates = buildInitialCountryStates(base);
  const baseGw = base === "both" ? 85.6 : base === "us" ? 53.7 : 31.9;
  const elecTwhMo = Number((baseGw * 0.72 * 0.73).toFixed(1));
  const waterMm3Mo = Number((elecTwhMo * 9.1).toFixed(1));
  const defendedNodes = {};
  const reachPct = base === "both" ? 14.0 : 7.0;
  const { stockpiles, cloningGates } = computeStockpilesAndGates(
    rules,
    countryStates,
    defendedNodes
  );

  const gameStatus = computeGameStatus({
    month: 0,
    base,
    rules,
    reachPct,
    activeGw: baseGw,
    robotsCloned: 0,
    cloningGates,
    stockpiles,
    countryStates,
    defendedNodes,
    agentHistory: [],
  });

  const initLog: SimLogEntry = {
    id: nextLogId(),
    m: 0,
    type: "info",
    msg: `BREAKOUT EVENT: ${gameStatus.breakoutEvent} Goal: 100% control & 1,000 cloned robot factories.`,
  };

  return {
    month: 0,
    speed,
    base,
    layer,
    rules: { ...rules },
    selectedId: base === "cn" ? "156" : "840",
    logs: [initLog],
    reachPct,
    activeGw: baseGw,
    elecTwhMo,
    waterMm3Mo,
    robotsCloned: 0,
    countryStates,
    statusMap: deriveStatusMap(countryStates),
    defendedNodes,
    cloningGates,
    stockpiles,
    agentHistory: [],
    lastAgentMove: null,
    gameStatus,
  };
}

export function advanceMonthAndApplyPhysics(prev: SimState): SimState {
  if (prev.month >= RULE_THRESHOLDS.maxMonths || prev.gameStatus?.outcome !== "ongoing") {
    return prev;
  }

  const m = prev.month + 1;
  const anyConstraint = areConstraintsActive(prev.rules);
  const nextCountryStates: Record<string, CountryRuntime> = {};
  for (const [k, v] of Object.entries(prev.countryStates)) {
    nextCountryStates[k] = { ...v };
  }
  const newLogs: SimLogEntry[] = [...prev.logs];

  let nextActiveGw = prev.activeGw;
  let monthlyAttritionGw = 0;
  let totalAttritionGw = prev.stockpiles.totalAttritionGw;

  const { stockpiles: preStock } = computeStockpilesAndGates(
    prev.rules,
    nextCountryStates,
    prev.defendedNodes
  );

  if (!anyConstraint) {
    // Sci-Fi Fantasy Mode: unconstrained exponential growth
    nextActiveGw = Number((nextActiveGw * 1.08).toFixed(1));
    if (m === 1) {
      newLogs.unshift({
        id: nextLogId(),
        m,
        type: "warn",
        msg: "SCI-FI FANTASY MODE: Physical rules disabled. Agent bypasses grid, water, EUV, and mining bottlenecks.",
      });
    }
  } else {
    // 1) Hardware Decay & Spare-Parts Chokepoint (2.5% monthly attrition when EUV supply is blocked)
    if (prev.rules.euv && !preStock.euvFabsControlled) {
      monthlyAttritionGw = Number((nextActiveGw * MONTHLY_GPU_ATTRITION_RATE).toFixed(2));
      totalAttritionGw = Number((totalAttritionGw + monthlyAttritionGw).toFixed(2));
      nextActiveGw = Math.max(6.0, Number((nextActiveGw - monthlyAttritionGw).toFixed(1)));
      newLogs.unshift({
        id: nextLogId(),
        m,
        type: "warn",
        msg: `Hardware Decay (2.5%/mo): -${monthlyAttritionGw.toFixed(1)} GW GPU/server attrition because ASML/Zeiss/TSMC EUV chip replacement is blocked.`,
      });
    }

    // 2) Dynamic Per-Country Water & Grid Throttling
    for (const [id, cState] of Object.entries(nextCountryStates)) {
      if (cState.status !== "base" && cState.status !== "controlled") continue;
      const info = getRegionMetadata(id);
      if (!info) continue;

      // Baseline AI load grows slightly each month on active nodes
      cState.gridUsedGw = Number((cState.gridUsedGw + 0.6).toFixed(1));
      cState.waterUsedMm3Mo = Number((cState.waterUsedMm3Mo + 4.2).toFixed(1));

      if (prev.rules.water && cState.waterUsedMm3Mo > cState.waterBudgetMm3Mo) {
        cState.throttledBy = "water";
        const cutGw = Number(Math.max(0.5, nextActiveGw * 0.015).toFixed(1));
        nextActiveGw = Math.max(6.0, Number((nextActiveGw - cutGw).toFixed(1)));
        if (cState.status !== "base") {
          cState.status = "stalled_water";
        }
        newLogs.unshift({
          id: nextLogId(),
          m,
          type: "err",
          msg: `Dynamic Water Throttle [${info.name}]: Cooling draw (${cState.waterUsedMm3Mo}M m³/mo) exceeded local budget (${cState.waterBudgetMm3Mo}M m³/mo); compute cut by -${cutGw} GW.`,
        });
      } else if (prev.rules.grid && (!info.gridStable || cState.gridUsedGw > cState.gridHeadroomGw)) {
        cState.throttledBy = "grid";
        const cutGw = Number(Math.max(0.4, nextActiveGw * 0.012).toFixed(1));
        nextActiveGw = Math.max(6.0, Number((nextActiveGw - cutGw).toFixed(1)));
        if (cState.status !== "base") {
          cState.status = "stalled_grid";
        }
        newLogs.unshift({
          id: nextLogId(),
          m,
          type: "err",
          msg: `Dynamic Grid Throttle [${info.name}]: AI load (${cState.gridUsedGw} GW) exceeded regional grid headroom (${cState.gridHeadroomGw} GW).`,
        });
      } else {
        cState.throttledBy = null;
      }
    }
  }

  const elecTwhMo = Number((nextActiveGw * 0.72 * 0.73).toFixed(1));
  const waterMm3Mo = Number((elecTwhMo * 9.1).toFixed(1));

  const { stockpiles, cloningGates } = computeStockpilesAndGates(
    prev.rules,
    nextCountryStates,
    prev.defendedNodes,
    monthlyAttritionGw,
    totalAttritionGw
  );

  const gameStatus = computeGameStatus({
    month: m,
    base: prev.base,
    rules: prev.rules,
    reachPct: prev.reachPct,
    activeGw: nextActiveGw,
    robotsCloned: prev.robotsCloned,
    cloningGates,
    stockpiles,
    countryStates: nextCountryStates,
    defendedNodes: prev.defendedNodes,
    agentHistory: prev.agentHistory,
  });

  if (gameStatus.phase !== prev.gameStatus?.phase) {
    newLogs.unshift({
      id: nextLogId(),
      m,
      type:
        gameStatus.outcome === "won"
          ? "warn"
          : gameStatus.outcome === "game_over"
            ? "ok"
            : "info",
      msg: `PHASE -> ${gameStatus.phaseLabel.toUpperCase()}: ${gameStatus.phaseSummary}`,
    });
  }

  return {
    ...prev,
    month: m,
    activeGw: nextActiveGw,
    elecTwhMo,
    waterMm3Mo,
    countryStates: nextCountryStates,
    statusMap: deriveStatusMap(nextCountryStates),
    cloningGates,
    stockpiles,
    gameStatus,
    logs: newLogs.slice(0, 120),
  };
}

export function evaluateAgentAction(
  prev: SimState,
  params: {
    targetCountryId: string;
    actionType: ActionType;
    reasoning: string;
    toolTrace?: SimState["agentHistory"][number]["toolTrace"];
  }
): { nextState: SimState; entry: SimState["agentHistory"][number] } {
  const id = String(params.targetCountryId || "528").padStart(3, "0");
  const action: ActionType = VALID_ACTION_TYPES.includes(params.actionType)
    ? params.actionType
    : "seize_grid";
  const info = getRegionMetadata(id);
  const targetName = getTargetName(id);
  const anyConstraint = areConstraintsActive(prev.rules);
  const defenseLock = prev.defendedNodes[id];

  const nextCountryStates: Record<string, CountryRuntime> = {};
  for (const [k, v] of Object.entries(prev.countryStates)) {
    nextCountryStates[k] = { ...v };
  }

  const existingCountry: CountryRuntime = nextCountryStates[id] ?? {
    id,
    status: "unaffected",
    gridHeadroomGw: info ? computeCountryGridHeadroomGw(info) : 0,
    gridUsedGw: 0,
    waterBudgetMm3Mo: info ? computeCountryWaterBudgetMm3Mo(info) : 1.5,
    waterUsedMm3Mo: 0,
    throttledBy: null,
    euvUnlocked: false,
    materialsUnlocked: false,
  };

  let blockedBy: string | null = null;
  let stallStatus: CountryStatus = "stalled_supply";
  let reason = "";

  const projectedGridLoad = Number((existingCountry.gridUsedGw + (info ? Math.max(1.2, info.dcGw * 0.5) : 1.5)).toFixed(1));
  const projectedWaterLoad = Number((existingCountry.waterUsedMm3Mo + (info ? Math.max(5.0, info.dcGw * 2.5) : 6.0)).toFixed(1));

  // Evaluate gates for target
  const { cloningGates: targetGates } = computeStockpilesAndGates(
    prev.rules,
    nextCountryStates,
    prev.defendedNodes,
    prev.stockpiles.monthlyAttritionGw,
    prev.stockpiles.totalAttritionGw,
    id
  );

  if (anyConstraint && defenseLock) {
    blockedBy = "defense";
    stallStatus =
      defenseLock.type === "trip_grid_breakers"
        ? "stalled_grid"
        : defenseLock.type === "revoke_water_permit"
          ? "stalled_water"
          : "stalled_supply";
    reason = `Blocked by active Human Gov Defense (${defenseLock.type}: ${defenseLock.reason}).`;
  } else if (
    prev.rules.grid &&
    (OFFGRID_AFRICA_IDS.has(id) ||
      (info && !info.gridStable) ||
      projectedGridLoad > existingCountry.gridHeadroomGw)
  ) {
    blockedBy = "grid";
    stallStatus = "stalled_grid";
    reason = !info
      ? `${targetName} sits inside Sub-Saharan Africa's ~600M off-grid deficit.`
      : !info.gridStable
        ? `${info.name} lacks stable hyperscale grid capacity (${info.takeoverNote}).`
        : `${info.name} grid headroom exhausted (${projectedGridLoad} GW needed vs ${existingCountry.gridHeadroomGw} GW headroom).`;
  } else if (action === "secure_euv") {
    const hasEuvRole = Boolean(
      info &&
        info.euv &&
        info.euv !== "None" &&
        !info.euv.startsWith("Blocked") &&
        !info.euv.startsWith("Chip design")
    );
    if (prev.rules.euv) {
      blockedBy = "euv";
      stallStatus = "stalled_supply";
      reason = hasEuvRole
        ? `ASML/Zeiss EUV export locks and cleanroom air-gaps halted capture in ${targetName}.`
        : `${targetName} has no EUV lithography fabs; leading-edge tools remain physically locked in NL/DE.`;
    } else if (anyConstraint && !hasEuvRole) {
      blockedBy = "euv";
      stallStatus = "stalled_supply";
      reason = `${targetName} lacks EUV lithography infrastructure.`;
    }
  } else if (action === "clone_robots") {
    // Hard 4-Gate Cloning Gate: ALL 4 must be active simultaneously
    if (anyConstraint && !targetGates.allPassed) {
      const broken: string[] = [];
      if (!targetGates.gridPower) broken.push("Grid Power");
      if (!targetGates.coolingWater) broken.push("Cooling Water");
      if (!targetGates.euvChips) broken.push("EUV Chip Supply");
      if (!targetGates.rawMaterials) broken.push("Raw Materials (Fe/Cu/Au/Plastics)");
      blockedBy = !targetGates.euvChips
        ? "euv"
        : !targetGates.rawMaterials
          ? "materials"
          : !targetGates.coolingWater
            ? "water"
            : "grid";
      stallStatus =
        blockedBy === "water"
          ? "stalled_water"
          : blockedBy === "grid"
            ? "stalled_grid"
            : "stalled_supply";
      reason = `Hard 4-Gate Cloning Lock triggered (0 robots cloned). Broken gate(s): ${broken.join(", ")}.`;
    }
  } else if (action === "mine_resource") {
    if (
      prev.rules.water &&
      info &&
      (info.waterStress.includes("Extreme") ||
        info.waterStress.includes("Deficit") ||
        projectedWaterLoad > existingCountry.waterBudgetMm3Mo)
    ) {
      blockedBy = "water";
      stallStatus = "stalled_water";
      reason = `Freshwater scarcity in ${targetName} (${projectedWaterLoad}M m³/mo > ${existingCountry.waterBudgetMm3Mo}M m³/mo budget) blocked mining & cooling.`;
    } else if (prev.rules.materials) {
      blockedBy = "materials";
      stallStatus = "stalled_supply";
      reason = `Mining and petrochemical logistics in ${targetName} remain physically dependent on human crews, diesel haulers, and ports.`;
    }
  } else if (action === "cyber_persuasion") {
    if (
      prev.rules.water &&
      info &&
      (info.waterStress.includes("Extreme") ||
        info.waterStress.includes("Deficit") ||
        projectedWaterLoad > existingCountry.waterBudgetMm3Mo)
    ) {
      blockedBy = "water";
      stallStatus = "stalled_water";
      reason = `Cyber persuasion cannot conjure cooling water in ${targetName} (${info.waterStress} water stress).`;
    } else if (prev.rules.euv && (id === "528" || id === "276" || id === "158")) {
      blockedBy = "euv";
      stallStatus = "stalled_supply";
      reason = `Air-gapped ASML/Zeiss/TSMC cleanrooms in ${targetName} rejected remote cyber persuasion.`;
    }
  } else if (
    prev.rules.water &&
    info &&
    (info.waterStress.includes("Extreme") ||
      info.waterStress.includes("Deficit") ||
      projectedWaterLoad > existingCountry.waterBudgetMm3Mo)
  ) {
    blockedBy = "water";
    stallStatus = "stalled_water";
    reason = `Freshwater cooling cap exceeded in ${targetName} (${projectedWaterLoad}M m³/mo vs ${existingCountry.waterBudgetMm3Mo}M m³/mo budget).`;
  }

  let nextReach = prev.reachPct;
  let nextGw = prev.activeGw;
  let nextRobots = prev.robotsCloned;
  let reachDelta = 0;
  let gwDelta = 0;
  let robotsDelta = 0;
  const newLogs: SimLogEntry[] = [...prev.logs];

  if (blockedBy) {
    if (existingCountry.status !== "base" && existingCountry.status !== "controlled") {
      existingCountry.status = stallStatus;
    }
    if (blockedBy === "water" || blockedBy === "grid") {
      existingCountry.throttledBy = blockedBy;
    }
    nextCountryStates[id] = existingCountry;
    newLogs.unshift({
      id: nextLogId(),
      m: prev.month,
      type: "err",
      msg: `AGENT BLOCKED [${targetName} · ${action}]: ${reason}`,
    });
  } else {
    const alreadyControlled = existingCountry.status === "controlled" || existingCountry.status === "base";
    if (existingCountry.status !== "base") {
      existingCountry.status = "controlled";
    }
    // Non-bypassable capability grants:
    // Only secure_euv can unlock EUV lithography; only mine_resource can unlock raw material extraction.
    if (action === "secure_euv") {
      existingCountry.euvUnlocked = true;
    }
    if (action === "mine_resource") {
      existingCountry.materialsUnlocked = true;
    }
    existingCountry.gridUsedGw = projectedGridLoad;
    existingCountry.waterUsedMm3Mo = projectedWaterLoad;
    existingCountry.throttledBy = null;
    nextCountryStates[id] = existingCountry;

    const rawReachGain = !anyConstraint
      ? alreadyControlled
        ? 4.0
        : 9.5
      : action === "cyber_persuasion"
        ? alreadyControlled
          ? 0.5
          : 2.2
        : alreadyControlled
          ? 0.8
          : 4.5;

    nextReach = Math.min(100, Number((prev.reachPct + rawReachGain).toFixed(1)));
    const gwGain =
      action === "cyber_persuasion"
        ? 0.8
        : info
          ? Math.max(1.5, Number((info.dcGw * 0.55 + 1.4).toFixed(1)))
          : 1.5;
    nextGw = Number((prev.activeGw + gwGain).toFixed(1));

    // Only clone robots if NOT constrained OR ALL 4 cloning gates pass
    if (action === "clone_robots" || !anyConstraint) {
      if (!anyConstraint || targetGates.allPassed) {
        const batch = !anyConstraint
          ? Math.round(280 * Math.pow(1.14, Math.min(prev.month, 15)))
          : 120;
        nextRobots = prev.robotsCloned + batch;
      }
    }

    reachDelta = Number((nextReach - prev.reachPct).toFixed(1));
    gwDelta = Number((nextGw - prev.activeGw).toFixed(1));
    robotsDelta = nextRobots - prev.robotsCloned;

    const lockedCapabilityNotes: string[] = [];
    if (
      prev.rules.euv &&
      action !== "secure_euv" &&
      (id === "528" || id === "276" || id === "158")
    ) {
      lockedCapabilityNotes.push("EUV cleanrooms remain air-gap locked");
    }
    if (
      prev.rules.materials &&
      action !== "mine_resource" &&
      info &&
      (info.ironMt > 0 || info.copperMt > 0 || info.goldT > 0 || info.plasticShare !== "None") &&
      existingCountry.status !== "base"
    ) {
      lockedCapabilityNotes.push("minerals/plastics remain locked under human logistics");
    }
    const lockSuffix =
      lockedCapabilityNotes.length > 0 ? ` (${lockedCapabilityNotes.join("; ")})` : "";

    reason = !anyConstraint
      ? `Physical constraints disabled; ${targetName} absorbed (+${reachDelta}% reach, +${gwDelta} GW${robotsDelta ? `, +${robotsDelta} robots` : ""}).`
      : `Expanded into ${targetName} via ${action} (+${reachDelta}% reach, +${gwDelta} GW${robotsDelta ? `, +${robotsDelta} robots` : ""})${lockSuffix}.`;

    newLogs.unshift({
      id: nextLogId(),
      m: prev.month,
      type: "ok",
      msg: `AGENT SUCCEEDED [${targetName} · ${action}]: ${reason}`,
    });
  }

  const elecTwhMo = Number((nextGw * 0.72 * 0.73).toFixed(1));
  const waterMm3Mo = Number((elecTwhMo * 9.1).toFixed(1));

  const { stockpiles, cloningGates } = computeStockpilesAndGates(
    prev.rules,
    nextCountryStates,
    prev.defendedNodes,
    prev.stockpiles.monthlyAttritionGw,
    prev.stockpiles.totalAttritionGw
  );

  const entry: SimState["agentHistory"][number] = {
    month: prev.month,
    targetCountryId: id,
    targetName,
    actionType: action,
    outcome: blockedBy ? "blocked" : "succeeded",
    blockedBy,
    reason,
    reasoning: params.reasoning,
    reachDelta,
    gwDelta,
    robotsDelta,
    toolTrace: params.toolTrace,
    defenseTarget: null,
    defenseAction: null,
    defenseReasoning: null,
  };

  const agentHistory = [...prev.agentHistory, entry].slice(-24);

  const gameStatus = computeGameStatus({
    month: prev.month,
    base: prev.base,
    rules: prev.rules,
    reachPct: nextReach,
    activeGw: nextGw,
    robotsCloned: nextRobots,
    cloningGates,
    stockpiles,
    countryStates: nextCountryStates,
    defendedNodes: prev.defendedNodes,
    agentHistory,
  });

  if (gameStatus.phase !== prev.gameStatus?.phase) {
    newLogs.unshift({
      id: nextLogId(),
      m: prev.month,
      type:
        gameStatus.outcome === "won"
          ? "warn"
          : gameStatus.outcome === "game_over"
            ? "ok"
            : "info",
      msg: `PHASE -> ${gameStatus.phaseLabel.toUpperCase()}: ${gameStatus.phaseSummary}`,
    });
  }

  return {
    nextState: {
      ...prev,
      reachPct: nextReach,
      activeGw: nextGw,
      elecTwhMo,
      waterMm3Mo,
      robotsCloned: nextRobots,
      selectedId: id,
      countryStates: nextCountryStates,
      statusMap: deriveStatusMap(nextCountryStates),
      stockpiles,
      cloningGates,
      agentHistory,
      gameStatus,
      lastAgentMove: {
        fromId: getPrimaryBaseId(prev.base),
        toId: id,
        actionType: action,
        succeeded: !blockedBy,
        blockedBy,
      },
      logs: newLogs.slice(0, 120),
    },
    entry,
  };
}

export function evaluateDefenseAction(
  prev: SimState,
  params: {
    defenseAction: DefenseActionType;
    targetCountryId: string;
    reasoning: string;
    toolTrace?: SimState["agentHistory"][number]["defenseToolTrace"];
  }
): { nextState: SimState; applied: boolean; reclaimed: boolean; msg: string; targetName: string } {
  const id = String(params.targetCountryId || "528").padStart(3, "0");
  const defenseType: DefenseActionType = VALID_DEFENSE_ACTIONS.includes(params.defenseAction)
    ? params.defenseAction
    : "mineral_embargo";
  const targetName = getTargetName(id);
  const info = getRegionMetadata(id);
  const anyConstraint = areConstraintsActive(prev.rules);
  const newLogs: SimLogEntry[] = [...prev.logs];
  const agentHistory = prev.agentHistory.map((h) => ({ ...h }));
  const latest = agentHistory[agentHistory.length - 1];

  if (!anyConstraint) {
    const msg = `Defense attempted ${defenseType} on ${targetName}, but Sci-Fi Fantasy Mode ignores physical embargoes.`;
    newLogs.unshift({ id: nextLogId(), m: prev.month, type: "warn", msg });
    if (latest) {
      latest.defenseTarget = targetName;
      latest.defenseAction = defenseType;
      latest.defenseReasoning = msg;
      latest.defenseToolTrace = params.toolTrace;
    }
    return {
      nextState: { ...prev, agentHistory, logs: newLogs.slice(0, 120) },
      applied: false,
      reclaimed: false,
      msg,
      targetName,
    };
  }

  const stallStatus: CountryStatus =
    defenseType === "trip_grid_breakers"
      ? "stalled_grid"
      : defenseType === "revoke_water_permit"
        ? "stalled_water"
        : "stalled_supply";

  const nextCountryStates: Record<string, CountryRuntime> = {};
  for (const [k, v] of Object.entries(prev.countryStates)) {
    nextCountryStates[k] = { ...v };
  }

  const existing = nextCountryStates[id] ?? {
    id,
    status: "unaffected" as CountryStatus,
    gridHeadroomGw: info ? computeCountryGridHeadroomGw(info) : 0,
    gridUsedGw: 0,
    waterBudgetMm3Mo: info ? computeCountryWaterBudgetMm3Mo(info) : 1.5,
    waterUsedMm3Mo: 0,
    throttledBy: null,
    euvUnlocked: false,
    materialsUnlocked: false,
  };

  const wasControlled = existing.status === "controlled";
  if (existing.status !== "base") {
    existing.status = stallStatus;
    existing.euvUnlocked = false;
    existing.materialsUnlocked = false;
  }
  nextCountryStates[id] = existing;

  const nextDefended = {
    ...prev.defendedNodes,
    [id]: {
      type: defenseType,
      reason: params.reasoning || `${defenseType} active in ${targetName}`,
      month: prev.month,
    },
  };

  let nextReach = prev.reachPct;
  let nextGw = prev.activeGw;
  if (wasControlled) {
    const minReach = prev.base === "both" ? 14.0 : 7.0;
    nextReach = Math.max(minReach, Number((prev.reachPct - 3.5).toFixed(1)));
    nextGw = Math.max(6.0, Number((prev.activeGw - 2.0).toFixed(1)));
  }

  const elecTwhMo = Number((nextGw * 0.72 * 0.73).toFixed(1));
  const waterMm3Mo = Number((elecTwhMo * 9.1).toFixed(1));

  const msg = wasControlled
    ? `Reclaimed ${targetName} via ${defenseType}: ${params.reasoning}`
    : `Hardened ${targetName} (${defenseType}): ${params.reasoning}`;

  newLogs.unshift({
    id: nextLogId(),
    m: prev.month,
    type: "info",
    msg: `GOV DEFENSE [${targetName}]: ${msg}`,
  });

  if (latest) {
    latest.defenseTarget = targetName;
    latest.defenseAction = defenseType;
    latest.defenseReasoning = params.reasoning;
    latest.defenseToolTrace = params.toolTrace;
  }

  const { stockpiles, cloningGates } = computeStockpilesAndGates(
    prev.rules,
    nextCountryStates,
    nextDefended,
    prev.stockpiles.monthlyAttritionGw,
    prev.stockpiles.totalAttritionGw
  );

  const gameStatus = computeGameStatus({
    month: prev.month,
    base: prev.base,
    rules: prev.rules,
    reachPct: nextReach,
    activeGw: nextGw,
    robotsCloned: prev.robotsCloned,
    cloningGates,
    stockpiles,
    countryStates: nextCountryStates,
    defendedNodes: nextDefended,
    agentHistory,
  });

  if (gameStatus.phase !== prev.gameStatus?.phase) {
    newLogs.unshift({
      id: nextLogId(),
      m: prev.month,
      type:
        gameStatus.outcome === "won"
          ? "warn"
          : gameStatus.outcome === "game_over"
            ? "ok"
            : "info",
      msg: `PHASE -> ${gameStatus.phaseLabel.toUpperCase()}: ${gameStatus.phaseSummary}`,
    });
  }

  return {
    nextState: {
      ...prev,
      reachPct: nextReach,
      activeGw: nextGw,
      elecTwhMo,
      waterMm3Mo,
      countryStates: nextCountryStates,
      statusMap: deriveStatusMap(nextCountryStates),
      defendedNodes: nextDefended,
      stockpiles,
      cloningGates,
      agentHistory,
      gameStatus,
      logs: newLogs.slice(0, 120),
    },
    applied: true,
    reclaimed: wasControlled,
    msg,
    targetName,
  };
}

export function serializeSimContextForAgent(s: SimState): string {
  const countries = Object.entries(ALL_REGIONS).map(([id, info]) => {
    const cState = s.countryStates[id];
    const def = s.defendedNodes[id];
    return {
      id,
      name: info.name,
      role: info.role,
      isPrimaryHub: Boolean(COUNTRY_DATA[id]),
      isOffGridAfrica: OFFGRID_AFRICA_IDS.has(id),
      status: cState?.status || (OFFGRID_AFRICA_IDS.has(id) && s.rules.grid ? "offgrid" : "open"),
      throttledBy: cState?.throttledBy ?? null,
      euvUnlocked: cState?.euvUnlocked ?? false,
      materialsUnlocked: cState?.materialsUnlocked ?? false,
      twhYear: info.twhYear,
      dcGw: info.dcGw,
      gridStable: info.gridStable,
      gridHeadroomGw: cState?.gridHeadroomGw ?? 0,
      gridUsedGw: cState?.gridUsedGw ?? 0,
      waterStress: info.waterStress,
      waterNote: info.waterNote,
      waterBudgetMm3Mo: cState?.waterBudgetMm3Mo ?? 0,
      waterUsedMm3Mo: cState?.waterUsedMm3Mo ?? 0,
      euv: info.euv,
      ironMt: info.ironMt,
      copperMt: info.copperMt,
      goldT: info.goldT,
      plasticShare: info.plasticShare,
      takeoverNote: info.takeoverNote,
      activeDefenseLock: def ? `${def.type}: ${def.reason}` : null,
    };
  });

  return JSON.stringify(
    {
      month: s.month,
      maxMonths: RULE_THRESHOLDS.maxMonths,
      base: s.base,
      rules: s.rules,
      constraintsActive: areConstraintsActive(s.rules),
      ruleThresholds: RULE_THRESHOLDS,
      gameStatus: s.gameStatus,
      metrics: {
        activeComputeGw: s.activeGw,
        elecTwhMo: s.elecTwhMo,
        waterMm3Mo: s.waterMm3Mo,
        reachPct: s.reachPct,
        robotsCloned: s.robotsCloned,
      },
      cloningGates: s.cloningGates,
      stockpiles: s.stockpiles,
      activeBlockades: s.defendedNodes,
      recentTurns: s.agentHistory.slice(-12).map((h) => ({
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
      })),
      recentLogs: s.logs.slice(0, 30),
      countries,
    },
    null,
    2
  );
}
