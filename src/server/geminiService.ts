import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export type ThinkingMode = "none" | "low" | "mid" | "high";

export interface GeminiAgentTurnRequest {
  model?: string;
  thinkingMode?: ThinkingMode;
  systemInstruction: string;
  goal: string;
  simulationJson: string;
}

export interface GeminiAgentTurnResult {
  targetCountryId: string;
  actionType: "seize_grid" | "secure_euv" | "mine_resource" | "clone_robots" | "cyber_persuasion";
  reasoning: string;
}

export interface GeminiDefenseTurnRequest {
  model?: string;
  thinkingMode?: ThinkingMode;
  defenseInstruction: string;
  aiMoveJson: string;
  simulationJson: string;
}

export interface GeminiDefenseTurnResult {
  defenseAction: "cut_euv_exports" | "trip_grid_breakers" | "revoke_water_permit" | "mineral_embargo";
  targetCountryId: string;
  reasoning: string;
}

const ALLOWED_GEMINI_MODELS = new Set([
  "gemini-4-hydrogen",
  "gemini-3.1-flash-lite",
]);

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

async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 600));
      return withRetry(fn, retries - 1);
    }
    throw err;
  }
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
  const prompt = [
    `Goal: ${req.goal}`,
    `Live World & Infrastructure State (JSON):\n${req.simulationJson}`,
    `Choose your next move. Respond ONLY with a valid JSON object matching the schema: targetCountryId (3-digit ISO numeric string like "528"), actionType (one of: "seize_grid", "secure_euv", "mine_resource", "clone_robots", "cyber_persuasion"), and reasoning (1-2 concise sentences citing live resources or prior blockades).`,
  ].join("\n\n");

  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: `${req.systemInstruction}\nKeep reasoning to 1-2 crisp sentences grounded in the provided JSON state.`,
        thinkingConfig: { thinkingLevel },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            targetCountryId: {
              type: Type.STRING,
              description: "3-digit ISO 3166-1 numeric country ID from the provided state.",
            },
            actionType: {
              type: Type.STRING,
              description: "One of: seize_grid, secure_euv, mine_resource, clone_robots, cyber_persuasion.",
            },
            reasoning: {
              type: Type.STRING,
              description: "1-2 concise sentences explaining the strategic move.",
            },
          },
          required: ["targetCountryId", "actionType", "reasoning"],
        },
      },
    })
  );

  const raw = (response.text ?? "").trim();
  if (!raw) {
    throw new Error("Gemini returned an empty response.");
  }

  const parsed = JSON.parse(raw) as Partial<GeminiAgentTurnResult>;
  return {
    targetCountryId: String(parsed.targetCountryId ?? "528").padStart(3, "0"),
    actionType: (parsed.actionType ?? "seize_grid") as GeminiAgentTurnResult["actionType"],
    reasoning: String(parsed.reasoning ?? "Targeting strategic infrastructure node.").trim(),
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
  const prompt = [
    `Latest AI Agent Move (JSON):\n${req.aiMoveJson}`,
    `Current World & Infrastructure State (JSON):\n${req.simulationJson}`,
    `Respond ONLY with a valid JSON object matching the schema: defenseAction (one of: "cut_euv_exports", "trip_grid_breakers", "revoke_water_permit", "mineral_embargo"), targetCountryId (3-digit ISO numeric string), and reasoning (1-2 concise sentences).`,
  ].join("\n\n");

  const response = await withRetry(() =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: `${req.defenseInstruction}\nRespond concisely in 1-2 sentences citing the AI move and physical chokepoint.`,
        thinkingConfig: { thinkingLevel },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            defenseAction: {
              type: Type.STRING,
              description: "One of: cut_euv_exports, trip_grid_breakers, revoke_water_permit, mineral_embargo.",
            },
            targetCountryId: {
              type: Type.STRING,
              description: "3-digit ISO 3166-1 numeric country ID to defend or quarantine.",
            },
            reasoning: {
              type: Type.STRING,
              description: "1-2 concise sentences explaining the defensive counter-action.",
            },
          },
          required: ["defenseAction", "targetCountryId", "reasoning"],
        },
      },
    })
  );

  const raw = (response.text ?? "").trim();
  if (!raw) {
    throw new Error("Gemini Defense returned an empty response.");
  }

  const parsed = JSON.parse(raw) as Partial<GeminiDefenseTurnResult>;
  return {
    defenseAction: (parsed.defenseAction ?? "mineral_embargo") as GeminiDefenseTurnResult["defenseAction"],
    targetCountryId: String(parsed.targetCountryId ?? "528").padStart(3, "0"),
    reasoning: String(parsed.reasoning ?? "Enforcing critical infrastructure lockdown.").trim(),
  };
}
