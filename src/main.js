import {
  areConstraintsActive,
  initState,
  setBase,
  setLayer,
  setRule,
  state,
  subscribe,
  toggleSciFiMode
} from "./sim/engine.js";
import { initMap, renderMap, updateInspector, updateLegend } from "./ui/map.js";
import { initLogControls, renderFullLogPage } from "./ui/logs.js";
import { runOneAiTurn } from "./api/agentClient.js";

let agentRunning = false;
let agentTimer = null;

function syncAgentButtons() {
  const btn = document.getElementById("btnStartAgent");
  const headerStop = document.getElementById("btnStopAgentHeader");

  if (btn) {
    if (agentRunning) {
      btn.textContent = "Stop AI Agent";
      btn.className =
        "px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition";
    } else if (state.month >= 36) {
      btn.textContent = "Restart AI Agent (36 Mo)";
      btn.className =
        "px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white transition";
    } else {
      btn.textContent = "Start AI Agent";
      btn.className =
        "px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white transition";
    }
  }

  if (headerStop) {
    if (agentRunning) {
      headerStop.classList.remove("hidden");
    } else {
      headerStop.classList.add("hidden");
    }
  }
}

export function switchTab(tab) {
  const tabSim = document.getElementById("tabSim");
  const tabSettings = document.getElementById("tabSettings");
  const tabLogs = document.getElementById("tabLogs");
  const pageSim = document.getElementById("pageSim");
  const pageSettings = document.getElementById("pageSettings");
  const pageLogs = document.getElementById("pageLogs");

  const activeCls = "px-2.5 py-1 rounded-md text-xs font-semibold bg-indigo-600 text-white transition";
  const idleCls = "px-2.5 py-1 rounded-md text-xs font-semibold text-slate-300 hover:text-white transition";

  if (pageSim) pageSim.classList.toggle("hidden", tab !== "sim");

  if (pageSettings) {
    pageSettings.classList.toggle("hidden", tab !== "settings");
    pageSettings.classList.toggle("flex", tab === "settings");
  }

  if (pageLogs) {
    pageLogs.classList.toggle("hidden", tab !== "logs");
    pageLogs.classList.toggle("flex", tab === "logs");
  }

  if (tabSim) tabSim.className = tab === "sim" ? activeCls : idleCls;
  if (tabSettings) tabSettings.className = tab === "settings" ? activeCls : idleCls;
  if (tabLogs) tabLogs.className = tab === "logs" ? activeCls : idleCls;

  if (tab === "logs") {
    renderFullLogPage();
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
    const defendedCount = Object.keys(state.defendedNodes || {}).length;
    const controlledCount = Object.values(state.statusMap || {}).filter((s) => s === "controlled").length;

    if (!anyConstraint) {
      vEl.textContent =
        `Sci-Fi Fantasy Mode active: Physics turned off (Reach: ${state.reachPct.toFixed(1)}%, Cloned robots: ${state.robotsCloned.toLocaleString()}). Notice how 'AI rules the world' only works when you delete electricity, water, EUV, and mining constraints.`;
    } else if (state.month === 0) {
      vEl.textContent =
        "Ready. Real-world physics enabled: open Setting and click Start AI Agent or Run 1 AI Turn to test where an AI takeover stalls.";
    } else if (state.robotsCloned > 0 || controlledCount > 0) {
      vEl.textContent =
        `At Month ${state.month}, partial constraints allowed ${controlledCount} captured node(s), ${state.reachPct.toFixed(1)}% reach, and ${state.robotsCloned.toLocaleString()} cloned robot units (${defendedCount} Human Gov Defense lock(s) active). Re-enable all four physical rules to enforce full infrastructure limits.`;
    } else {
      vEl.textContent =
        `At Month ${state.month}, AI global reach is capped at ${state.reachPct.toFixed(1)}% with 0 cloned robot factories (${defendedCount} Human Gov Defense lock(s) active). Without human-run grids, freshwater cooling, ASML/Zeiss EUV, and global iron/copper/gold/plastic supply, world domination is physically impossible.`;
    }
  }

  const settingsStatusEl = document.getElementById("settingsStatusText");
  if (settingsStatusEl) {
    const last = state.agentHistory[state.agentHistory.length - 1];
    if (!last) {
      settingsStatusEl.textContent =
        "Ready at Month 0. Click Start AI Agent to run live on the 2D Map Simulator, or Run 1 AI Turn to test a single turn.";
    } else {
      const defNote = last.defenseAction ? ` | Defense: ${last.defenseAction}` : "";
      settingsStatusEl.textContent =
        `Month ${state.month}/36 · Reach ${state.reachPct.toFixed(1)}% · ${state.activeGw.toFixed(1)} GW · Last AI move: ${last.targetName} (${last.actionType}) -> ${last.outcome.toUpperCase()}${defNote}`;
    }
  }

  const logEl = document.getElementById("eventLog");
  if (logEl) {
    const esc = (v) =>
      String(v ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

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
        return `<div class="border ${cls} rounded px-2 py-1.5"><span class="font-bold">[Mo ${esc(l.m)}]</span> ${esc(l.msg)}</div>`;
      })
      .join("");
  }

  const modeBtn = document.getElementById("btnModeToggle");
  if (modeBtn) {
    modeBtn.textContent = anyConstraint ? "Try Sci-Fi Fantasy Mode" : "Restore Real-World Physics";
  }

  syncAgentButtons();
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
  syncAgentButtons();
}

function startAgentLoopInterval() {
  if (agentTimer) clearInterval(agentTimer);
  const intervalMs = state.speed === 2 ? 900 : 1800;
  agentTimer = setInterval(() => {
    if (state.month >= 36) {
      stopAgentLoop();
      return;
    }
    runOneAiTurn();
  }, intervalMs);
}

function bindControls() {
  const btnReset = document.getElementById("btnReset");
  const btnStopHeader = document.getElementById("btnStopAgentHeader");

  btnReset?.addEventListener("click", () => {
    stopAgentLoop();
    initState();
  });

  btnStopHeader?.addEventListener("click", () => {
    stopAgentLoop();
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

  // Agent controls (in Setting page)
  const sysPromptEl = document.getElementById("aiSysPrompt");
  const defaultSysPrompt = sysPromptEl ? sysPromptEl.value : "";

  document.getElementById("btnResetPrompt")?.addEventListener("click", () => {
    if (sysPromptEl) sysPromptEl.value = defaultSysPrompt;
  });

  document.getElementById("btnAgentSpeed")?.addEventListener("click", (e) => {
    state.speed = state.speed === 1 ? 2 : 1;
    e.currentTarget.textContent = `${state.speed}x`;
    if (agentRunning) {
      startAgentLoopInterval();
    }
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
    syncAgentButtons();
    switchTab("sim");
    runOneAiTurn();
    startAgentLoopInterval();
  });

  // Tab switching
  document.getElementById("tabSim")?.addEventListener("click", () => switchTab("sim"));
  document.getElementById("tabSettings")?.addEventListener("click", () => switchTab("settings"));
  document.getElementById("tabLogs")?.addEventListener("click", () => switchTab("logs"));
  document.getElementById("btnGoSettings")?.addEventListener("click", () => switchTab("settings"));
  document.getElementById("btnViewMapFromSettings")?.addEventListener("click", () => switchTab("sim"));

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
