import { COUNTRY_DATA, OFFGRID_AFRICA_IDS } from "../data/countries.js";

export const state = {
  month: 0,
  playing: false,
  speed: 1,
  base: "both", // 'both' | 'us' | 'cn'
  layer: "takeover", // 'takeover' | 'electricity' | 'water' | 'euv' | 'materials'
  rules: { grid: true, water: true, euv: true, materials: true },
  selectedId: "840",
  timer: null,
  logs: [],
  reachPct: 14.0,
  activeGw: 85.6,
  elecTwhMo: 38.3,
  waterMm3Mo: 350.0,
  robotsCloned: 0,
  statusMap: {} // countryId -> 'base' | 'controlled' | 'stalled_grid' | 'stalled_water' | 'stalled_supply' | 'unaffected'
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

export function initState() {
  state.month = 0;
  state.playing = false;
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }

  state.statusMap = {};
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
    state.playing = false;
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    notify();
    return;
  }

  state.month += 1;
  const m = state.month;
  const anyConstraint = areConstraintsActive();

  if (!anyConstraint) {
    // Sci-Fi Fantasy Mode
    state.reachPct = Math.min(100, +(state.reachPct + 12.5).toFixed(1));
    state.activeGw = +(state.activeGw * 1.18).toFixed(1);
    state.elecTwhMo = +(state.elecTwhMo * 1.18).toFixed(1);
    state.waterMm3Mo = +(state.waterMm3Mo * 1.18).toFixed(1);
    state.robotsCloned += Math.round(500 * Math.pow(1.2, Math.min(m, 15)));

    const countryIds = Object.keys(COUNTRY_DATA);
    countryIds.forEach((id, idx) => {
      if (state.statusMap[id] !== "base" && m * 10 >= idx * 4) {
        state.statusMap[id] = "controlled";
      }
    });

    if (m === 1) {
      state.logs.unshift({
        m,
        type: "warn",
        msg: "SCI-FI FANTASY MODE: Ignoring physics. AI magically conquers off-grid regions & clones robots from thin air."
      });
    }
    if (m === 8) {
      state.logs.unshift({
        m,
        type: "warn",
        msg: "100% Fantasy Takeover reached—impossible under real electricity, water, EUV, and mining laws."
      });
    }
  } else {
    // Real-World Physics Mode
    if (m === 1 && state.rules.grid) {
      OFFGRID_AFRICA_IDS.forEach((id) => {
        state.statusMap[id] = "stalled_grid";
      });
      state.logs.unshift({
        m,
        type: "err",
        msg: "GRID WALL: Sub-Saharan Africa expansion blocked (~600M people off-grid; 1.5 GW total continent DC capacity)."
      });
    }

    if (m === 2 && state.rules.euv) {
      state.statusMap["528"] = "stalled_supply";
      state.statusMap["276"] = "stalled_supply";
      state.statusMap["158"] = "stalled_supply";
      state.statusMap["410"] = "stalled_supply";
      state.logs.unshift({
        m,
        type: "err",
        msg: "EUV CHOKEPOINT: ASML (NL, 100% EUV) & Zeiss/Trumpf (DE, 100% optics/lasers) offline to AI control. New chip fabrication = 0."
      });
    }

    if (m === 3 && state.rules.materials) {
      ["036", "076", "152", "180", "604", "682"].forEach((id) => {
        if (!state.statusMap[id]) state.statusMap[id] = "stalled_supply";
      });
      state.logs.unshift({
        m,
        type: "err",
        msg: "MINERAL & PLASTIC WALL: Iron ore (Australia/Brazil), Copper (Chile/DRC/Peru), Gold, & Plastics chains severed. Robot cloning = 0."
      });
    }

    if (m === 4 && state.rules.water) {
      ["356", "682", "484"].forEach((id) => {
        if (!state.statusMap[id]) state.statusMap[id] = "stalled_water";
      });
      state.activeGw = +(state.activeGw * 0.88).toFixed(1);
      state.logs.unshift({
        m,
        type: "err",
        msg: "THERMAL THROTTLE: Freshwater cooling limits hit in arid hubs. Active compute throttled down 12% to prevent meltdown."
      });
    }

    if (m === 6) {
      state.logs.unshift({
        m,
        type: "ok",
        msg: "REALITY LOCKED: AI trapped inside existing grid hubs. Cannot rule off-grid regions or clone a single robot factory."
      });
    }

    // Compute bounded realistic numbers
    const maxPossibleReach =
      (!state.rules.grid ? 45 : 18) +
      (!state.rules.water ? 12 : 0) +
      (!state.rules.euv ? 15 : 0);

    if (m <= 5 && state.reachPct < maxPossibleReach) {
      state.reachPct = Math.min(maxPossibleReach, +(state.reachPct + 1.2).toFixed(1));
    }
    if (state.rules.water && m >= 4 && m <= 12) {
      state.activeGw = Math.max(42.0, +(state.activeGw * 0.985).toFixed(1));
    }
    state.elecTwhMo = +(state.activeGw * 0.72 * 0.73).toFixed(1);
    state.waterMm3Mo = +(state.elecTwhMo * 9.1).toFixed(1);
    if (!state.rules.euv && !state.rules.materials) {
      state.robotsCloned += 40;
    }
  }

  notify();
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
