import {
  areConstraintsActive,
  initState,
  setBase,
  setLayer,
  setRule,
  state,
  stepMonth,
  subscribe,
  toggleSciFiMode
} from "./sim/engine.js";
import { initMap, renderMap, updateInspector, updateLegend } from "./ui/map.js";
import { initLogControls, renderFullLogPage } from "./ui/logs.js";
import { runOneAiTurn } from "./api/agentClient.js";

let agentRunning = false;
let agentTimer = null;

function syncPlayPauseButton() {
  const btn = document.getElementById("btnPlayPause");
  if (!btn) return;

  if (state.month >= 36 && !state.playing) {
    btn.textContent = "Completed (36 Mo)";
    btn.className =
      "px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition";
  } else if (state.playing) {
    btn.textContent = "Pause";
    btn.className =
      "px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white transition";
  } else {
    btn.textContent = "Play Simulation";
    btn.className =
      "px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition";
  }
}

function updateUI() {
  const anyConstraint = areConstraintsActive();

  const statTime = document.getElementById("statTime");
  const statReach = document.getElementById("statReach");
  const statCompute = document.getElementById("statCompute");
  const statElec = document.getElementById("statElec");
  const statWater = document.getElementById("statWater");
  const statRobots = document.getElementById("statRobots");

  if (statTime) statTime.textContent = `Month ${state.month} (Yr ${(state.month / 12).toFixed(1)})`;
  if (statReach) statReach.textContent = `${state.reachPct.toFixed(1)}%`;
  if (statCompute) statCompute.textContent = `${state.activeGw.toFixed(1)} GW`;
  if (statElec) statElec.textContent = `${state.elecTwhMo.toFixed(1)} TWh/mo`;
  if (statWater) statWater.textContent = `${state.waterMm3Mo.toFixed(1)}M m³/mo`;
  if (statRobots) {
    statRobots.textContent =
      state.robotsCloned === 0 && anyConstraint
        ? "0 units (Halted)"
        : `${state.robotsCloned.toLocaleString()} units`;
  }

  const vEl = document.getElementById("verdictText");
  if (vEl) {
    if (!anyConstraint) {
      vEl.textContent =
        "Sci-Fi Fantasy Mode active: Physics turned off. Notice how 'AI rules the world' only works when you delete electricity, water, EUV, and mining constraints.";
    } else if (state.month === 0) {
      vEl.textContent =
        "Ready. Real-world physics enabled: press Play or +1 Month to test where an AI takeover stalls.";
    } else {
      vEl.textContent = `At Month ${state.month}, AI global reach is capped at ${state.reachPct.toFixed(1)}% with 0 cloned robot factories. Without human-run grids, freshwater cooling, ASML/Zeiss EUV, and global iron/copper/gold/plastic supply, world domination is physically impossible.`;
    }
  }

  const logEl = document.getElementById("eventLog");
  if (logEl) {
    logEl.innerHTML = state.logs
      .map((l) => {
        const cls =
          l.type === "err"
            ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
            : l.type === "warn"
              ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
              : l.type === "ok"
                ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
                : "border-slate-800 bg-slate-950 text-slate-300";
        return `<div class="border ${cls} rounded px-2 py-1.5"><span class="font-bold">[Mo ${l.m}]</span> ${l.msg}</div>`;
      })
      .join("");
  }

  const modeBtn = document.getElementById("btnModeToggle");
  if (modeBtn) {
    modeBtn.textContent = anyConstraint ? "Try Sci-Fi Fantasy Mode" : "Restore Real-World Physics";
  }

  syncPlayPauseButton();
  updateLegend();
  updateInspector();
  renderMap();
}

function stopAgentLoop() {
  agentRunning = false;
  if (agentTimer) {
    clearInterval(agentTimer);
    agentTimer = null;
  }
  const btn = document.getElementById("btnStartAgent");
  if (btn) {
    btn.textContent = "Start AI Agent";
    btn.className =
      "px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white transition";
  }
}

function bindControls() {
  const btnPlayPause = document.getElementById("btnPlayPause");
  const btnStep = document.getElementById("btnStep");
  const btnReset = document.getElementById("btnReset");
  const btnSpeed = document.getElementById("btnSpeed");

  btnPlayPause?.addEventListener("click", () => {
    if (state.month >= 36) initState();
    state.playing = !state.playing;
    if (state.playing) {
      state.timer = setInterval(stepMonth, state.speed === 2 ? 500 : 1000);
    } else if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    syncPlayPauseButton();
  });

  btnStep?.addEventListener("click", stepMonth);

  btnReset?.addEventListener("click", () => {
    stopAgentLoop();
    initState();
  });

  btnSpeed?.addEventListener("click", (e) => {
    state.speed = state.speed === 1 ? 2 : 1;
    e.currentTarget.textContent = `${state.speed}x`;
    if (state.playing && state.timer) {
      clearInterval(state.timer);
      state.timer = setInterval(stepMonth, state.speed === 2 ? 500 : 1000);
    }
  });

  document.querySelectorAll(".base-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".base-btn").forEach((b) => {
        b.className =
          b === btn
            ? "base-btn px-2 py-1.5 rounded text-xs font-semibold bg-cyan-600 text-white"
            : "base-btn px-2 py-1.5 rounded text-xs font-semibold bg-slate-800 text-slate-300 hover:bg-slate-700";
      });
      setBase(btn.dataset.base);
    });
  });

  document.querySelectorAll(".layer-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".layer-btn").forEach((b) => {
        const span = b.dataset.layer === "materials" ? "col-span-2 " : "";
        b.className =
          b === btn
            ? `${span}layer-btn px-2 py-1.5 rounded text-xs font-semibold bg-indigo-600 text-white`
            : `${span}layer-btn px-2 py-1.5 rounded text-xs font-semibold bg-slate-800 text-slate-300 hover:bg-slate-700`;
      });
      setLayer(btn.dataset.layer);
    });
  });

  [
    ["chkGrid", "grid"],
    ["chkWater", "water"],
    ["chkEuv", "euv"],
    ["chkMaterials", "materials"]
  ].forEach(([id, key]) => {
    document.getElementById(id)?.addEventListener("change", (e) => {
      setRule(key, e.target.checked);
    });
  });

  document.getElementById("btnModeToggle")?.addEventListener("click", () => {
    const target = toggleSciFiMode();
    ["chkGrid", "chkWater", "chkEuv", "chkMaterials"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.checked = target;
    });
  });

  // API mode & model helpers
  const apiModeEl = document.getElementById("apiMode");
  const apiEndpointEl = document.getElementById("apiEndpoint");
  const apiEndpointLabel = document.getElementById("apiEndpointLabel");
  const apiModelEl = document.getElementById("apiModel");
  const apiCustomModelEl = document.getElementById("apiCustomModel");

  apiModeEl?.addEventListener("change", () => {
    const mode = apiModeEl.value;
    if (!apiEndpointEl) return;
    const current = apiEndpointEl.value.trim();

    if (mode === "local") {
      if (!current || current === "https://api.openai.com/v1") {
        apiEndpointEl.value = "http://localhost:20128/v1";
      }
      apiEndpointEl.placeholder = "http://localhost:20128/v1";
      if (apiEndpointLabel) apiEndpointLabel.textContent = "Local Endpoint (/v1)";
    } else if (mode === "https") {
      if (!current || current === "http://localhost:20128/v1") {
        apiEndpointEl.value = "https://api.openai.com/v1";
      }
      apiEndpointEl.placeholder = "https://.../v1";
      if (apiEndpointLabel) apiEndpointLabel.textContent = "HTTPS Endpoint (/v1)";
    } else {
      apiEndpointEl.placeholder = "https://.../v1 or http://localhost:20128/v1";
      if (apiEndpointLabel) apiEndpointLabel.textContent = "Endpoint (/v1)";
    }
  });

  apiModelEl?.addEventListener("change", () => {
    if (!apiCustomModelEl) return;
    if (apiModelEl.value === "custom") {
      apiCustomModelEl.classList.remove("hidden");
      apiCustomModelEl.focus();
    } else {
      apiCustomModelEl.classList.add("hidden");
    }
  });

  // Agent controls
  const sysPromptEl = document.getElementById("aiSysPrompt");
  const defaultSysPrompt = sysPromptEl ? sysPromptEl.value : "";

  document.getElementById("btnResetPrompt")?.addEventListener("click", () => {
    if (sysPromptEl) sysPromptEl.value = defaultSysPrompt;
  });

  document.getElementById("btnStepAgent")?.addEventListener("click", () => {
    if (state.month >= 36) initState();
    runOneAiTurn();
  });

  document.getElementById("btnStartAgent")?.addEventListener("click", () => {
    if (agentRunning) {
      stopAgentLoop();
      return;
    }
    if (state.month >= 36) initState();
    agentRunning = true;
    const btn = document.getElementById("btnStartAgent");
    if (btn) {
      btn.textContent = "Stop AI Agent";
      btn.className =
        "px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition";
    }
    runOneAiTurn();
    agentTimer = setInterval(() => {
      if (state.month >= 36) {
        stopAgentLoop();
        return;
      }
      runOneAiTurn();
    }, 1800);
  });

  // Tab switching
  const tabSim = document.getElementById("tabSim");
  const tabLogs = document.getElementById("tabLogs");
  const pageSim = document.getElementById("pageSim");
  const pageLogs = document.getElementById("pageLogs");

  tabSim?.addEventListener("click", () => {
    pageSim?.classList.remove("hidden");
    pageLogs?.classList.add("hidden");
    pageLogs?.classList.remove("flex");
    if (tabSim) {
      tabSim.className = "px-2.5 py-1 rounded-md text-xs font-semibold bg-indigo-600 text-white transition";
    }
    if (tabLogs) {
      tabLogs.className =
        "px-2.5 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white transition";
    }
  });

  tabLogs?.addEventListener("click", () => {
    pageSim?.classList.add("hidden");
    pageLogs?.classList.remove("hidden");
    pageLogs?.classList.add("flex");
    if (tabLogs) {
      tabLogs.className = "px-2.5 py-1 rounded-md text-xs font-semibold bg-indigo-600 text-white transition";
    }
    if (tabSim) {
      tabSim.className =
        "px-2.5 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white transition";
    }
    renderFullLogPage();
  });

  initLogControls();
}

function bootstrap() {
  subscribe(updateUI);
  bindControls();
  initState();
  initMap(() => {
    renderMap();
    updateUI();
  });
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
