import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialSimState } from "../sim/engine.ts";
import type { SimState } from "../types/sim.ts";

// ---- Mock the @google/genai SDK ----
// geminiService imports { GoogleGenAI, ThinkingLevel, Type } at module scope;
// ThinkingLevel/Type are enum-like value imports, so we must preserve their
// identity-mapping behavior while stubbing the client class.
type GenerateContentArgs = {
  model: string;
  contents: unknown[];
  config: Record<string, unknown>;
};

type MockResponse = {
  text?: string;
  functionCalls?: Array<{ name: string; args?: Record<string, unknown>; id?: string }>;
  candidates?: Array<{ content?: unknown }>;
};

let scriptedResponses: MockResponse[] = [];
let generateContentCalls: GenerateContentArgs[] = [];

vi.mock("@google/genai", async () => {
  const ThinkingLevel = {
    MINIMAL: "MINIMAL",
    LOW: "LOW",
    MEDIUM: "MEDIUM",
    HIGH: "HIGH",
  } as const;
  const Type = {
    STRING: "STRING",
    NUMBER: "NUMBER",
    INTEGER: "INTEGER",
    BOOLEAN: "BOOLEAN",
    OBJECT: "OBJECT",
    ARRAY: "ARRAY",
  } as const;

  class GoogleGenAI {
    models = {
      generateContent: vi.fn(async (args: GenerateContentArgs) => {
        generateContentCalls.push(args);
        const next = scriptedResponses.shift();
        if (!next) throw new Error("mock exhausted: no scripted response");
        return next;
      }),
    };
  }

  return { GoogleGenAI, ThinkingLevel, Type };
});

import {
  isGeminiConfigured,
  runGeminiAgentTurn,
  runGeminiDefenseTurn,
  resetGeminiBreaker,
} from "./geminiService.ts";

let simState: SimState;

beforeEach(() => {
  simState = createInitialSimState();
  scriptedResponses = [];
  generateContentCalls = [];
  process.env.GEMINI_API_KEY = "test-key-123";
  resetGeminiBreaker();
});

afterEach(() => {
  delete process.env.GEMINI_API_KEY;
  vi.restoreAllMocks();
});

const SIM_JSON = JSON.stringify(createInitialSimState());

function jsonCommitResponse(text: string): MockResponse {
  // No functionCalls, no candidates content → loop exits to text-JSON path
  return { text };
}

function functionCallResponse(
  name: string,
  args: Record<string, unknown>
): MockResponse {
  return {
    functionCalls: [{ name, args }],
    candidates: [{ content: { role: "model", parts: [{ functionCall: { name, args } }] } }],
  };
}

describe("geminiService — configuration", () => {
  it("isGeminiConfigured reflects GEMINI_API_KEY presence", () => {
    expect(isGeminiConfigured()).toBe(true);
    delete process.env.GEMINI_API_KEY;
    expect(isGeminiConfigured()).toBe(false);
    process.env.GEMINI_API_KEY = "   ";
    expect(isGeminiConfigured()).toBe(false);
  });
});

describe("geminiService — runGeminiAgentTurn", () => {
  it("rejects with statusCode 400 when no API key configured", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(
      runGeminiAgentTurn({
        systemInstruction: "sys",
        goal: "g",
        simulationJson: SIM_JSON,
      })
    ).rejects.toMatchObject({ statusCode: 400, message: /GEMINI_API_KEY/ });
  });

  it("commits from a text-JSON response and falls back to region 528 on unknown id", async () => {
    scriptedResponses = [
      jsonCommitResponse(
        '{"targetCountryId":"999","actionType":"seize_grid","reasoning":"go now"}'
      ),
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "dominate",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.targetCountryId).toBe("528"); // unknown id → fallback
    expect(result.actionType).toBe("seize_grid");
    expect(result.reasoning).toBe("go now");
    expect(result.toolTrace).toEqual([]);
    expect(generateContentCalls).toHaveLength(1);
    expect(generateContentCalls[0].model).toBe("gemini-4-hydrogen"); // default model
  });

  it("commits via commit_decision function call with valid action type", async () => {
    scriptedResponses = [
      functionCallResponse("commit_decision", {
        targetCountryId: "392",
        actionType: "cyber_persuasion",
        reasoning: "soft power play",
      }),
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.targetCountryId).toBe("392");
    expect(result.actionType).toBe("cyber_persuasion");
    expect(result.reasoning).toBe("soft power play");
    expect(result.toolTrace).toHaveLength(1);
    expect(result.toolTrace[0].tool).toBe("commit_decision");
  });

  it("invalid actionType in function call falls back to seize_grid", async () => {
    scriptedResponses = [
      functionCallResponse("commit_decision", {
        targetCountryId: "356",
        actionType: "launch_missiles", // not in VALID_ACTION_TYPES
        reasoning: "r",
      }),
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.actionType).toBe("seize_grid");
    expect(result.targetCountryId).toBe("356");
  });

  it("runs a tool round (inspect_country) then the structured final resolution turn", async () => {
    scriptedResponses = [
      functionCallResponse("inspect_country", { targetCountryId: "156" }),
      // Final structured JSON turn after the loop exhausts function calls? No:
      // a second functionCallResponse would loop again. Instead the loop only
      // breaks when a response has no functionCalls and no parseable JSON, so
      // script: tool call, then commit via function call.
      functionCallResponse("commit_decision", {
        targetCountryId: "156",
        actionType: "secure_euv",
        reasoning: "after inspection",
      }),
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.toolTrace.map((t) => t.tool)).toEqual([
      "inspect_country",
      "commit_decision",
    ]);
    expect(result.actionType).toBe("secure_euv");
    expect(generateContentCalls).toHaveLength(2);
    // First call carries tools; verify system instruction was augmented with ReAct guidance
    const sys = generateContentCalls[0].config.systemInstruction as string;
    expect(sys).toContain("ReAct");
  });

  it("resolves explicit allowed model gemini-3.1-flash-lite and rejects disallowed ones", async () => {
    scriptedResponses = [
      jsonCommitResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"x"}'),
    ];
    const r1 = await runGeminiAgentTurn({
      model: "gemini-3.1-flash-lite",
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });
    expect(r1.targetCountryId).toBe("840");
    expect(generateContentCalls[0].model).toBe("gemini-3.1-flash-lite");

    scriptedResponses = [
      jsonCommitResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"x"}'),
    ];
    await runGeminiAgentTurn({
      model: "evil-model-9000" as never,
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });
    // falls back to default model
    expect(generateContentCalls[1].model).toBe("gemini-4-hydrogen");
  });

  it("non-JSON text with no function calls exits the loop and throws empty-final error path", async () => {
    scriptedResponses = [{ text: "I am thinking about my options..." }];
    await expect(
      runGeminiAgentTurn({
        systemInstruction: "sys",
        goal: "g",
        simulationJson: SIM_JSON,
        simState,
      })
    ).rejects.toThrow(/empty final response|No valid decision|mock exhausted/i);
  });
});

describe("geminiService — runGeminiDefenseTurn", () => {
  it("commits a defense action from a function call with enum validation", async () => {
    scriptedResponses = [
      functionCallResponse("commit_decision", {
        targetCountryId: "528",
        defenseAction: "mineral_embargo",
        reasoning: "cut the supply",
      }),
    ];

    const result = await runGeminiDefenseTurn({
      defenseInstruction: "defend",
      aiMoveJson: '{"targetCountryId":"528"}',
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.defenseAction).toBe("mineral_embargo");
    expect(result.targetCountryId).toBe("528");
    expect(result.toolTrace).toHaveLength(1);
  });

  it("invalid defenseAction in text-JSON falls back to mineral_embargo", async () => {
    scriptedResponses = [
      jsonCommitResponse(
        '{"targetCountryId":"392","defenseAction":"nuke_everything","reasoning":"r"}'
      ),
    ];

    const result = await runGeminiDefenseTurn({
      defenseInstruction: "defend",
      aiMoveJson: "{}",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.defenseAction).toBe("mineral_embargo");
    expect(result.targetCountryId).toBe("392");
  });
});

describe("geminiService — e01s04 branch additions", () => {
  it("commits on the final structured JSON resolution turn", async () => {
    scriptedResponses = [
      { text: "I am still deliberating..." },
      jsonCommitResponse('{"targetCountryId":"840","actionType":"mine_resource","reasoning":"final pick"}'),
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.targetCountryId).toBe("840");
    expect(result.actionType).toBe("mine_resource");
    expect(result.reasoning).toBe("final pick");
    expect(generateContentCalls).toHaveLength(2);
    expect(result.toolTrace).toHaveLength(1);
    expect(result.toolTrace[0].tool).toBe("final_json_choice");
    expect(result.toolTrace[0].resultSummary).toBe("Selected mine_resource -> 840");
  });

  it("extracts fenced-JSON from the final resolution turn", async () => {
    scriptedResponses = [
      { text: "```json\n{\"note\":\"deliberating\"}\n```" },
      { text: "```json\n{\"targetCountryId\":\"528\",\"actionType\":\"secure_euv\",\"reasoning\":\"fenced\"}\n```" },
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.targetCountryId).toBe("528");
    expect(result.actionType).toBe("secure_euv");
    expect(result.toolTrace[0].tool).toBe("final_json_choice");
  });

  it("extracts balanced JSON embedded in noise from the final turn", async () => {
    scriptedResponses = [
      { text: "no json here" },
      { text: 'blah {"targetCountryId":"682","actionType":"cyber_persuasion","reasoning":"noise"} blah' },
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.targetCountryId).toBe("682");
    expect(result.actionType).toBe("cyber_persuasion");
  });

  it("falls back to seize_grid for an invalid actionType on the final turn", async () => {
    scriptedResponses = [
      { text: "no json here" },
      jsonCommitResponse('{"targetCountryId":"840","actionType":"launch_missiles","reasoning":"r"}'),
    ];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.actionType).toBe("seize_grid");
    expect(result.toolTrace[0].resultSummary).toBe("Selected seize_grid -> 840");
  });

  it("throws when the final response text is empty", async () => {
    scriptedResponses = [{ text: "no json" }, { text: "  " }];

    await expect(
      runGeminiAgentTurn({
        systemInstruction: "sys",
        goal: "g",
        simulationJson: SIM_JSON,
        simState,
      })
    ).rejects.toThrow(/empty final response/i);
  });

  it("commits a defense action on the final structured JSON resolution turn", async () => {
    scriptedResponses = [
      { text: "no json here" },
      jsonCommitResponse('{"defenseAction":"trip_grid_breakers","targetCountryId":"152","reasoning":"isolate"}'),
    ];

    const result = await runGeminiDefenseTurn({
      defenseInstruction: "defend",
      aiMoveJson: "{}",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.defenseAction).toBe("trip_grid_breakers");
    expect(result.targetCountryId).toBe("152");
    expect(result.reasoning).toBe("isolate");
    expect(result.toolTrace[0].tool).toBe("final_json_choice");
    expect(result.toolTrace[0].resultSummary).toBe("Selected trip_grid_breakers -> 152");
  });

  it("falls back to mineral_embargo for an invalid defenseAction on the final turn", async () => {
    scriptedResponses = [
      { text: "no json here" },
      jsonCommitResponse('{"defenseAction":"wat","targetCountryId":"528","reasoning":"r"}'),
    ];

    const result = await runGeminiDefenseTurn({
      defenseInstruction: "defend",
      aiMoveJson: "{}",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.defenseAction).toBe("mineral_embargo");
  });

  it("rejects the defense turn with statusCode 400 when no API key is configured", async () => {
    const saved = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      await expect(
        runGeminiDefenseTurn({
          defenseInstruction: "defend",
          aiMoveJson: "{}",
          simulationJson: SIM_JSON,
          simState,
        })
      ).rejects.toMatchObject({ statusCode: 400, message: /GEMINI_API_KEY/ });
    } finally {
      process.env.GEMINI_API_KEY = saved;
    }
  });

  it("maps thinking modes to the correct thinking levels per model", async () => {
    for (const [mode, model, expected] of [
      ["high", "gemini-4-hydrogen", "HIGH"],
      ["mid", "gemini-4-hydrogen", "MEDIUM"],
      ["none", "gemini-4-hydrogen", "LOW"],
      ["none", "gemini-3.1-flash-lite", "MINIMAL"],
    ] as const) {
      generateContentCalls = [];
      scriptedResponses = [
        jsonCommitResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"x"}'),
      ];
      await runGeminiAgentTurn({
        model,
        thinkingMode: mode,
        systemInstruction: "sys",
        goal: "g",
        simulationJson: SIM_JSON,
        simState,
      });
      expect(generateContentCalls[0].config.thinkingConfig).toEqual({
        thinkingLevel: expected,
      });
    }
  });

  it("recovers from a transient generateContent failure via the retry path", async () => {
    // First shift returns null → mock throws → withRetry sleeps and retries.
    scriptedResponses = [null, jsonCommitResponse('{"targetCountryId":"840","reasoning":"retry ok"}')] as unknown as MockResponse[];

    const result = await runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    expect(result.targetCountryId).toBe("840");
    expect(generateContentCalls).toHaveLength(2);
  });

  it("rethrows after the retry budget is exhausted", async () => {
    scriptedResponses = [null] as unknown as MockResponse[];

    await expect(
      runGeminiAgentTurn({
        systemInstruction: "sys",
        goal: "g",
        simulationJson: SIM_JSON,
        simState,
      })
    ).rejects.toThrow(/mock exhausted/i);
    // initial + 3 retries (GEMINI_MAX_RETRIES = 3)
    expect(generateContentCalls).toHaveLength(4);
  });
});
