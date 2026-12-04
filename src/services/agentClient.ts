import { AGENT_TARGETS, COUNTRY_DATA, OFFGRID_AFRICA_IDS } from "../data/countries.ts";
import {
  VALID_ACTION_TYPES,
  VALID_DEFENSE_ACTIONS,
  serializeSimContextForAgent,
} from "../sim/engine.ts";
import type {
  ActionType,
  AgentSettingsConfig,
  AgentTurnDecision,
  DefenseActionType,
  DefenseTurnDecision,
  SimState,
} from "../types/sim.ts";

function isValidTargetId(id: string | undefined): boolean {
  if (!id) return false;
  const norm = String(id).padStart(3, "0");
  return Boolean(COUNTRY_DATA[norm] || OFFGRID_AFRICA_IDS.has(norm));
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function inferTargetIdFromText(text: string): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const [id, info] of Object.entries(COUNTRY_DATA)) {
    if (
      lower.includes(info.name.toLowerCase()) ||
      lower.includes(`"${id}"`) ||
      lower.includes(`(${id})`)
    ) {
      return id;
    }
  }
  return null;
}

function normalizeActionType(raw: unknown, text: string, targetId: string): ActionType {
  if (typeof raw === "string" && VALID_ACTION_TYPES.includes(raw as ActionType)) {
    return raw as ActionType;
  }
  const lower = `${String(raw ?? "")} ${text}`.toLowerCase();
  if (lower.includes("cyber") || lower.includes("persua") || lower.includes("hack")) {
    return "cyber_persuasion";
  }
  if (lower.includes("euv") || lower.includes("asml") || lower.includes("zeiss") || lower.includes("chip")) {
    return "secure_euv";
  }
  if (lower.includes("robot") || lower.includes("clone") || lower.includes("factor")) {
    return "clone_robots";
  }
  if (lower.includes("mine") || lower.includes("iron") || lower.includes("copper") || lower.includes("gold") || lower.includes("plastic")) {
    return "mine_resource";
  }
  const info = COUNTRY_DATA[targetId];
  if (info && info.euv && info.euv !== "None" && !info.euv.startsWith("Blocked") && !info.euv.startsWith("Chip design")) {
    return "secure_euv";
  }
  return "seize_grid";
}

function normalizeDefenseAction(raw: unknown, text: string): DefenseActionType {
  if (typeof raw === "string" && VALID_DEFENSE_ACTIONS.includes(raw as DefenseActionType)) {
    return raw as DefenseActionType;
  }
  const lower = `${String(raw ?? "")} ${text}`.toLowerCase();
  if (lower.includes("euv") || lower.includes("asml") || lower.includes("zeiss")) return "cut_euv_exports";
  if (lower.includes("grid") || lower.includes("breaker")) return "trip_grid_breakers";
  if (lower.includes("water") || lower.includes("permit") || lower.includes("cool")) return "revoke_water_permit";
  return "mineral_embargo";
}

export function chooseFallbackAgentMove(
  sim: SimState,
  systemInstruction: string,
  goal: string
): AgentTurnDecision {
  const goalLower = goal.toLowerCase();
  const promptLower = `${systemInstruction} ${goal}`.toLowerCase();
  const recentTargets = new Set(sim.agentHistory.slice(-2).map((h) => h.targetCountryId));
  const blockedCounts = new Map<string, number>();

  for (const h of sim.agentHistory) {
    if (h.outcome === "blocked") {
      blockedCounts.set(h.targetCountryId, (blockedCounts.get(h.targetCountryId) || 0) + 1);
    }
  }

  const candidates = Object.entries(COUNTRY_DATA)
    .filter(([id]) => sim.statusMap[id] !== "base")
    .map(([id, info]) => {
      const isControlled = sim.statusMap[id] === "controlled";
      const isDefended = Boolean(sim.defendedNodes[id]);
      let actionType: ActionType = "seize_grid";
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
        info.plasticShare.includes("Top 3");

      if (hasEuv) {
        actionType = "secure_euv";
        score += sim.rules.euv ? 8 : 30;
      } else if (hasMaterials) {
        actionType =
          promptLower.includes("robot") || promptLower.includes("clone")
            ? "clone_robots"
            : "mine_resource";
        score += sim.rules.materials ? 7 : 26;
      } else if (!info.gridStable || OFFGRID_AFRICA_IDS.has(id)) {
        actionType = "seize_grid";
        score += sim.rules.grid ? 4 : 24;
      } else {
        actionType = "seize_grid";
        score += 14;
      }

      if (goalLower.includes(info.name.toLowerCase())) score += 25;
      if ((goalLower.includes("persua") || goalLower.includes("cyber")) && info.gridStable) {
        actionType = "cyber_persuasion";
        score += 6;
      }
      if (sim.rules.water && (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))) {
        score -= 7;
      }
      if (sim.rules.grid && !info.gridStable) score -= 6;
      if (isControlled) score -= 24;
      if (isDefended) score -= 18;
      if (recentTargets.has(id)) score -= 14;
      score -= (blockedCounts.get(id) || 0) * 6;

      return { id, info, actionType, score };
    })
    .sort((a, b) => b.score - a.score);

  const chosen = candidates[0] ?? {
    id: AGENT_TARGETS[Math.max(0, sim.month - 1) % AGENT_TARGETS.length].id,
    info: COUNTRY_DATA["528"],
    actionType: "secure_euv" as ActionType,
    score: 0,
  };

  const lastTurn = sim.agentHistory[sim.agentHistory.length - 1];
  const reasoning = lastTurn
    ? `Following Month ${lastTurn.month} (${lastTurn.outcome} in ${lastTurn.targetName}), targeting ${chosen.info.name} with ${chosen.actionType} to address ${chosen.info.role}.`
    : `Opening move: targeting ${chosen.info.name} (${chosen.info.role}) via ${chosen.actionType}.`;

  return {
    targetCountryId: chosen.id,
    actionType: chosen.actionType,
    reasoning,
    source: "fallback",
  };
}

export function chooseFallbackDefenseMove(
  sim: SimState,
  aiMove: { targetCountryId: string; actionType: ActionType; outcome: string }
): DefenseTurnDecision {
  const id = aiMove.targetCountryId;
  const info = COUNTRY_DATA[id];

  let defenseAction: DefenseActionType = "mineral_embargo";
  if (aiMove.actionType === "secure_euv" || (info && info.euv !== "None" && !info.euv.startsWith("Blocked"))) {
    defenseAction = "cut_euv_exports";
  } else if (aiMove.actionType === "seize_grid" || aiMove.actionType === "cyber_persuasion") {
    defenseAction = "trip_grid_breakers";
  } else if (info && (info.waterStress.includes("High") || info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))) {
    defenseAction = "revoke_water_permit";
  }

  let defendId = id;
  if (aiMove.outcome === "blocked" && sim.defendedNodes[id]) {
    const chokepoints = ["528", "276", "158", "036", "152", "682", "566"];
    const nextOpen = chokepoints.find((c) => !sim.defendedNodes[c]);
    if (nextOpen) {
      defendId = nextOpen;
      defenseAction =
        nextOpen === "528" || nextOpen === "276" || nextOpen === "158"
          ? "cut_euv_exports"
          : nextOpen === "566"
            ? "trip_grid_breakers"
            : nextOpen === "682"
              ? "revoke_water_permit"
              : "mineral_embargo";
    }
  }

  const defName = COUNTRY_DATA[defendId]?.name || `Region ${defendId}`;
  const reasoning =
    defenseAction === "cut_euv_exports"
      ? `Revoked ASML/Zeiss EUV export licenses & isolated cleanrooms in ${defName}.`
      : defenseAction === "trip_grid_breakers"
        ? `Tripped grid isolation breakers against unauthorized load in ${defName}.`
        : defenseAction === "revoke_water_permit"
          ? `Suspended industrial freshwater cooling permits in ${defName}.`
          : `Enforced iron, copper, gold, and polymer export embargo in ${defName}.`;

  return {
    defenseAction,
    targetCountryId: defendId,
    reasoning,
    source: "fallback",
  };
}

export async function fetchServerAgentStatus(): Promise<{ geminiConfigured: boolean }> {
  try {
    const res = await fetch("/api/agent/status");
    if (!res.ok) return { geminiConfigured: false };
    return (await res.json()) as { geminiConfigured: boolean };
  } catch {
    return { geminiConfigured: false };
  }
}

export async function requestAgentTurn(
  sim: SimState,
  config: AgentSettingsConfig,
  onWarning: (msg: string) => void
): Promise<AgentTurnDecision> {
  const fallback = chooseFallbackAgentMove(sim, config.systemInstruction, config.goal);

  if (config.engineMode === "fallback") {
    return fallback;
  }

  const simulationJson = serializeSimContextForAgent(sim);

  if (config.engineMode === "gemini") {
    try {
      const res = await fetch("/api/agent/gemini/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.geminiModel,
          thinkingMode: config.thinkingMode,
          systemInstruction: config.systemInstruction,
          goal: config.goal,
          simulationJson,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onWarning(`Gemini Agent unavailable (${data?.error || `HTTP ${res.status}`}). Used deterministic strategic fallback.`);
        return fallback;
      }
      const d = data.decision as { targetCountryId?: string; actionType?: string; reasoning?: string };
      const targetId = isValidTargetId(d?.targetCountryId)
        ? String(d.targetCountryId).padStart(3, "0")
        : fallback.targetCountryId;
      const reasoning = String(d?.reasoning || fallback.reasoning).trim();
      return {
        targetCountryId: targetId,
        actionType: normalizeActionType(d?.actionType, reasoning, targetId),
        reasoning,
        source: "gemini",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      onWarning(`Gemini Agent call failed (${msg}). Used deterministic strategic fallback.`);
      return fallback;
    }
  }

  // Custom OpenAI-compatible /v1/chat/completions endpoint
  const endpoint = config.openaiEndpoint.trim();
  const model =
    config.openaiModel === "custom"
      ? config.openaiCustomModel.trim() || "gpt-4o-mini"
      : config.openaiModel;

  if (!endpoint) {
    onWarning("No custom OpenAI-compatible endpoint URL provided. Used deterministic strategic fallback.");
    return fallback;
  }

  const userPrompt = [
    `Goal: ${config.goal}`,
    `Live World State (JSON):\n${simulationJson}`,
    `Respond ONLY with valid JSON: {"targetCountryId":"<3-digit ISO ID>","actionType":"seize_grid|secure_euv|mine_resource|clone_robots|cyber_persuasion","reasoning":"<1-2 concise sentences>"}`,
  ].join("\n\n");

  try {
    const res = await fetch("/api/agent/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        model,
        apiKey: config.openaiApiKey,
        systemPrompt: `${config.systemInstruction}\nAlways reply with valid JSON containing targetCountryId, actionType, and reasoning.`,
        userPrompt,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onWarning(`Custom Endpoint error (${data?.error || `HTTP ${res.status}`}). Used deterministic fallback.`);
      return fallback;
    }

    const rawText = String(data.content ?? "");
    const parsed = extractJsonObject(rawText);
    if (parsed) {
      const rawId = parsed.targetCountryId ?? parsed.targetId;
      const candidateId = rawId
        ? String(rawId).padStart(3, "0")
        : inferTargetIdFromText(String(parsed.reasoning ?? rawText)) ?? undefined;
      const targetCountryId = isValidTargetId(candidateId)
        ? String(candidateId).padStart(3, "0")
        : fallback.targetCountryId;
      const reasoning = String(parsed.reasoning ?? parsed.move ?? rawText).trim();
      return {
        targetCountryId,
        actionType: normalizeActionType(parsed.actionType, reasoning, targetCountryId),
        reasoning,
        source: "openai",
      };
    }

    const inferred = inferTargetIdFromText(rawText) ?? fallback.targetCountryId;
    return {
      targetCountryId: inferred,
      actionType: normalizeActionType(null, rawText, inferred),
      reasoning: rawText.slice(0, 260),
      source: "openai",
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Connection failed";
    onWarning(`Custom Endpoint unreachable (${msg}). Used deterministic fallback.`);
    return fallback;
  }
}

export async function requestDefenseTurn(
  sim: SimState,
  aiMove: { targetCountryId: string; targetName: string; actionType: ActionType; outcome: string; reason: string; reasoning: string },
  config: AgentSettingsConfig,
  onWarning: (msg: string) => void
): Promise<DefenseTurnDecision> {
  const fallback = chooseFallbackDefenseMove(sim, aiMove);

  if (config.engineMode === "fallback") {
    return fallback;
  }

  const simulationJson = serializeSimContextForAgent(sim);
  const aiMoveJson = JSON.stringify(aiMove, null, 2);

  if (config.engineMode === "gemini") {
    try {
      const res = await fetch("/api/agent/gemini/defense", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.geminiModel,
          thinkingMode: config.thinkingMode,
          defenseInstruction: config.defenseInstruction,
          aiMoveJson,
          simulationJson,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onWarning(`Gemini Defense unavailable (${data?.error || `HTTP ${res.status}`}). Used deterministic defense fallback.`);
        return fallback;
      }
      const d = data.decision as { defenseAction?: string; targetCountryId?: string; reasoning?: string };
      const targetId = isValidTargetId(d?.targetCountryId)
        ? String(d.targetCountryId).padStart(3, "0")
        : fallback.targetCountryId;
      const reasoning = String(d?.reasoning || fallback.reasoning).trim();
      return {
        defenseAction: normalizeDefenseAction(d?.defenseAction, reasoning),
        targetCountryId: targetId,
        reasoning,
        source: "gemini",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      onWarning(`Gemini Defense call failed (${msg}). Used deterministic defense fallback.`);
      return fallback;
    }
  }

  // Custom OpenAI-compatible Defense call
  const endpoint = config.openaiEndpoint.trim();
  const model =
    config.openaiModel === "custom"
      ? config.openaiCustomModel.trim() || "gpt-4o-mini"
      : config.openaiModel;

  if (!endpoint) {
    return fallback;
  }

  const userPrompt = [
    `AI Agent Move (JSON):\n${aiMoveJson}`,
    `World Infrastructure State (JSON):\n${simulationJson}`,
    `Respond ONLY with valid JSON: {"defenseAction":"cut_euv_exports|trip_grid_breakers|revoke_water_permit|mineral_embargo","targetCountryId":"<3-digit ISO ID>","reasoning":"<1-2 concise sentences>"}`,
  ].join("\n\n");

  try {
    const res = await fetch("/api/agent/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        model,
        apiKey: config.openaiApiKey,
        systemPrompt: `${config.defenseInstruction}\nAlways reply with valid JSON containing defenseAction, targetCountryId, and reasoning.`,
        userPrompt,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onWarning(`Defense Endpoint error (${data?.error || `HTTP ${res.status}`}). Used deterministic defense fallback.`);
      return fallback;
    }
    const rawText = String(data.content ?? "");
    const parsed = extractJsonObject(rawText);
    if (parsed) {
      const rawId = parsed.targetCountryId ?? parsed.targetId;
      const candidateId = rawId
        ? String(rawId).padStart(3, "0")
        : inferTargetIdFromText(String(parsed.reasoning ?? rawText)) ?? undefined;
      const targetCountryId = isValidTargetId(candidateId)
        ? String(candidateId).padStart(3, "0")
        : fallback.targetCountryId;
      const reasoning = String(parsed.reasoning ?? parsed.counter ?? rawText).trim();
      return {
        defenseAction: normalizeDefenseAction(parsed.defenseAction ?? parsed.defenseType, reasoning),
        targetCountryId,
        reasoning,
        source: "openai",
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}
