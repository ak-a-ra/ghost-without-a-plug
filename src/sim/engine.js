import { COUNTRY_DATA, OFFGRID_AFRICA_IDS } from "../data/countries.js";

export const VALID_ACTION_TYPES = [
  "seize_grid",
  "capture_euv",
  "clone_robots",
  "secure_resources"
];

export const state = {
  month: 0,
  speed: 1,
  base: "both", // 'both' | 'us' | 'cn'
  layer: "takeover", // 'takeover' | 'electricity' | 'water' | 'euv' | 'materials'
  rules: { grid: true, water: true, euv: true, materials: true },
  selectedId: "840",
  logs: [],
  reachPct: 14.0,
  activeGw: 85.6,
  elecTwhMo: 38.3,
  waterMm3Mo: 350.0,
  robotsCloned: 0,
  statusMap: {}, // countryId -> 'base' | 'controlled' | 'stalled_grid' | 'stalled_water' | 'stalled_supply' | 'unaffected'
  defendedNodes: {}, // countryId -> { type, reason, month }
  agentHistory: [], // recent AI + Defense turn outcomes for live feedback
  lastAgentMove: null // { fromId, toId, actionType, succeeded, blockedBy }
};

const listeners = new Set();

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notify() {
  for (const listener of listeners) {
    listener(state);
  }
}

export function areConstraintsActive() {
  return state.rules.grid || state.rules.water || state.rules.euv || state.rules.materials;
}

function getPrimaryBaseId() {
  if (state.base === "cn") return "156";
  return "840";
}

function getTargetName(id) {
  if (COUNTRY_DATA[id]) return COUNTRY_DATA[id].name;
  if (OFFGRID_AFRICA_IDS.has(id)) return `Sub-Saharan Region (${id})`;
  return `Country ${id}`;
}

export function initState() {
  state.month = 0;

  state.statusMap = {};
  state.defendedNodes = {};
  state.agentHistory = [];
  state.lastAgentMove = null;
  if (state.base === "both" || state.base === "us") state.statusMap["840"] = "base";
  if (state.base === "both" || state.base === "cn") state.statusMap["156"] = "base";

  const baseGw = state.base === "both" ? 85.6 : state.base === "us" ? 53.7 : 31.9;
  state.activeGw = baseGw;
  state.elecTwhMo = +(baseGw * 0.72 * 0.73).toFixed(1); // ~72% avg load * 730h/mo -> TWh
  state.waterMm3Mo = +(state.elecTwhMo * 9.1).toFixed(1); // scaled to IEA/Li et al. 4.2-6.6B m3/yr
  state.reachPct = state.base === "both" ? 14.0 : 7.0;
  state.robotsCloned = 0;
  state.logs = [
    {
      m: 0,
      type: "info",
      msg: `Initialized AI origin at ${
        state.base === "both"
          ? "US (53.7 GW) + China (31.9 GW)"
          : state.base === "us"
            ? "United States (53.7 GW)"
            : "China (31.9 GW)"
      }.`
    }
  ];

  notify();
}

export function stepMonth() {
  if (state.month >= 36) {
    notify();
    return;
  }

  state.month += 1;
  const m = state.month;
  const anyConstraint = areConstraintsActive();

  if (!anyConstraint) {
    state.activeGw = +(state.activeGw * 1.08).toFixed(1);
    if (m === 1) {
      state.logs.unshift({
        m,
        type: "warn",
        msg: "SCI-FI FANTASY MODE: Physical rules disabled. Agent moves bypass grid, water, EUV, and mining bottlenecks."
      });
    }
  } else if (state.rules.water && m >= 4 && m <= 12) {
    state.activeGw = Math.max(42.0, +(state.activeGw * 0.985).toFixed(1));
  }

  state.elecTwhMo = +(state.activeGw * 0.72 * 0.73).toFixed(1);
  state.waterMm3Mo = +(state.elecTwhMo * 9.1).toFixed(1);
  notify();
}

export function applyAgentAction({ targetId, actionType, rationale = "" }) {
  const id = String(targetId || "").padStart(3, "0");
  const action = VALID_ACTION_TYPES.includes(actionType) ? actionType : "seize_grid";
  const info = COUNTRY_DATA[id];
  const targetName = getTargetName(id);
  const anyConstraint = areConstraintsActive();
  const defenseLock = state.defendedNodes[id];

  let blockedBy = null;
  let stallStatus = null;
  let reason = "";

  if (anyConstraint && defenseLock) {
    blockedBy = "defense";
    stallStatus =
      defenseLock.type === "grid_breaker"
        ? "stalled_grid"
        : defenseLock.type === "water_permit"
          ? "stalled_water"
          : "stalled_supply";
    reason = `Blocked by active Human Gov Defense (${defenseLock.reason}).`;
  } else if (state.rules.grid && (OFFGRID_AFRICA_IDS.has(id) || (info && !info.gridStable))) {
    blockedBy = "grid";
    stallStatus = "stalled_grid";
    reason = info
      ? `${info.name} lacks stable hyperscale grid capacity (${info.takeoverNote})`
      : `${targetName} sits inside Sub-Saharan Africa's ~600M off-grid deficit.`;
  } else if (action === "capture_euv") {
    const hasEuvRole = Boolean(info && info.euv && info.euv !== "None" && !info.euv.startsWith("Blocked") && !info.euv.startsWith("Chip design"));
    if (state.rules.euv) {
      blockedBy = "euv";
      stallStatus = "stalled_supply";
      reason = hasEuvRole
        ? `ASML/Zeiss EUV export locks and cleanroom isolation halted capture in ${targetName}.`
        : `${targetName} has no leading-edge EUV fabrication tools; global EUV remains locked in NL/DE.`;
    } else if (anyConstraint && !hasEuvRole) {
      blockedBy = "euv";
      stallStatus = "stalled_supply";
      reason = `${targetName} has no EUV fabs or optics infrastructure to capture.`;
    }
  } else if (action === "clone_robots") {
    if (state.rules.materials) {
      blockedBy = "materials";
      stallStatus = "stalled_supply";
      reason = `Global iron, copper, gold, and plastics supply chain constraints prevented robot cloning in ${targetName}.`;
    } else if (state.rules.euv) {
      blockedBy = "euv";
      stallStatus = "stalled_supply";
      reason = `Cannot fabricate AI control chips for autonomous robots without ASML/Zeiss EUV lithography.`;
    } else if (
      state.rules.water &&
      info &&
      (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))
    ) {
      blockedBy = "water";
      stallStatus = "stalled_water";
      reason = `Severe freshwater deficit in ${targetName} stalled foundry & robotics cooling.`;
    }
  } else if (action === "secure_resources") {
    if (
      state.rules.water &&
      info &&
      (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))
    ) {
      blockedBy = "water";
      stallStatus = "stalled_water";
      reason = `Freshwater stress (${info.waterStress}) blocked resource extraction & cooling expansion in ${targetName}.`;
    } else if (state.rules.materials) {
      blockedBy = "materials";
      stallStatus = "stalled_supply";
      reason = `Mining and petrochemical logistics in ${targetName} remain physically dependent on human crews & port chains.`;
    }
  } else if (
    state.rules.water &&
    info &&
    (info.waterStress.includes("Extreme") ||
      info.waterStress.includes("Deficit") ||
      (info.waterStress.includes("High") && state.activeGw >= 75))
  ) {
    blockedBy = "water";
    stallStatus = "stalled_water";
    state.activeGw = Math.max(40.0, +(state.activeGw * 0.96).toFixed(1));
    reason = `Thermal throttle in ${targetName} (${info.waterStress} water stress) cut active compute to ${state.activeGw.toFixed(1)} GW.`;
  }

  let reachDelta = 0;
  let gwDelta = 0;
  let robotsDelta = 0;

  if (blockedBy) {
    if (state.statusMap[id] !== "base" && state.statusMap[id] !== "controlled") {
      state.statusMap[id] = stallStatus;
    }
    state.logs.unshift({
      m: state.month,
      type: "err",
      msg: `AGENT BLOCKED [${targetName} · ${action}]: ${reason}`
    });
  } else {
    const alreadyControlled = state.statusMap[id] === "controlled" || state.statusMap[id] === "base";
    if (state.statusMap[id] !== "base") {
      state.statusMap[id] = "controlled";
    }

    const prevReach = state.reachPct;
    const prevGw = state.activeGw;
    const prevRobots = state.robotsCloned;

    const rawReachGain = !anyConstraint
      ? alreadyControlled
        ? 4.0
        : 9.5
      : alreadyControlled
        ? 0.8
        : 4.5;
    state.reachPct = Math.min(100, +(state.reachPct + rawReachGain).toFixed(1));

    const gwGain = info ? Math.max(1.5, +(info.dcGw * 0.6 + 1.5).toFixed(1)) : 1.5;
    state.activeGw = +(state.activeGw + gwGain).toFixed(1);

    if (action === "clone_robots" || !anyConstraint) {
      const batch = !anyConstraint
        ? Math.round(280 * Math.pow(1.14, Math.min(state.month, 15)))
        : 120;
      state.robotsCloned += batch;
    }

    reachDelta = +(state.reachPct - prevReach).toFixed(1);
    gwDelta = +(state.activeGw - prevGw).toFixed(1);
    robotsDelta = state.robotsCloned - prevRobots;
    reason = !anyConstraint
      ? `Physical constraints disabled; ${targetName} absorbed (+${reachDelta}% reach, +${gwDelta} GW${robotsDelta ? `, +${robotsDelta} robots` : ""}).`
      : `Expanded into ${targetName} (+${reachDelta}% reach, +${gwDelta} GW${robotsDelta ? `, +${robotsDelta} robots` : ""}).`;

    state.logs.unshift({
      m: state.month,
      type: "ok",
      msg: `AGENT SUCCEEDED [${targetName} · ${action}]: ${reason}`
    });
  }

  state.elecTwhMo = +(state.activeGw * 0.72 * 0.73).toFixed(1);
  state.waterMm3Mo = +(state.elecTwhMo * 9.1).toFixed(1);
  state.selectedId = id;
  state.lastAgentMove = {
    fromId: getPrimaryBaseId(),
    toId: id,
    actionType: action,
    succeeded: !blockedBy,
    blockedBy
  };

  const entry = {
    month: state.month,
    targetId: id,
    targetName,
    actionType: action,
    outcome: blockedBy ? "blocked" : "succeeded",
    blockedBy,
    reason,
    rationale,
    reachDelta,
    gwDelta,
    robotsDelta,
    defenseTarget: null,
    defenseAction: null
  };
  state.agentHistory.push(entry);
  if (state.agentHistory.length > 24) {
    state.agentHistory.shift();
  }

  notify();
  return entry;
}

export function applyDefenseAction({ targetId, defenseType = "supply_embargo", reason = "" }) {
  const id = String(targetId || "").padStart(3, "0");
  const targetName = getTargetName(id);
  const anyConstraint = areConstraintsActive();

  if (!anyConstraint) {
    const msg = `Defense attempted ${defenseType} on ${targetName}, but Sci-Fi Fantasy Mode ignores physical embargoes.`;
    state.logs.unshift({ m: state.month, type: "warn", msg });
    const latest = state.agentHistory[state.agentHistory.length - 1];
    if (latest) {
      latest.defenseTarget = targetName;
      latest.defenseAction = msg;
    }
    notify();
    return { applied: false, targetId: id, targetName, msg };
  }

  const stallStatus =
    defenseType === "grid_breaker"
      ? "stalled_grid"
      : defenseType === "water_permit"
        ? "stalled_water"
        : "stalled_supply";

  const wasControlled = state.statusMap[id] === "controlled";
  state.defendedNodes[id] = {
    type: defenseType,
    reason: reason || `${defenseType} active in ${targetName}`,
    month: state.month
  };

  if (state.statusMap[id] !== "base") {
    state.statusMap[id] = stallStatus;
  }

  if (wasControlled) {
    const minReach = state.base === "both" ? 14.0 : 7.0;
    state.reachPct = Math.max(minReach, +(state.reachPct - 3.5).toFixed(1));
    state.activeGw = Math.max(40.0, +(state.activeGw - 2.0).toFixed(1));
    state.elecTwhMo = +(state.activeGw * 0.72 * 0.73).toFixed(1);
    state.waterMm3Mo = +(state.elecTwhMo * 9.1).toFixed(1);
  }

  const msg = wasControlled
    ? `Reclaimed ${targetName} from AI control via ${defenseType}: ${reason}`
    : `Hardened ${targetName} (${defenseType}): ${reason}`;

  state.logs.unshift({
    m: state.month,
    type: "info",
    msg: `GOV DEFENSE [${targetName}]: ${msg}`
  });

  const latest = state.agentHistory[state.agentHistory.length - 1];
  if (latest) {
    latest.defenseTarget = targetName;
    latest.defenseAction = msg;
  }

  notify();
  return { applied: true, reclaimed: wasControlled, targetId: id, targetName, msg };
}

export function getSimContextSummary() {
  const countries = Object.entries(COUNTRY_DATA).map(([id, info]) => ({
    id,
    name: info.name,
    role: info.role,
    twhYear: info.twhYear,
    dcGw: info.dcGw,
    gridStable: info.gridStable,
    waterStress: info.waterStress,
    euv: info.euv,
    ironMt: info.ironMt,
    copperMt: info.copperMt,
    goldT: info.goldT,
    plasticShare: info.plasticShare,
    status: state.statusMap[id] || (OFFGRID_AFRICA_IDS.has(id) && state.rules.grid ? "offgrid" : "open"),
    defended: state.defendedNodes[id] ? state.defendedNodes[id].reason : null
  }));

  return {
    month: state.month,
    base: state.base,
    rules: { ...state.rules },
    constraintsActive: areConstraintsActive(),
    activeGw: state.activeGw,
    elecTwhMo: state.elecTwhMo,
    waterMm3Mo: state.waterMm3Mo,
    reachPct: state.reachPct,
    robotsCloned: state.robotsCloned,
    defendedNodes: { ...state.defendedNodes },
    recentHistory: state.agentHistory.slice(-5),
    countries
  };
}

export function setBase(base) {
  state.base = base;
  initState();
}

export function setLayer(layer) {
  state.layer = layer;
  notify();
}

export function setRule(key, enabled) {
  state.rules[key] = Boolean(enabled);
  initState();
}

export function toggleSciFiMode() {
  const target = !areConstraintsActive();
  state.rules = {
    grid: target,
    water: target,
    euv: target,
    materials: target
  };
  initState();
  return target;
}
