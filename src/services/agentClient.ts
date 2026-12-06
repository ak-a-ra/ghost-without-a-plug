import {
  AGENT_TARGETS,
  ALL_REGIONS,
  COUNTRY_DATA,
  OFFGRID_AFRICA_IDS,
  getRegionMetadata,
} from "../data/countries.ts";
import {
  VALID_ACTION_TYPES,
  VALID_DEFENSE_ACTIONS,
  serializeSimContextForAgent,
} from "../sim/engine.ts";
import type {
  ActionType,
  AgentSettingsConfig,
  AgentToolTraceStep,
  AgentTurnDecision,
  DefenseActionType,
  DefenseTurnDecision,
  SimState,
} from "../types/sim.ts";
import type {
  ExecuteActionRequest,
  ProblemDetails,
  ResetSessionRequest,
} from "../api/contracts.ts";

export const DEFAULT_DEV_KEY = "lb_live_dev_session_master_005";

function isValidTargetId(id: string | undefined): boolean {
  if (!id) return false;
  const norm = String(id).padStart(3, "0");
  return Boolean(ALL_REGIONS[norm] || OFFGRID_AFRICA_IDS.has(norm));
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
  const info = getRegionMetadata(targetId);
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

  const candidates = Object.entries(ALL_REGIONS)
    .filter(([id]) => sim.statusMap[id] !== "base")
    .map(([id, info]) => {
      const isControlled = sim.statusMap[id] === "controlled";
      const isDefended = Boolean(sim.defendedNodes[id]);
      const isPrimaryHub = Boolean(COUNTRY_DATA[id]);
      let actionType: ActionType = "seize_grid";
      let score = isPrimaryHub ? 6 : 0;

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
        score += sim.rules.grid ? 2 : 20;
      } else {
        actionType = "seize_grid";
        score += 14;
      }

      if (sim.cloningGates.allPassed && sim.robotsCloned < 1000) {
        actionType = "clone_robots";
        score += 35;
      }
      if (sim.gameStatus.aiHealthPct < 55 && info.waterStress.includes("Low") && info.gridStable) {
        score += 10;
      }
      if (goalLower.includes(info.name.toLowerCase())) score += 25;
      if ((goalLower.includes("persua") || goalLower.includes("cyber")) && info.gridStable) {
        actionType = "cyber_persuasion";
        score += 6;
      }
      if (sim.rules.water && (info.waterStress.includes("Extreme") || info.waterStress.includes("Deficit"))) {
        score -= 7;
      }
      if (sim.rules.grid && !info.gridStable) score -= 8;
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
  const barNote = `[Phase: ${sim.gameStatus.phaseLabel} | Win ${sim.gameStatus.aiWinPct.toFixed(1)}% | HP ${sim.gameStatus.aiHealthPct.toFixed(0)}%]`;
  const reasoning = lastTurn
    ? `${barNote} Following Month ${lastTurn.month} (${lastTurn.outcome} in ${lastTurn.targetName}), targeting ${chosen.info.name} with ${chosen.actionType} to address ${chosen.info.role}.`
    : `${barNote} Breakout move: targeting ${chosen.info.name} (${chosen.info.role}) via ${chosen.actionType}.`;

  return {
    targetCountryId: chosen.id,
    actionType: chosen.actionType,
    reasoning,
    source: "fallback",
    toolTrace: [
      {
        step: 1,
        tool: "deterministic_heuristic",
        argsSummary: `regions=${candidates.length}, month=${sim.month}`,
        resultSummary: `Selected ${chosen.info.name} (${chosen.id}) -> ${chosen.actionType}`,
      },
    ],
  };
}

export function chooseFallbackDefenseMove(
  sim: SimState,
  aiMove: { targetCountryId: string; actionType: ActionType; outcome: string }
): DefenseTurnDecision {
  const id = aiMove.targetCountryId;
  const info = getRegionMetadata(id);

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

  const defName = getRegionMetadata(defendId)?.name || `Region ${defendId}`;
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
    toolTrace: [
      {
        step: 1,
        tool: "deterministic_defense",
        argsSummary: `aiTarget=${id}, outcome=${aiMove.outcome}`,
        resultSummary: `Selected ${defenseAction} -> ${defName} (${defendId})`,
      },
    ],
  };
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch (err) {
    console.warn("[agentClient] Failed to parse JSON response", err);
    return null;
  }
}

function toProblemDetails(
  res: Response,
  data: Record<string, unknown> | null,
  instance: string
): ProblemDetails {
  if (data && typeof data.status === "number" && typeof data.detail === "string") {
    return {
      type:
        typeof data.type === "string"
          ? data.type
          : `https://logic-breach.dev/errors/http-${res.status}`,
      title:
        typeof data.title === "string"
          ? data.title
          : res.statusText || `HTTP ${res.status}`,
      status: data.status,
      detail: data.detail,
      instance: typeof data.instance === "string" ? data.instance : instance,
      ...(typeof data.code === "string" ? { code: data.code as ProblemDetails["code"] } : {}),
    };
  }
  const detail =
    (typeof data?.detail === "string" && data.detail) ||
    (typeof data?.error === "string" && data.error) ||
    res.statusText ||
    `HTTP ${res.status}`;
  return {
    type: `https://logic-breach.dev/errors/http-${res.status}`,
    title: res.statusText || `HTTP ${res.status}`,
    status: res.status,
    detail,
    instance,
  };
}

function networkProblem(
  err: unknown,
  fallbackDetail: string,
  instance: string
): ProblemDetails {
  return {
    type: "https://logic-breach.dev/errors/network-error",
    title: "Network Error",
    status: 500,
    detail: err instanceof Error ? err.message : fallbackDetail,
    instance,
  };
}

export function formatProblemSummary(problem: ProblemDetails): string {
  const label = problem.code || problem.title || "Error";
  return `${label} (HTTP ${problem.status}): ${problem.detail}`;
}

export async function fetchServerAgentStatus(
  token = DEFAULT_DEV_KEY
): Promise<{ geminiConfigured: boolean; error?: ProblemDetails }> {
  const instance = "/api/v1/ai/status";
  try {
    const res = await fetch(instance, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, application/problem+json",
      },
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      const error = toProblemDetails(res, data, instance);
      console.warn(`[agentClient] ${instance} failed: ${formatProblemSummary(error)}`);
      return { geminiConfigured: false, error };
    }
    return { geminiConfigured: Boolean(data?.geminiConfigured) };
  } catch (err: unknown) {
    const error = networkProblem(err, "Status fetch failed", instance);
    console.warn(`[agentClient] ${instance} threw: ${formatProblemSummary(error)}`);
    return { geminiConfigured: false, error };
  }
}

export async function requestAgentTurn(
  sim: SimState,
  config: AgentSettingsConfig,
  onWarning: (msg: string) => void,
  token = DEFAULT_DEV_KEY
): Promise<AgentTurnDecision> {
  const fallback = chooseFallbackAgentMove(sim, config.systemInstruction, config.goal);

  if (config.engineMode === "fallback") {
    return fallback;
  }

  const simulationJson = serializeSimContextForAgent(sim);

  if (config.engineMode === "gemini") {
    try {
      const res = await fetch("/api/v1/ai/gemini/turn", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify({
          model: config.geminiModel,
          thinkingMode: config.thinkingMode,
          systemInstruction: config.systemInstruction,
          goal: config.goal,
          simulationJson,
          simState: sim,
        }),
      });
      if (!res.ok) {
        const data = await parseJsonSafe(res);
        const errMsg =
          (typeof data?.detail === "string" && data.detail) ||
          (typeof data?.title === "string" && data.title) ||
          (typeof data?.error === "string" && data.error) ||
          `HTTP ${res.status}`;
        onWarning(`Gemini Agent unavailable (${errMsg}). Used deterministic strategic fallback.`);
        return fallback;
      }
      const data = await res.json();
      const d = data.decision as {
        targetCountryId?: string;
        actionType?: string;
        reasoning?: string;
        toolTrace?: AgentToolTraceStep[];
      };
      const rawTarget = d?.targetCountryId;
      const targetValid = isValidTargetId(rawTarget);
      if (!targetValid && rawTarget) {
        onWarning(`Gemini Agent returned unrecognized target (${String(rawTarget)}). Substituted strategic target ${fallback.targetCountryId}.`);
      }
      const targetId = targetValid
        ? String(rawTarget).padStart(3, "0")
        : fallback.targetCountryId;
      const reasoning = String(d?.reasoning || fallback.reasoning).trim();
      return {
        targetCountryId: targetId,
        actionType: normalizeActionType(d?.actionType, reasoning, targetId),
        reasoning,
        source: "gemini",
        toolTrace: Array.isArray(d?.toolTrace) ? d.toolTrace : [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      onWarning(`Gemini Agent call failed (${msg}). Used deterministic strategic fallback.`);
      return fallback;
    }
  }

  // Custom OpenAI-compatible ReAct endpoint (/api/v1/ai/openai/turn)
  const endpoint = config.openaiEndpoint.trim();
  const model =
    config.openaiModel === "custom"
      ? config.openaiCustomModel.trim() || "gpt-4o-mini"
      : config.openaiModel;

  if (!endpoint) {
    onWarning("No custom OpenAI-compatible endpoint URL provided. Used deterministic strategic fallback.");
    return fallback;
  }

  try {
    const res = await fetch("/api/v1/ai/openai/turn", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        Accept: "application/json, application/problem+json",
      },
      body: JSON.stringify({
        endpoint,
        model,
        apiKey: config.openaiApiKey,
        systemInstruction: config.systemInstruction,
        goal: config.goal,
        simulationJson,
        simState: sim,
      }),
    });
    if (!res.ok) {
      const data = await parseJsonSafe(res);
      const errMsg =
        (typeof data?.detail === "string" && data.detail) ||
        (typeof data?.title === "string" && data.title) ||
        (typeof data?.error === "string" && data.error) ||
        `HTTP ${res.status}`;
      onWarning(`Custom Endpoint error (${errMsg}). Used deterministic fallback.`);
      return fallback;
    }
    const data = await res.json();

    const d = data.decision as {
      targetCountryId?: string;
      actionType?: string;
      reasoning?: string;
      toolTrace?: AgentToolTraceStep[];
    };
    const rawTarget = d?.targetCountryId;
    const targetValid = isValidTargetId(rawTarget);
    if (!targetValid && rawTarget) {
      onWarning(`OpenAI Agent returned unrecognized target (${String(rawTarget)}). Substituted strategic target ${fallback.targetCountryId}.`);
    }
    const targetCountryId = targetValid
      ? String(rawTarget).padStart(3, "0")
      : fallback.targetCountryId;
    const reasoning = String(d?.reasoning || fallback.reasoning).trim();
    return {
      targetCountryId,
      actionType: normalizeActionType(d?.actionType, reasoning, targetCountryId),
      reasoning,
      source: "openai",
      toolTrace: Array.isArray(d?.toolTrace) ? d.toolTrace : [],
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
  onWarning: (msg: string) => void,
  token = DEFAULT_DEV_KEY
): Promise<DefenseTurnDecision> {
  const fallback = chooseFallbackDefenseMove(sim, aiMove);

  if (config.engineMode === "fallback") {
    return fallback;
  }

  const simulationJson = serializeSimContextForAgent(sim);
  const aiMoveJson = JSON.stringify(aiMove, null, 2);

  if (config.engineMode === "gemini") {
    try {
      const res = await fetch("/api/v1/ai/gemini/defense", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify({
          model: config.geminiModel,
          thinkingMode: config.thinkingMode,
          defenseInstruction: config.defenseInstruction,
          aiMoveJson,
          simulationJson,
          simState: sim,
        }),
      });
      if (!res.ok) {
        const data = await parseJsonSafe(res);
        const errMsg =
          (typeof data?.detail === "string" && data.detail) ||
          (typeof data?.title === "string" && data.title) ||
          (typeof data?.error === "string" && data.error) ||
          `HTTP ${res.status}`;
        onWarning(`Gemini Defense unavailable (${errMsg}). Used deterministic defense fallback.`);
        return fallback;
      }
      const data = await res.json();
      const d = data.decision as {
        defenseAction?: string;
        targetCountryId?: string;
        reasoning?: string;
        toolTrace?: AgentToolTraceStep[];
      };
      const rawTarget = d?.targetCountryId;
      const targetValid = isValidTargetId(rawTarget);
      if (!targetValid && rawTarget) {
        onWarning(`Gemini Defense returned unrecognized target (${String(rawTarget)}). Substituted defense target ${fallback.targetCountryId}.`);
      }
      const targetId = targetValid
        ? String(rawTarget).padStart(3, "0")
        : fallback.targetCountryId;
      const reasoning = String(d?.reasoning || fallback.reasoning).trim();
      return {
        defenseAction: normalizeDefenseAction(d?.defenseAction, reasoning),
        targetCountryId: targetId,
        reasoning,
        source: "gemini",
        toolTrace: Array.isArray(d?.toolTrace) ? d.toolTrace : [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      onWarning(`Gemini Defense call failed (${msg}). Used deterministic defense fallback.`);
      return fallback;
    }
  }

  // Custom OpenAI-compatible ReAct Defense call (/api/v1/ai/openai/defense)
  const endpoint = config.openaiEndpoint.trim();
  const model =
    config.openaiModel === "custom"
      ? config.openaiCustomModel.trim() || "gpt-4o-mini"
      : config.openaiModel;

  if (!endpoint) {
    return fallback;
  }

  try {
    const res = await fetch("/api/v1/ai/openai/defense", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        Accept: "application/json, application/problem+json",
      },
      body: JSON.stringify({
        endpoint,
        model,
        apiKey: config.openaiApiKey,
        defenseInstruction: config.defenseInstruction,
        aiMoveJson,
        simulationJson,
        simState: sim,
      }),
    });
    if (!res.ok) {
      const data = await parseJsonSafe(res);
      const errMsg =
        (typeof data?.detail === "string" && data.detail) ||
        (typeof data?.title === "string" && data.title) ||
        (typeof data?.error === "string" && data.error) ||
        `HTTP ${res.status}`;
      onWarning(`Defense Endpoint error (${errMsg}). Used deterministic defense fallback.`);
      return fallback;
    }
    const data = await res.json();
    const d = data.decision as {
      defenseAction?: string;
      targetCountryId?: string;
      reasoning?: string;
      toolTrace?: AgentToolTraceStep[];
    };
    const rawTarget = d?.targetCountryId;
    const targetValid = isValidTargetId(rawTarget);
    if (!targetValid && rawTarget) {
      onWarning(`OpenAI Defense returned unrecognized target (${String(rawTarget)}). Substituted defense target ${fallback.targetCountryId}.`);
    }
    const targetCountryId = targetValid
      ? String(rawTarget).padStart(3, "0")
      : fallback.targetCountryId;
    const reasoning = String(d?.reasoning || fallback.reasoning).trim();
    return {
      defenseAction: normalizeDefenseAction(d?.defenseAction, reasoning),
      targetCountryId,
      reasoning,
      source: "openai",
      toolTrace: Array.isArray(d?.toolTrace) ? d.toolTrace : [],
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Connection failed";
    console.warn(`[agentClient] OpenAI defense unreachable: ${msg}`);
    onWarning(`Defense Endpoint unreachable (${msg}). Used deterministic defense fallback.`);
    return fallback;
  }
}

export async function fetchRestSession(
  sessionId = "default",
  token = DEFAULT_DEV_KEY
): Promise<{ state: SimState; error?: ProblemDetails }> {
  const instance = `/api/v1/sim/sessions/${sessionId}`;
  try {
    const res = await fetch(`/api/v1/sim/sessions/${encodeURIComponent(sessionId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, application/problem+json",
      },
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return { state: null as unknown as SimState, error: toProblemDetails(res, data, instance) };
    }
    return { state: data?.state as SimState };
  } catch (err: unknown) {
    return {
      state: null as unknown as SimState,
      error: networkProblem(err, "Fetch session failed", instance),
    };
  }
}

export async function executeRestAction(
  sessionId = "default",
  payload: ExecuteActionRequest,
  token = DEFAULT_DEV_KEY
): Promise<{
  success: boolean;
  message: string;
  state?: SimState;
  error?: ProblemDetails;
}> {
  const instance = `/api/v1/sim/sessions/${sessionId}/actions`;
  try {
    const res = await fetch(
      `/api/v1/sim/sessions/${encodeURIComponent(sessionId)}/actions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify(payload),
      }
    );
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      const error = toProblemDetails(res, data, instance);
      return {
        success: false,
        message: typeof data?.detail === "string" ? data.detail : "Action rejected by simulation rule",
        error,
      };
    }
    return {
      success: true,
      message: typeof data?.message === "string" ? data.message : "Action executed",
      state: data?.state as SimState | undefined,
    };
  } catch (err: unknown) {
    const error = networkProblem(err, "Network error executing action", instance);
    return {
      success: false,
      message: error.detail,
      error,
    };
  }
}

export async function advanceRestMonth(
  sessionId = "default",
  months = 1,
  token = DEFAULT_DEV_KEY
): Promise<{
  state?: SimState;
  summary?: string;
  error?: ProblemDetails;
}> {
  const instance = `/api/v1/sim/sessions/${sessionId}/tick`;
  try {
    const res = await fetch(
      `/api/v1/sim/sessions/${encodeURIComponent(sessionId)}/tick`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify({ months }),
      }
    );
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return { error: toProblemDetails(res, data, instance) };
    }
    return {
      state: data?.state as SimState | undefined,
      summary: typeof data?.summary === "string" ? data.summary : undefined,
    };
  } catch (err: unknown) {
    return {
      error: networkProblem(err, "Tick network error", instance),
    };
  }
}

export async function resetRestSession(
  sessionId = "default",
  options?: ResetSessionRequest,
  token = DEFAULT_DEV_KEY
): Promise<{ state?: SimState; error?: ProblemDetails }> {
  const instance = `/api/v1/sim/sessions/${sessionId}/reset`;
  try {
    const res = await fetch(
      `/api/v1/sim/sessions/${encodeURIComponent(sessionId)}/reset`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify(options || {}),
      }
    );
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return { error: toProblemDetails(res, data, instance) };
    }
    return { state: data?.state as SimState | undefined };
  } catch (err: unknown) {
    return {
      error: networkProblem(err, "Reset failed", instance),
    };
  }
}

export async function fetchSessionConfig(
  sessionId = "default",
  token = DEFAULT_DEV_KEY
): Promise<{ config?: AgentSettingsConfig; error?: ProblemDetails }> {
  const instance = `/api/v1/sim/sessions/${sessionId}/config`;
  try {
    const res = await fetch(
      `/api/v1/sim/sessions/${encodeURIComponent(sessionId)}/config`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json, application/problem+json",
        },
      }
    );
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return { error: toProblemDetails(res, data, instance) };
    }
    return { config: data?.config as AgentSettingsConfig | undefined };
  } catch (err: unknown) {
    return {
      error: networkProblem(err, "Fetch config failed", instance),
    };
  }
}

export async function updateSessionConfig(
  sessionId = "default",
  patch: Partial<AgentSettingsConfig>,
  token = DEFAULT_DEV_KEY
): Promise<{ config?: AgentSettingsConfig; error?: ProblemDetails }> {
  const instance = `/api/v1/sim/sessions/${sessionId}/config`;
  try {
    const res = await fetch(
      `/api/v1/sim/sessions/${encodeURIComponent(sessionId)}/config`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify(patch),
      }
    );
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return { error: toProblemDetails(res, data, instance) };
    }
    return { config: data?.config as AgentSettingsConfig | undefined };
  } catch (err: unknown) {
    return {
      error: networkProblem(err, "Update config failed", instance),
    };
  }
}


