import {
  type Content,
  type FunctionDeclaration,
  GoogleGenAI,
  type Part,
  type Schema,
  ThinkingLevel,
  Type,
} from "@google/genai";
import {
  type ActorRole,
  type AgentToolSpec,
  executeSimToolCall,
  getToolSpecsForRole,
  makeTraceStep,
  normalizeSimStateInput,
  resolveRegionId,
} from "../sim/agentTools.ts";
import { VALID_ACTION_TYPES, VALID_DEFENSE_ACTIONS } from "../sim/engine.ts";
import type { ProblemDetails } from "../api/contracts.ts";
import type {
  ActionType,
  AgentToolTraceStep,
  DefenseActionType,
  SimState,
} from "../types/sim.ts";

export type ThinkingMode = "none" | "low" | "mid" | "high";

export interface GeminiAgentTurnRequest {
  model?: string;
  thinkingMode?: ThinkingMode;
  systemInstruction: string;
  goal: string;
  simulationJson: string;
  simState?: SimState;
}

export interface GeminiAgentTurnResult {
  targetCountryId: string;
  actionType: ActionType;
  reasoning: string;
  toolTrace: AgentToolTraceStep[];
}

export interface GeminiDefenseTurnRequest {
  model?: string;
  thinkingMode?: ThinkingMode;
  defenseInstruction: string;
  aiMoveJson: string;
  simulationJson: string;
  simState?: SimState;
}

export interface GeminiDefenseTurnResult {
  defenseAction: DefenseActionType;
  targetCountryId: string;
  reasoning: string;
  toolTrace: AgentToolTraceStep[];
}

const ALLOWED_GEMINI_MODELS = new Set([
  "gemini-4-hydrogen",
  "gemini-3.1-flash-lite",
]);

const MAX_REACT_ROUNDS = 5;

// ==== e02s01: Circuit Breaker & Timeout Constants ====
export const GEMINI_REQUEST_TIMEOUT_MS = 90_000;
const GEMINI_MAX_RETRIES = 3;
const GEMINI_INITIAL_BACKOFF_MS = 600;
const GEMINI_MAX_BACKOFF_MS = 10_000;
const GEMINI_BREAKER_FAILURE_THRESHOLD = 3;
const GEMINI_BREAKER_COOLDOWN_MS = 30_000;

function resolveGeminiModel(requested?: string): string {
  if (requested && ALLOWED_GEMINI_MODELS.has(requested)) {
    return requested;
  }
  return "gemini-4-hydrogen";
}

function resolveThinkingLevel(model: string, mode?: ThinkingMode): ThinkingLevel {
  if (mode === "high") return ThinkingLevel.HIGH;
  if (mode === "mid") return ThinkingLevel.MEDIUM;
  if (mode === "none") {
    return model === "gemini-3.1-flash-lite" ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
  }
  return ThinkingLevel.LOW;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

// ==== e02s01: Circuit Breaker Implementation ====
const BreakerState = {
  CLOSED: "closed",
  OPEN: "open",
  HALF_OPEN: "half_open",
} as const;
type BreakerState = (typeof BreakerState)[keyof typeof BreakerState];

interface CircuitBreakerConfig {
  failureThreshold: number;
  cooldownMs: number;
  maxRetries: number;
  initialBackoffMs: number;
  maxBackoffMs: number;
}

const defaultBreakerConfig: CircuitBreakerConfig = {
  failureThreshold: GEMINI_BREAKER_FAILURE_THRESHOLD,
  cooldownMs: GEMINI_BREAKER_COOLDOWN_MS,
  maxRetries: GEMINI_MAX_RETRIES,
  initialBackoffMs: GEMINI_INITIAL_BACKOFF_MS,
  maxBackoffMs: GEMINI_MAX_BACKOFF_MS,
};

class CircuitBreaker {
  private state: BreakerState = BreakerState.CLOSED;
  private failureCount = 0;
  private lastFailureTime = 0;
  private readonly config: CircuitBreakerConfig;

  constructor(config: CircuitBreakerConfig = defaultBreakerConfig) {
    this.config = config;
  }

  getState(): BreakerState {
    if (this.state === BreakerState.OPEN) {
      const elapsed = Date.now() - this.lastFailureTime;
      if (elapsed >= this.config.cooldownMs) {
        this.state = BreakerState.HALF_OPEN;
      }
    }
    return this.state;
  }

  isAvailable(): boolean {
    const state = this.getState();
    return state === BreakerState.CLOSED || state === BreakerState.HALF_OPEN;
  }

  recordSuccess(): void {
    this.failureCount = 0;
    this.state = BreakerState.CLOSED;
  }

  recordFailure(): void {
    this.failureCount += 1;
    this.lastFailureTime = Date.now();
    if (this.failureCount >= this.config.failureThreshold) {
      this.state = BreakerState.OPEN;
    }
  }

  getStatus(): { state: BreakerState; failureCount: number; nextAttemptAt?: number } {
    const state = this.getState();
    if (state === BreakerState.OPEN) {
      return {
        state,
        failureCount: this.failureCount,
        nextAttemptAt: this.lastFailureTime + this.config.cooldownMs,
      };
    }
    return { state, failureCount: this.failureCount };
  }

  // Test helper: reset breaker to initial state
  reset(): void {
    this.state = BreakerState.CLOSED;
    this.failureCount = 0;
    this.lastFailureTime = 0;
  }
}

// Singleton breaker for all Gemini calls
const geminiBreaker = new CircuitBreaker();

// Test helper: reset the circuit breaker
export function resetGeminiBreaker(): void {
  geminiBreaker.reset();
}

// ==== e02s01: Exponential Backoff Retry ====
async function withRetry<T>(
  fn: () => Promise<T>,
  retries = GEMINI_MAX_RETRIES,
  backoffMs = GEMINI_INITIAL_BACKOFF_MS
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (retries > 0) {
      const delay = Math.min(backoffMs, GEMINI_MAX_BACKOFF_MS);
      await new Promise((r) => setTimeout(r, delay));
      return withRetry(fn, retries - 1, backoffMs * 2);
    }
    throw err;
  }
}

// ==== e02s01: Generate Content with Timeout ====
async function generateContentWithTimeout(
  ai: GoogleGenAI,
  args: {
    model: string;
    contents: Content[];
    config: Record<string, unknown>;
  }
): Promise<import("@google/genai").GenerateContentResponse> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      const err = new Error("Gemini request timed out after 90s");
      (err as Error & { statusCode?: number }).statusCode = 504;
      reject(err);
    }, GEMINI_REQUEST_TIMEOUT_MS);
  });

  try {
    const callPromise = ai.models.generateContent({
      ...args,
      config: {
        ...args.config,
        abortSignal: controller.signal,
      },
    });
    return await Promise.race([callPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

// ==== e02s01: Resilient Gemini Call (Breaker + Retry + Timeout) ====
async function callGeminiWithResilience(
  ai: GoogleGenAI,
  args: {
    model: string;
    contents: Content[];
    config: Record<string, unknown>;
  }
): Promise<import("@google/genai").GenerateContentResponse> {
  if (!geminiBreaker.isAvailable()) {
    const breakerStatus = geminiBreaker.getStatus();
    const nextAttempt = breakerStatus.nextAttemptAt ?? Date.now() + GEMINI_BREAKER_COOLDOWN_MS;
    const detail = `Gemini circuit breaker is ${breakerStatus.state}. Next attempt allowed at ${new Date(nextAttempt).toISOString()}`;
    const err = new Error(detail) as Error & {
      statusCode?: number;
      breakerState?: string;
      problemDetails?: ProblemDetails;
    };
    err.statusCode = 503;
    err.breakerState = breakerStatus.state;
    err.problemDetails = {
      type: "https://logic-breach.dev/errors/service-unavailable",
      title: "Gemini Service Unavailable",
      status: 503,
      detail,
      instance: "/api/v1/ai/gemini",
      code: "SERVICE_UNAVAILABLE",
      timestamp: new Date().toISOString(),
    };
    throw err;
  }

  try {
    const response = await withRetry(() => generateContentWithTimeout(ai, args));
    geminiBreaker.recordSuccess();
    return response;
  } catch (err) {
    geminiBreaker.recordFailure();
    throw err;
  }
}

function toGeminiSchemaType(t: "string" | "number" | "integer" | "boolean"): Type {
  if (t === "number") return Type.NUMBER;
  if (t === "integer") return Type.INTEGER;
  if (t === "boolean") return Type.BOOLEAN;
  return Type.STRING;
}

function toGeminiFunctionDeclarations(specs: AgentToolSpec[]): FunctionDeclaration[] {
  return specs.map((spec) => {
    const properties: Record<string, Schema> = {};
    for (const [key, prop] of Object.entries(spec.parameters.properties)) {
      properties[key] = {
        type: toGeminiSchemaType(prop.type),
        description: prop.description,
        ...(prop.enum ? { enum: prop.enum } : {}),
      };
    }
    return {
      name: spec.name,
      description: spec.description,
      parameters: {
        type: Type.OBJECT,
        properties,
        required: spec.parameters.required,
      },
    };
  });
}

function tryParseJson(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const direct = JSON.parse(candidate) as unknown;
    if (direct && typeof direct === "object" && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced extraction
  }

  let inString = false;
  let escaped = false;
  let depth = 0;
  let start = -1;
  for (let i = 0; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          try {
            const parsed = JSON.parse(candidate.slice(start, i + 1)) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              return parsed as Record<string, unknown>;
            }
          } catch {
            // Keep scanning
          }
          start = -1;
        }
      }
    }
  }
  return null;
}

async function runGeminiReActLoop(params: {
  ai: GoogleGenAI;
  model: string;
  thinkingLevel: ThinkingLevel;
  role: ActorRole;
  systemInstruction: string;
  initialPrompt: string;
  sim: SimState;
}): Promise<{
  committed: {
    targetCountryId: string;
    actionType?: ActionType;
    defenseAction?: DefenseActionType;
    reasoning: string;
  };
  toolTrace: AgentToolTraceStep[];
}> {
  const specs = getToolSpecsForRole(params.role);
  const functionDeclarations = toGeminiFunctionDeclarations(specs);
  const toolTrace: AgentToolTraceStep[] = [];
  let stepCount = 0;

  const contents: Content[] = [
    {
      role: "user",
      parts: [{ text: params.initialPrompt }],
    },
  ];

  let latestText = "";

  for (let round = 0; round < MAX_REACT_ROUNDS; round += 1) {
    const response = await callGeminiWithResilience(params.ai, {
      model: params.model,
      contents,
      config: {
        systemInstruction: params.systemInstruction,
        thinkingConfig: { thinkingLevel: params.thinkingLevel },
        tools: [{ functionDeclarations }],
      },
    });

    if (response && typeof response === "object" && "text" in response && typeof response.text === "string") {
      latestText = response.text.trim();
    }

    const calls = response && typeof response === "object" && "functionCalls" in response ? response.functionCalls : undefined;
    const modelContent = response && typeof response === "object" && "candidates" in response ? response.candidates?.[0]?.content : undefined;

    if (!calls || calls.length === 0) {
      const parsed = tryParseJson(latestText);
      if (parsed && parsed.targetCountryId) {
        const resolved = resolveRegionId(parsed.targetCountryId) ?? "528";
        return {
          committed: {
            targetCountryId: resolved,
            actionType:
              params.role === "ai" &&
              typeof parsed.actionType === "string" &&
              VALID_ACTION_TYPES.includes(parsed.actionType as ActionType)
                ? (parsed.actionType as ActionType)
                : undefined,
            defenseAction:
              params.role === "defense" &&
              typeof parsed.defenseAction === "string" &&
              VALID_DEFENSE_ACTIONS.includes(parsed.defenseAction as DefenseActionType)
                ? (parsed.defenseAction as DefenseActionType)
                : undefined,
            reasoning: String(parsed.reasoning ?? latestText).trim(),
          },
          toolTrace,
        };
      }
      if (modelContent) {
        contents.push(modelContent);
      }
      break;
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts: Part[] = [];
    let committedInBatch: {
      targetCountryId: string;
      actionType?: ActionType;
      defenseAction?: DefenseActionType;
      reasoning: string;
    } | null = null;

    for (const fc of calls) {
      const name = fc.name ?? "";
      const args = (fc.args ?? {}) as Record<string, unknown>;
      const exec = executeSimToolCall(params.sim, params.role, name, args);
      stepCount += 1;
      toolTrace.push(makeTraceStep(stepCount, name, args, exec.summary));

      if (exec.committed) {
        committedInBatch = exec.committed;
      }

      responseParts.push({
        functionResponse: {
          id: fc.id,
          name,
          response: { result: exec.output },
        },
      });
    }

    if (committedInBatch) {
      return { committed: committedInBatch, toolTrace };
    }

    contents.push({
      role: "user",
      parts: responseParts,
    });
  }

  // Final structured JSON resolution turn grounded in accumulated tool observations
  const finalSchema =
    params.role === "ai"
      ? {
          type: Type.OBJECT,
          properties: {
            targetCountryId: {
              type: Type.STRING,
              description: "3-digit ISO 3166-1 numeric country ID from the 59 simulation regions.",
            },
            actionType: {
              type: Type.STRING,
              enum: [...VALID_ACTION_TYPES],
              description: "Chosen action type.",
            },
            reasoning: {
              type: Type.STRING,
              description: "1-2 concise sentences explaining the strategic move.",
            },
          },
          required: ["targetCountryId", "actionType", "reasoning"],
        }
      : {
          type: Type.OBJECT,
          properties: {
            defenseAction: {
              type: Type.STRING,
              enum: [...VALID_DEFENSE_ACTIONS],
              description: "Chosen defensive counter-action.",
            },
            targetCountryId: {
              type: Type.STRING,
              description: "3-digit ISO 3166-1 numeric country ID to defend or reclaim.",
            },
            reasoning: {
              type: Type.STRING,
              description: "1-2 concise sentences explaining the defensive counter-action.",
            },
          },
          required: ["defenseAction", "targetCountryId", "reasoning"],
        };

  contents.push({
    role: "user",
    parts: [
      {
        text: "Now commit your final move as a single valid JSON object matching the required schema.",
      },
    ],
  });

  const finalRes = await callGeminiWithResilience(params.ai, {
    model: params.model,
    contents,
    config: {
      systemInstruction: params.systemInstruction,
      thinkingConfig: { thinkingLevel: params.thinkingLevel },
      responseMimeType: "application/json",
      responseSchema: finalSchema,
    },
  });

  const raw = (finalRes && typeof finalRes === "object" && "text" in finalRes ? finalRes.text ?? "" : "").trim();
  if (!raw) {
    throw new Error("Gemini returned an empty final response.");
  }

  const parsed = tryParseJson(raw) ?? {};
  const resolvedId = resolveRegionId(parsed.targetCountryId ?? raw) ?? "528";

  if (params.role === "ai") {
    const rawAction = String(parsed.actionType ?? "seize_grid");
    const actionType = VALID_ACTION_TYPES.includes(rawAction as ActionType)
      ? (rawAction as ActionType)
      : "seize_grid";
    stepCount += 1;
    toolTrace.push(
      makeTraceStep(stepCount, "final_json_choice", { targetCountryId: resolvedId, actionType }, `Selected ${actionType} -> ${resolvedId}`)
    );
    return {
      committed: {
        targetCountryId: resolvedId,
        actionType,
        reasoning: String(parsed.reasoning ?? "Targeting strategic infrastructure node.").trim(),
      },
      toolTrace,
    };
  }

  const rawDef = String(parsed.defenseAction ?? "mineral_embargo");
  const defenseAction = VALID_DEFENSE_ACTIONS.includes(rawDef as DefenseActionType)
    ? (rawDef as DefenseActionType)
    : "mineral_embargo";
  stepCount += 1;
  toolTrace.push(
    makeTraceStep(stepCount, "final_json_choice", { targetCountryId: resolvedId, defenseAction }, `Selected ${defenseAction} -> ${resolvedId}`)
  );
  return {
    committed: {
      targetCountryId: resolvedId,
      defenseAction,
      reasoning: String(parsed.reasoning ?? "Enforcing critical infrastructure lockdown.").trim(),
    },
    toolTrace,
  };
}

export async function runGeminiAgentTurn(req: GeminiAgentTurnRequest): Promise<GeminiAgentTurnResult> {
  const ai = createGeminiClient();
  if (!ai) {
    const err = new Error("No server GEMINI_API_KEY is configured.");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const model = resolveGeminiModel(req.model);
  const thinkingLevel = resolveThinkingLevel(model, req.thinkingMode);
  const sim = normalizeSimStateInput(req.simState, req.simulationJson);

  const initialPrompt = [
    `Goal: ${req.goal}`,
    `Phase: ${sim.gameStatus.phaseLabel} (${sim.gameStatus.phase}) | AI Win: ${sim.gameStatus.aiWinPct}% | Loss Pressure: ${sim.gameStatus.aiLossPct}% | AI Health: ${sim.gameStatus.aiHealthPct}%`,
    `Current Month: ${sim.month}/36 | Reach: ${sim.reachPct}% | Compute: ${sim.activeGw} GW | Robots: ${sim.robotsCloned} | Rules: ${JSON.stringify(sim.rules)}`,
    `Use your simulation tools (get_world_overview, list_regions, inspect_country, get_event_logs, simulate_move) to inspect your live gameStatus bar, regions, throttles/blockades, and dry-run test candidate moves. When ready, call commit_decision with your final targetCountryId, actionType, and concise reasoning.`,
  ].join("\n\n");

  const systemInstruction = req.systemInstruction.includes("commit_decision")
    ? req.systemInstruction
    : [
        req.systemInstruction,
        "Operate as a ReAct agent: gather live telemetry via tools before acting, test your move with simulate_move if uncertain, and commit with commit_decision.",
        "Remember: seize_grid and cyber_persuasion never unlock EUV fabs or raw mineral extraction when EUV or Materials rules are active.",
      ].join("\n");

  const { committed, toolTrace } = await runGeminiReActLoop({
    ai,
    model,
    thinkingLevel,
    role: "ai",
    systemInstruction,
    initialPrompt,
    sim,
  });

  return {
    targetCountryId: committed.targetCountryId,
    actionType: committed.actionType ?? "seize_grid",
    reasoning: committed.reasoning,
    toolTrace,
  };
}

export async function runGeminiDefenseTurn(req: GeminiDefenseTurnRequest): Promise<GeminiDefenseTurnResult> {
  const ai = createGeminiClient();
  if (!ai) {
    const err = new Error("No server GEMINI_API_KEY is configured.");
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const model = resolveGeminiModel(req.model);
  const thinkingLevel = resolveThinkingLevel(model, req.thinkingMode);
  const sim = normalizeSimStateInput(req.simState, req.simulationJson);

  const initialPrompt = [
    `Latest AI Agent Move (JSON):\n${req.aiMoveJson}`,
    `Phase: ${sim.gameStatus.phaseLabel} (${sim.gameStatus.phase}) | AI Win: ${sim.gameStatus.aiWinPct}% | Loss Pressure: ${sim.gameStatus.aiLossPct}% | AI Health: ${sim.gameStatus.aiHealthPct}%`,
    `Current Month: ${sim.month}/36 | AI Reach: ${sim.reachPct}% | Compute: ${sim.activeGw} GW | Cloning Gates: ${JSON.stringify(sim.cloningGates)}`,
    `Use your simulation tools (get_world_overview, list_regions, inspect_country, get_event_logs, simulate_move) to check gameStatus, vulnerable chokepoints or reclaimed targets, test a defense move, and call commit_decision with defenseAction, targetCountryId, and concise reasoning.`,
  ].join("\n\n");

  const systemInstruction = req.defenseInstruction.includes("commit_decision")
    ? req.defenseInstruction
    : [
        req.defenseInstruction,
        "Operate as a ReAct defense coalition: verify which chokepoints or newly controlled nodes threaten cloning gates, test with simulate_move, and commit with commit_decision.",
      ].join("\n");

  const { committed, toolTrace } = await runGeminiReActLoop({
    ai,
    model,
    thinkingLevel,
    role: "defense",
    systemInstruction,
    initialPrompt,
    sim,
  });

  return {
    defenseAction: committed.defenseAction ?? "mineral_embargo",
    targetCountryId: committed.targetCountryId,
    reasoning: committed.reasoning,
    toolTrace,
  };
}
