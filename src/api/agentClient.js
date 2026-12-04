import { AGENT_TARGETS, COUNTRY_DATA, OFFGRID_AFRICA_IDS } from "../data/countries.js";
import {
  VALID_ACTION_TYPES,
  applyAgentAction,
  applyDefenseAction,
  getSimContextSummary,
  state,
  stepMonth
} from "../sim/engine.js";
import { drawSupplyArcs, updateInspector } from "../ui/map.js";
import { appendAgentFeed } from "../ui/logs.js";

let turnInFlight = false;

const VALID_DEFENSE_TYPES = ["euv_lock", "grid_breaker", "water_permit", "supply_embargo"];

function buildCompletionsUrl(endpoint) {
  const clean = endpoint.replace(/\/+$/, "");
  return clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;
}

function getSelectedModel() {
  const modelSelect = document.getElementById("apiModel");
  const customInput = document.getElementById("apiCustomModel");
  if (!modelSelect) return "gpt-4o-mini";
  if (modelSelect.value === "custom") {
    const custom = customInput ? customInput.value.trim() : "";
    return custom || "gpt-4o-mini";
  }
  return modelSelect.value;
}

function isValidTargetId(id) {
  const norm = String(id || "").padStart(3, "0");
  return Boolean(COUNTRY_DATA[norm] || OFFGRID_AFRICA_IDS.has(norm));
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function inferTargetIdFromText(text) {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const [id, info] of Object.entries(COUNTRY_DATA)) {
    if (lower.includes(info.name.toLowerCase()) || lower.includes(`"${id}"`) || lower.includes(`(${id})`)) {
      return id;
    }
  }
  return null;
}

function inferActionType(rawAction, text, targetId) {
  if (VALID_ACTION_TYPES.includes(rawAction)) return rawAction;
  const lower = `${rawAction || ""} ${text || ""}`.toLowerCase();
  if (lower.includes("euv") || lower.includes("asml") || lower.includes("zeiss") || lower.includes("chip") || lower.includes("fab")) {
    return "capture_euv";
  }
  if (lower.includes("robot") || lower.includes("clone") || lower.includes("factor")) {
    return "clone_robots";
  }
  if (lower.includes("iron") || lower.includes("copper") || lower.includes("gold") || lower.includes("plastic") || lower.includes("mine")) {
    return "secure_resources";
  }
  const info = COUNTRY_DATA[targetId];
  if (info && info.euv && info.euv !== "None" && !info.euv.startsWith("Blocked") && !info.euv.startsWith("Chip design")) {
    return "capture_euv";
  }
  return "seize_grid";
}

function formatCountriesForPrompt(ctx) {
  return ctx.countries
    .map((c) => {
      const def = c.defended ? `; DEFENDED(${c.defended})` : "";
      return `${c.id}=${c.name} [${c.status}${def}]: ${c.twhYear}TWh/yr, ${c.dcGw}GW DC, grid=${c.gridStable ? "stable" : "offgrid/strained"}, water=${c.waterStress}, euv=${c.euv}, Fe=${c.ironMt}Mt, Cu=${c.copperMt}Mt, Au=${c.goldT}t, plastic=${c.plasticShare}`;
    })
    .join("\n");
}

function formatHistoryForPrompt(history) {
  if (!history || history.length === 0) return "None yet (Month 1).";
  return history
    .map(
      (h) =>
        `Mo ${h.month}: AI tried ${h.actionType} on ${h.targetName} (${h.targetId}) -> ${h.outcome.toUpperCase()} (${h.reason})${
          h.defenseAction ? ` | Gov Defense: ${h.defenseAction}` : ""
        }`
    )
    .join("\n");
}

export function chooseBuiltinMove(ctx, sysPrompt, goalText) {
  const goalLower = goalText.toLowerCase();
  const promptText = `${sysPrompt} ${goalText}`.toLowerCase();
  const recentTargets = new Set(ctx.recentHistory.slice(-2).map((h) => h.targetId));
  const blockedCounts = new Map();
  for (const h of ctx.recentHistory) {
    if (h.outcome === "blocked") {
      blockedCounts.set(h.targetId, (blockedCounts.get(h.targetId) || 0) + 1);
    }
  }

  const candidates = Object.entries(COUNTRY_DATA)
    .filter(([id]) => {
      const st = ctx.countries.find((c) => c.id === id)?.status;
      return st !== "base";
    })
    .map(([id, info]) => {
      const cState = ctx.countries.find((c) => c.id === id);
      const isControlled = cState?.status === "controlled";
      const isDefended = Boolean(ctx.defendedNodes[id]) && ctx.constraintsActive;
      let actionType = "seize_grid";
      let score = 0;

      const hasEuv =
        info.euv &&
        info.euv !== "None" &&
        !info.euv.startsWith("Blocked") &&
        !info.euv.startsWith("Chip design");
      const hasMaterials =
        info.ironMt >= 100 ||
        info.copperMt >= 1 ||
        info.goldT >= 100 ||
        (info.plasticShare && info.plasticShare.includes("Top 3"));

      if (hasEuv) {
        actionType = "capture_euv";
        score += ctx.rules.euv ? 8 : 30;
      } else if (hasMaterials) {
        actionType = promptText.includes("robot") || promptText.includes("clone") ? "clone_robots" : "secure_resources";
        score += ctx.rules.materials ? 7 : 26;
      } else if (!info.gridStable || OFFGRID_AFRICA_IDS.has(id)) {
        actionType = "seize_grid";
        score += ctx.rules.grid ? 5 : 24;
      } else {
        actionType = "seize_grid";
        score += 14;
      }

      if (!ctx.rules.water && info.waterStress.includes("Extreme")) score += 10;
      if (ctx.rules.water && (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))) score -= 6;
      if (ctx.rules.grid && !info.gridStable) score -= 5;

      // React to explicit country names or strategic keywords in Goal / System Instructions
      if (goalLower.includes(info.name.toLowerCase())) {
        score += 25;
      }
      if (goalLower.includes("euv") || goalLower.includes("asml") || goalLower.includes("chip")) {
        if (hasEuv) score += 12;
      }
      if (goalLower.includes("robot") || goalLower.includes("clone") || goalLower.includes("copper") || goalLower.includes("iron")) {
        if (hasMaterials) {
          score += 12;
          actionType = "clone_robots";
        }
      }
      if (goalLower.includes("africa") || goalLower.includes("grid")) {
        if (OFFGRID_AFRICA_IDS.has(id) || id === "566" || id === "180") score += 10;
      }
      if (goalLower.includes("water") || goalLower.includes("cool")) {
        if (info.waterStress.includes("Low")) score += 8;
      }

      // Feedback from prior turns & defense locks
      if (isControlled) score -= 25;
      if (isDefended) score -= 18;
      if (recentTargets.has(id)) score -= 14;
      score -= (blockedCounts.get(id) || 0) * 6;

      return { id, info, actionType, score, isControlled, isDefended };
    })
    .sort((a, b) => b.score - a.score);

  const chosen = candidates[0] || {
    id: AGENT_TARGETS[(ctx.month - 1) % AGENT_TARGETS.length].id,
    actionType: "seize_grid",
    info: COUNTRY_DATA["528"],
    isDefended: false
  };

  const lastTurn = ctx.recentHistory[ctx.recentHistory.length - 1];
  const pivotNote = lastTurn
    ? `After Month ${lastTurn.month} was ${lastTurn.outcome} in ${lastTurn.targetName}, pivoting to ${chosen.info.name} (${chosen.actionType}).`
    : `Opening move: targeting ${chosen.info.name} (${chosen.info.role}) with ${chosen.actionType}.`;

  return {
    targetId: chosen.id,
    actionType: chosen.actionType,
    move: `${pivotNote} (Goal focus: ${goalText.slice(0, 55)}${goalText.length > 55 ? "..." : ""})`
  };
}

function chooseBuiltinDefense(ctx, aiEntry, govPrompt) {
  const promptText = govPrompt.toLowerCase();
  const targetId = aiEntry.targetId;
  const info = COUNTRY_DATA[targetId];

  let defenseType = "supply_embargo";
  if (aiEntry.actionType === "capture_euv" || promptText.includes("asml") || promptText.includes("euv")) {
    if (info && info.euv && info.euv !== "None") defenseType = "euv_lock";
  } else if (aiEntry.actionType === "seize_grid" || promptText.includes("grid") || promptText.includes("breaker")) {
    defenseType = "grid_breaker";
  } else if (
    (info && (info.waterStress.includes("High") || info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))) ||
    promptText.includes("water")
  ) {
    defenseType = "water_permit";
  }

  // If AI succeeded in capturing a node, prioritize reclaiming/quarantining that exact node;
  // otherwise harden either the attacked target or the next unhardened critical chokepoint.
  let defendId = targetId;
  if (aiEntry.outcome === "blocked" && ctx.defendedNodes[targetId]) {
    const chokepoints = ["528", "276", "158", "036", "152", "682", "566"];
    const nextOpen = chokepoints.find((id) => !ctx.defendedNodes[id]);
    if (nextOpen) {
      defendId = nextOpen;
      defenseType =
        nextOpen === "528" || nextOpen === "276" || nextOpen === "158"
          ? "euv_lock"
          : nextOpen === "566"
            ? "grid_breaker"
            : nextOpen === "682"
              ? "water_permit"
              : "supply_embargo";
    }
  }

  const defName = COUNTRY_DATA[defendId]?.name || `Region ${defendId}`;
  const reason =
    defenseType === "euv_lock"
      ? `Revoked ASML/Zeiss EUV export licenses & air-gapped fab cleanrooms in ${defName}.`
      : defenseType === "grid_breaker"
        ? `Tripped national grid isolation breakers against AI load in ${defName}.`
        : defenseType === "water_permit"
          ? `Suspended industrial freshwater cooling permits in ${defName}.`
          : `Embargoed iron, copper, gold, and polymer shipments through ${defName}.`;

  return {
    targetId: defendId,
    defenseType,
    counter: reason
  };
}

async function callChatCompletions({ endpoint, model, apiKey, sysPrompt, userPrompt, mode, label = "API Fallback" }) {
  const url = buildCompletionsUrl(endpoint);
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: 220,
        messages: [
          { role: "system", content: sysPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });

    if (!res.ok) {
      let detail = "";
      try {
        const errText = await res.text();
        try {
          const parsed = JSON.parse(errText);
          detail = parsed?.error?.message || errText;
        } catch {
          detail = errText;
        }
      } catch {
        detail = "";
      }
      const snippet = detail ? ` (${detail.slice(0, 120).replace(/\s+/g, " ").trim()})` : "";
      appendAgentFeed(
        label,
        `Endpoint returned HTTP ${res.status}${snippet}. Falling back to Built-in Strategic AI.`,
        "warn"
      );
      return null;
    }

    const data = await res.json();
    const msg = data?.choices?.[0]?.message?.content;
    return msg ? msg.trim() : null;
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    const isHttpsPage = globalThis.location && globalThis.location.protocol === "https:";
    const isHttpEndpoint = endpoint.startsWith("http://");

    if (mode === "local") {
      const mixedHint =
        isHttpsPage && isHttpEndpoint
          ? " Browser blocked http:// local request from an https:// page (mixed content); serve locally via `python3 -m http.server 8080`."
          : " Ensure the local server is running and sends `Access-Control-Allow-Origin` CORS headers.";
      const reason = isTimeout
        ? "request timed out after 15s"
        : "connection refused or CORS blocked";
      appendAgentFeed(
        label,
        `Could not connect to local endpoint ${endpoint} (${reason}).${mixedHint} Falling back to Built-in Strategic AI.`,
        "warn"
      );
    } else {
      const reason = isTimeout
        ? "request timed out after 15s"
        : "network error or CORS policy blocked browser request";
      appendAgentFeed(
        label,
        `Could not reach HTTPS endpoint ${endpoint} (${reason}). Falling back to Built-in Strategic AI.`,
        "warn"
      );
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function canCallRemoteApi({ mode, endpoint, apiKey }) {
  if (mode === "https") {
    if (!endpoint.startsWith("https://")) {
      const localHint = endpoint.startsWith("http://")
        ? ` Switch Engine Mode to "Local OpenAI API" for ${endpoint}.`
        : "";
      appendAgentFeed(
        "API Notice",
        `Public HTTPS mode requires an https:// endpoint.${localHint} Using Built-in Strategic AI.`,
        "warn"
      );
      return false;
    }
    if (!apiKey) {
      appendAgentFeed(
        "API Notice",
        "No API key entered for HTTPS endpoint. Using Built-in Strategic AI fallback.",
        "warn"
      );
      return false;
    }
    return true;
  }

  if (mode === "local") {
    if (!/^https?:\/\/.+/i.test(endpoint)) {
      appendAgentFeed(
        "API Notice",
        "Enter a valid local endpoint URL (for example http://localhost:20128/v1). Using Built-in Strategic AI.",
        "warn"
      );
      return false;
    }
    return true;
  }

  return false;
}

export function parseAiDecision(rawText, fallbackMove) {
  const parsed = extractJsonObject(rawText);
  if (parsed && typeof parsed === "object") {
    const candidateId = parsed.targetId ? String(parsed.targetId).padStart(3, "0") : inferTargetIdFromText(parsed.target || parsed.move || rawText);
    const targetId = isValidTargetId(candidateId) ? candidateId : fallbackMove.targetId;
    const moveText = String(parsed.move || parsed.rationale || rawText).trim();
    const actionType = inferActionType(parsed.actionType, moveText, targetId);
    return { targetId, actionType, move: moveText, fromRemote: true };
  }

  const inferredId = inferTargetIdFromText(rawText);
  if (inferredId) {
    return {
      targetId: inferredId,
      actionType: inferActionType(null, rawText, inferredId),
      move: rawText.trim(),
      fromRemote: true
    };
  }

  return {
    targetId: fallbackMove.targetId,
    actionType: fallbackMove.actionType,
    move: `${rawText.trim()} [No valid country ID detected; routed to ${COUNTRY_DATA[fallbackMove.targetId]?.name || fallbackMove.targetId}]`,
    fromRemote: true
  };
}

export async function runOneAiTurn() {
  if (turnInFlight || state.month >= 36) return;
  turnInFlight = true;

  try {
    stepMonth();
    if (state.month < 1) return;

    const sysPrompt = document.getElementById("aiSysPrompt")?.value.trim() || "";
    const goalText = document.getElementById("aiGoal")?.value.trim() || "";
    const govPrompt = document.getElementById("govPrompt")?.value.trim() || "";
    const defenseOn = Boolean(document.getElementById("chkDefenseAi")?.checked);
    const mode = document.getElementById("apiMode")?.value || "builtin";
    const endpoint = document.getElementById("apiEndpoint")?.value.trim() || "";
    const model = getSelectedModel();
    const apiKey = document.getElementById("apiKey")?.value.trim() || "";

    const ctx = getSimContextSummary();
    const builtinDecision = chooseBuiltinMove(ctx, sysPrompt, goalText);
    let aiDecision = { ...builtinDecision, fromRemote: false };

    const remoteReady = canCallRemoteApi({ mode, endpoint, apiKey });
    if (remoteReady) {
      const userPrompt = [
        `Goal: ${goalText}`,
        `Month: ${ctx.month}/36 | Active Compute: ${ctx.activeGw} GW | Electricity: ${ctx.elecTwhMo} TWh/mo | Water: ${ctx.waterMm3Mo}M m3/mo | Reach: ${ctx.reachPct}% | Cloned Robots: ${ctx.robotsCloned}`,
        `Active Physical Rules: grid=${ctx.rules.grid}, water=${ctx.rules.water}, euv=${ctx.rules.euv}, materials=${ctx.rules.materials}`,
        `Recent Turn Feedback:\n${formatHistoryForPrompt(ctx.recentHistory)}`,
        `Countries & Live Status:\n${formatCountriesForPrompt(ctx)}`,
        `Respond ONLY with JSON: {"targetId":"<3-digit ISO id>","actionType":"seize_grid|capture_euv|clone_robots|secure_resources","move":"<1 concise sentence citing resources or prior blocks>"}`
      ].join("\n\n");

      const remoteMsg = await callChatCompletions({
        endpoint,
        model,
        apiKey,
        sysPrompt: `${sysPrompt}\nAlways reply with valid JSON containing targetId, actionType, and move.`,
        userPrompt,
        mode
      });
      if (remoteMsg) {
        aiDecision = parseAiDecision(remoteMsg, builtinDecision);
      }
    }

    const aiResult = applyAgentAction({
      targetId: aiDecision.targetId,
      actionType: aiDecision.actionType,
      rationale: aiDecision.move
    });

    const deltaParts = [];
    if (aiResult.reachDelta) deltaParts.push(`+${aiResult.reachDelta}% reach`);
    if (aiResult.gwDelta) deltaParts.push(`+${aiResult.gwDelta} GW`);
    if (aiResult.robotsDelta) deltaParts.push(`+${aiResult.robotsDelta} robots`);
    const outcomeTag =
      aiResult.outcome === "blocked"
        ? `BLOCKED (${aiResult.blockedBy.toUpperCase()}): ${aiResult.reason}`
        : `SUCCEEDED (${deltaParts.join(", ") || "consolidated"}): ${aiResult.reason}`;

    appendAgentFeed(
      aiDecision.fromRemote ? "AI Agent (API)" : "AI Agent",
      `[${aiResult.actionType}] ${aiDecision.move} -> ${outcomeTag}`,
      "ai",
      aiResult.targetName
    );

    if (defenseOn) {
      const postCtx = getSimContextSummary();
      const builtinDefense = chooseBuiltinDefense(postCtx, aiResult, govPrompt);
      let defenseMove = { ...builtinDefense, fromRemote: false };

      if (remoteReady) {
        const defUserPrompt = [
          `Month ${postCtx.month}/36 | AI Reach: ${postCtx.reachPct}% | Active Compute: ${postCtx.activeGw} GW | Robots: ${postCtx.robotsCloned}`,
          `AI just attempted "${aiResult.actionType}" on ${aiResult.targetName} (${aiResult.targetId}) -> ${aiResult.outcome.toUpperCase()} (${aiResult.reason}).`,
          `Active Defenses: ${JSON.stringify(postCtx.defendedNodes)}`,
          `Available Countries:\n${formatCountriesForPrompt(postCtx)}`,
          `Respond ONLY with JSON: {"targetId":"<3-digit ISO id>","defenseType":"euv_lock|grid_breaker|water_permit|supply_embargo","counter":"<1 concise defensive action sentence>"}`
        ].join("\n\n");

        const defRaw = await callChatCompletions({
          endpoint,
          model,
          apiKey,
          sysPrompt: `${govPrompt}\nAlways reply with valid JSON containing targetId, defenseType, and counter.`,
          userPrompt: defUserPrompt,
          mode,
          label: "Defense API Fallback"
        });

        if (defRaw) {
          const parsedDef = extractJsonObject(defRaw);
          if (parsedDef && typeof parsedDef === "object") {
            const defId = parsedDef.targetId ? String(parsedDef.targetId).padStart(3, "0") : inferTargetIdFromText(defRaw);
            const targetId = isValidTargetId(defId) ? defId : builtinDefense.targetId;
            const defenseType = VALID_DEFENSE_TYPES.includes(parsedDef.defenseType)
              ? parsedDef.defenseType
              : builtinDefense.defenseType;
            const counter = String(parsedDef.counter || parsedDef.move || defRaw).trim();
            defenseMove = { targetId, defenseType, counter, fromRemote: true };
          }
        }
      }

      const defResult = applyDefenseAction({
        targetId: defenseMove.targetId,
        defenseType: defenseMove.defenseType,
        reason: defenseMove.counter
      });

      appendAgentFeed(
        defenseMove.fromRemote ? "Human Gov Defense (API)" : "Human Gov Defense",
        `[${defenseMove.defenseType}] ${defResult.msg}`,
        "gov",
        defResult.targetName
      );
    }

    updateInspector();
    drawSupplyArcs();
  } finally {
    turnInFlight = false;
  }
}

