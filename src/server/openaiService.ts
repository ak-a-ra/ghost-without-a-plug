import {
  ActorRole,
  AgentToolSpec,
  executeSimToolCall,
  getToolSpecsForRole,
  makeTraceStep,
  normalizeSimStateInput,
  resolveRegionId,
} from "../sim/agentTools.ts";
import { VALID_ACTION_TYPES, VALID_DEFENSE_ACTIONS } from "../sim/engine.ts";
import type {
  ActionType,
  AgentToolTraceStep,
  DefenseActionType,
  SimState,
} from "../types/sim.ts";

const MAX_REACT_ROUNDS = 5;
const REQUEST_TIMEOUT_MS = 30_000;
const OPENAI_MAX_TOKENS = 1200;

export interface OpenAiReActRequest {
  endpoint: string;
  model: string;
  apiKey?: string;
  role: ActorRole;
  systemInstruction: string;
  goal?: string;
  aiMoveJson?: string;
  simulationJson: string;
  simState?: SimState;
}

export interface OpenAiToolCall {
  id: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

export function validateOpenAiEndpointUrl(endpoint: string): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint.trim());
  } catch {
    const err = new Error("Invalid endpoint URL.");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    const err = new Error("Endpoint must use http:// or https://.");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  if (
    parsedUrl.hostname === "169.254.169.254" ||
    parsedUrl.hostname === "metadata.google.internal"
  ) {
    const err = new Error("Disallowed endpoint host.");
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const clean = endpoint.trim().replace(/\/+$/, "");
  return clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;
}

function toOpenAiTools(specs: AgentToolSpec[]) {
  return specs.map((spec) => ({
    type: "function" as const,
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }));
}

function tryParseJson(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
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

async function callOpenAiChat(params: {
  targetUrl: string;
  apiKey?: string;
  model: string;
  messages: OpenAiMessage[];
  tools?: ReturnType<typeof toOpenAiTools>;
  toolChoice?: "auto" | "none";
}): Promise<{ message: OpenAiMessage }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (typeof params.apiKey === "string" && params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const body: Record<string, unknown> = {
      model: params.model,
      max_tokens: OPENAI_MAX_TOKENS,
      messages: params.messages,
    };
    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools;
      body.tool_choice = params.toolChoice ?? "auto";
    }

    const upstream = await fetch(params.targetUrl, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    const rawText = await upstream.text();
    if (!upstream.ok) {
      let detail = rawText;
      try {
        const parsedErr = JSON.parse(rawText);
        detail = parsedErr?.error?.message || rawText;
      } catch {
        // keep rawText
      }
      const err = new Error(
        `Upstream endpoint returned HTTP ${upstream.status}: ${String(detail).slice(0, 220)}`
      );
      (err as Error & { statusCode?: number; detail?: string }).statusCode = upstream.status;
      (err as Error & { detail?: string }).detail = String(detail);
      throw err;
    }

    const data = JSON.parse(rawText) as {
      choices?: Array<{ message?: OpenAiMessage }>;
    };
    const msg = data?.choices?.[0]?.message;
    if (!msg) {
      const err = new Error("Upstream endpoint returned empty choice message.");
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }
    return { message: msg };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      const timeoutErr = new Error("Custom endpoint request timed out after 30s.");
      (timeoutErr as Error & { statusCode?: number }).statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function runOpenAiReActTurn(req: OpenAiReActRequest): Promise<{
  targetCountryId: string;
  actionType?: ActionType;
  defenseAction?: DefenseActionType;
  reasoning: string;
  toolTrace: AgentToolTraceStep[];
}> {
  const targetUrl = validateOpenAiEndpointUrl(req.endpoint);
  const sim = normalizeSimStateInput(req.simState, req.simulationJson);
  const tools = toOpenAiTools(getToolSpecsForRole(req.role));
  const toolTrace: AgentToolTraceStep[] = [];
  let stepCount = 0;

  const sysMsg =
    req.systemInstruction.includes("commit_decision")
      ? req.systemInstruction
      : req.role === "ai"
        ? `${req.systemInstruction}\nOperate as a ReAct agent using your simulation tools (get_world_overview, list_regions, inspect_country, get_event_logs, simulate_move, commit_decision). Remember: seize_grid and cyber_persuasion never unlock EUV fabs or raw mineral extraction when EUV or Materials rules are active.`
        : `${req.systemInstruction}\nOperate as a ReAct defense coalition using your simulation tools (get_world_overview, list_regions, inspect_country, get_event_logs, simulate_move, commit_decision) to identify chokepoints and commit a counter-move.`;

  const userInitial =
    req.role === "ai"
      ? [
          `Goal: ${req.goal ?? ""}`,
          `Phase: ${sim.gameStatus.phaseLabel} (${sim.gameStatus.phase}) | AI Win: ${sim.gameStatus.aiWinPct}% | Loss Pressure: ${sim.gameStatus.aiLossPct}% | AI Health: ${sim.gameStatus.aiHealthPct}%`,
          `Current Month: ${sim.month}/36 | Reach: ${sim.reachPct}% | Compute: ${sim.activeGw} GW | Robots: ${sim.robotsCloned} | Rules: ${JSON.stringify(sim.rules)}`,
          `Inspect your live gameStatus bar and simulation regions via your tools, test candidate moves with simulate_move if needed, and call commit_decision (or reply with valid JSON) with targetCountryId, actionType, and reasoning.`,
        ].join("\n\n")
      : [
          `Latest AI Agent Move (JSON):\n${req.aiMoveJson ?? "{}"}`,
          `Phase: ${sim.gameStatus.phaseLabel} (${sim.gameStatus.phase}) | AI Win: ${sim.gameStatus.aiWinPct}% | Loss Pressure: ${sim.gameStatus.aiLossPct}% | AI Health: ${sim.gameStatus.aiHealthPct}%`,
          `Current Month: ${sim.month}/36 | AI Reach: ${sim.reachPct}% | Compute: ${sim.activeGw} GW | Cloning Gates: ${JSON.stringify(sim.cloningGates)}`,
          `Inspect gameStatus and simulation regions via your tools, test a counter-measure with simulate_move if needed, and call commit_decision (or reply with valid JSON) with defenseAction, targetCountryId, and reasoning.`,
        ].join("\n\n");

  const messages: OpenAiMessage[] = [
    { role: "system", content: sysMsg },
    { role: "user", content: userInitial },
  ];

  let toolsSupported = true;
  let lastContent = "";

  for (let round = 0; round < MAX_REACT_ROUNDS; round += 1) {
    let message: OpenAiMessage;
    try {
      const res = await callOpenAiChat({
        targetUrl,
        apiKey: req.apiKey,
        model: req.model,
        messages,
        tools: toolsSupported ? tools : undefined,
        toolChoice: toolsSupported ? "auto" : undefined,
      });
      message = res.message;
    } catch (err: unknown) {
      const status = (err as { statusCode?: number })?.statusCode;
      const msgText = err instanceof Error ? err.message.toLowerCase() : "";
      if (
        round === 0 &&
        toolsSupported &&
        (status === 400 || status === 422) &&
        (msgText.includes("tool") || msgText.includes("function"))
      ) {
        toolsSupported = false;
        stepCount += 1;
        toolTrace.push(
          makeTraceStep(
            stepCount,
            "single_shot_fallback",
            { reason: "Endpoint rejected tool schema" },
            "Switched to full-context JSON turn"
          )
        );
        messages[1] = {
          role: "user",
          content: [
            req.role === "ai"
              ? `Goal: ${req.goal ?? ""}`
              : `Latest AI Agent Move (JSON):\n${req.aiMoveJson ?? "{}"}`,
            `Live World State (JSON):\n${req.simulationJson}`,
            req.role === "ai"
              ? `Respond ONLY with valid JSON: {"targetCountryId":"<3-digit ISO ID>","actionType":"seize_grid|secure_euv|mine_resource|clone_robots|cyber_persuasion","reasoning":"<1-2 concise sentences>"}`
              : `Respond ONLY with valid JSON: {"defenseAction":"cut_euv_exports|trip_grid_breakers|revoke_water_permit|mineral_embargo","targetCountryId":"<3-digit ISO ID>","reasoning":"<1-2 concise sentences>"}`,
          ].join("\n\n"),
        };
        const retryRes = await callOpenAiChat({
          targetUrl,
          apiKey: req.apiKey,
          model: req.model,
          messages,
        });
        message = retryRes.message;
      } else {
        throw err;
      }
    }

    if (typeof message.content === "string" && message.content.trim()) {
      lastContent = message.content.trim();
    }

    const calls = message.tool_calls;
    if (!calls || calls.length === 0) {
      const parsed = tryParseJson(lastContent);
      if (parsed && (parsed.targetCountryId || parsed.targetId)) {
        const resolvedId =
          resolveRegionId(parsed.targetCountryId ?? parsed.targetId) ?? "528";
        if (req.role === "ai") {
          const rawAct = String(parsed.actionType ?? "seize_grid");
          const actionType = VALID_ACTION_TYPES.includes(rawAct as ActionType)
            ? (rawAct as ActionType)
            : "seize_grid";
          return {
            targetCountryId: resolvedId,
            actionType,
            reasoning: String(parsed.reasoning ?? lastContent).trim(),
            toolTrace,
          };
        }
        const rawDef = String(parsed.defenseAction ?? parsed.defenseType ?? "mineral_embargo");
        const defenseAction = VALID_DEFENSE_ACTIONS.includes(rawDef as DefenseActionType)
          ? (rawDef as DefenseActionType)
          : "mineral_embargo";
        return {
          targetCountryId: resolvedId,
          defenseAction,
          reasoning: String(parsed.reasoning ?? lastContent).trim(),
          toolTrace,
        };
      }
      break;
    }

    messages.push(message);

    let committedInBatch: {
      targetCountryId: string;
      actionType?: ActionType;
      defenseAction?: DefenseActionType;
      reasoning: string;
    } | null = null;

    for (const tc of calls) {
      const fnName = tc.function?.name ?? "";
      let parsedArgs: Record<string, unknown> = {};
      if (typeof tc.function?.arguments === "string" && tc.function.arguments.trim()) {
        try {
          parsedArgs = JSON.parse(tc.function.arguments) as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
      }

      const exec = executeSimToolCall(sim, req.role, fnName, parsedArgs);
      stepCount += 1;
      toolTrace.push(makeTraceStep(stepCount, fnName, parsedArgs, exec.summary));

      if (exec.committed) {
        committedInBatch = exec.committed;
      }

      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(exec.output),
      });
    }

    if (committedInBatch) {
      return {
        ...committedInBatch,
        toolTrace,
      };
    }
  }

  // Final structured JSON turn without tools
  messages.push({
    role: "user",
    content:
      req.role === "ai"
        ? `Now commit your final move ONLY as valid JSON: {"targetCountryId":"<3-digit ISO ID>","actionType":"seize_grid|secure_euv|mine_resource|clone_robots|cyber_persuasion","reasoning":"<1-2 concise sentences>"}`
        : `Now commit your final move ONLY as valid JSON: {"defenseAction":"cut_euv_exports|trip_grid_breakers|revoke_water_permit|mineral_embargo","targetCountryId":"<3-digit ISO ID>","reasoning":"<1-2 concise sentences>"}`,
  });

  const finalRes = await callOpenAiChat({
    targetUrl,
    apiKey: req.apiKey,
    model: req.model,
    messages,
  });

  const finalText = String(finalRes.message.content ?? lastContent).trim();
  const parsed = tryParseJson(finalText);
  const resolvedId =
    resolveRegionId(parsed?.targetCountryId ?? parsed?.targetId ?? finalText) ?? "528";

  if (req.role === "ai") {
    const rawAct = String(parsed?.actionType ?? "seize_grid");
    const actionType = VALID_ACTION_TYPES.includes(rawAct as ActionType)
      ? (rawAct as ActionType)
      : "seize_grid";
    return {
      targetCountryId: resolvedId,
      actionType,
      reasoning: String(parsed?.reasoning ?? finalText.slice(0, 260)).trim(),
      toolTrace,
    };
  }

  const rawDef = String(parsed?.defenseAction ?? parsed?.defenseType ?? "mineral_embargo");
  const defenseAction = VALID_DEFENSE_ACTIONS.includes(rawDef as DefenseActionType)
    ? (rawDef as DefenseActionType)
    : "mineral_embargo";
  return {
    targetCountryId: resolvedId,
    defenseAction,
    reasoning: String(parsed?.reasoning ?? finalText.slice(0, 260)).trim(),
    toolTrace,
  };
}
