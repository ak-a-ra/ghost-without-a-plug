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
  __hang?: boolean;
  __error?: Error & { statusCode?: number };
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
        if (next.__hang) {
          return await new Promise<MockResponse>(() => {
            // intentionally never resolves to exercise timeout
          });
        }
        if (next.__error) {
          throw next.__error;
        }
        return next;
      }),
    };
  }

  return { GoogleGenAI, ThinkingLevel, Type };
});

import {
  GEMINI_REQUEST_TIMEOUT_MS,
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
  vi.useRealTimers();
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
    vi.useFakeTimers();
    // First shift returns null → mock throws → withRetry sleeps and retries.
    scriptedResponses = [null, jsonCommitResponse('{"targetCountryId":"840","reasoning":"retry ok"}')] as unknown as MockResponse[];

    const promise = runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    const result = await promise;

    expect(result.targetCountryId).toBe("840");
    expect(generateContentCalls).toHaveLength(2);
  });

  it("rethrows after the retry budget is exhausted", async () => {
    vi.useFakeTimers();
    scriptedResponses = [null] as unknown as MockResponse[];

    const outcome = runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    }).then(
      () => {
        throw new Error("Expected rejection");
      },
      (err) => err as Error
    );
    await vi.advanceTimersByTimeAsync(10_000);
    const err = await outcome;
    expect(err.message).toMatch(/mock exhausted/i);
    // initial + 3 retries (GEMINI_MAX_RETRIES = 3)
    expect(generateContentCalls).toHaveLength(4);
  });
});

describe("geminiService — e02s01 timeout, backoff, and circuit breaker", () => {
  it("aborts a hung Gemini call at 90s timeout and passes an AbortSignal", async () => {
    vi.useFakeTimers();
    expect(GEMINI_REQUEST_TIMEOUT_MS).toBe(90_000);
    // First call hangs 90s and times out; second succeeds immediately on retry
    scriptedResponses = [
      { __hang: true },
      jsonCommitResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"recovered after timeout"}'),
    ];

    const promise = runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    await vi.advanceTimersByTimeAsync(89_999);
    expect(generateContentCalls).toHaveLength(1);
    const signal = generateContentCalls[0].config.abortSignal as AbortSignal | undefined;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    // At 90_000ms first call aborts; +600ms backoff triggers retry which succeeds
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(600);

    const result = await promise;
    expect(result.targetCountryId).toBe("840");
    expect(generateContentCalls).toHaveLength(2);
  });

  it("fails with statusCode 504 when all attempts time out at 90s", async () => {
    vi.useFakeTimers();
    scriptedResponses = [{ __hang: true }, { __hang: true }, { __hang: true }, { __hang: true }];

    const outcome = runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    }).then(
      () => {
        throw new Error("Expected timeout rejection");
      },
      (err) => err as Error & { statusCode?: number }
    );

    await vi.advanceTimersByTimeAsync(370_000);
    const err = await outcome;
    expect(err.statusCode).toBe(504);
    expect(err.message).toMatch(/timed out/i);
    expect(generateContentCalls).toHaveLength(4);
  });

  it("retries transient failures with exponential backoff (600ms -> 1200ms -> 2400ms)", async () => {
    vi.useFakeTimers();
    const transient = Object.assign(new Error("429 rate limited"), { statusCode: 429 });
    scriptedResponses = [
      { __error: transient },
      { __error: transient },
      { __error: transient },
      jsonCommitResponse('{"targetCountryId":"528","actionType":"secure_euv","reasoning":"ok on 4th"}'),
    ];

    const promise = runGeminiAgentTurn({
      systemInstruction: "sys",
      goal: "g",
      simulationJson: SIM_JSON,
      simState,
    });

    // Initial call happens immediately
    await Promise.resolve();
    expect(generateContentCalls).toHaveLength(1);

    // Retry 1 after 600ms
    await vi.advanceTimersByTimeAsync(599);
    expect(generateContentCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(generateContentCalls).toHaveLength(2);

    // Retry 2 after 1200ms
    await vi.advanceTimersByTimeAsync(1199);
    expect(generateContentCalls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(generateContentCalls).toHaveLength(3);

    // Retry 3 after 2400ms
    await vi.advanceTimersByTimeAsync(2399);
    expect(generateContentCalls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(generateContentCalls).toHaveLength(4);

    const result = await promise;
    expect(result.targetCountryId).toBe("528");
  });

  it("does not open the circuit breaker on a single failed turn, opens after 3 consecutive failed turns with 503 ProblemDetails, and half-opens after 30s cooldown", async () => {
    vi.useFakeTimers();
    const outageErr = Object.assign(new Error("503 upstream down"), { statusCode: 503 });

    // Turn 1 fails (exhausts 4 attempts) — must NOT trip breaker (threshold is 3 turns)
    scriptedResponses = [{ __error: outageErr }, { __error: outageErr }, { __error: outageErr }, { __error: outageErr }];
    const t1 = runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState }).then(
      () => null,
      (e) => e as Error
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await t1)?.message).toMatch(/503 upstream down/);

    // A succeeding turn immediately after 1 failure must NOT be blocked and resets failure count
    scriptedResponses = [jsonCommitResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"still closed"}')];
    const recoveredEarly = await runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState });
    expect(recoveredEarly.targetCountryId).toBe("840");

    // Now fail 3 consecutive turns
    for (let i = 0; i < 3; i += 1) {
      scriptedResponses = [{ __error: outageErr }, { __error: outageErr }, { __error: outageErr }, { __error: outageErr }];
      const outcome = runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState }).then(
        () => null,
        (e) => e as Error
      );
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await outcome)?.message).toMatch(/503 upstream down/);
    }

    // 4th turn while breaker is OPEN short-circuits with 0 SDK calls and 503 ProblemDetails
    const callsBeforeOpen = generateContentCalls.length;
    scriptedResponses = [jsonCommitResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"should not run"}')];
    await expect(
      runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState })
    ).rejects.toMatchObject({
      statusCode: 503,
      breakerState: "open",
      problemDetails: {
        status: 503,
        title: expect.stringMatching(/unavailable/i),
        code: expect.any(String),
        detail: expect.stringMatching(/circuit breaker/i),
        type: expect.stringMatching(/^https:\/\/logic-breach\.dev\/errors\//),
      },
    });
    expect(generateContentCalls).toHaveLength(callsBeforeOpen);

    // Advance 30s cooldown -> half-open probe is allowed and closes breaker on success
    await vi.advanceTimersByTimeAsync(30_000);
    const probeResult = await runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState });
    expect(probeResult.targetCountryId).toBe("840");
    expect(generateContentCalls).toHaveLength(callsBeforeOpen + 1);
  });

  it("re-opens the circuit breaker if a half-open probe fails", async () => {
    vi.useFakeTimers();
    const outageErr = Object.assign(new Error("503 still down"), { statusCode: 503 });

    // Trip breaker with 3 consecutive failures
    for (let i = 0; i < 3; i += 1) {
      scriptedResponses = [{ __error: outageErr }, { __error: outageErr }, { __error: outageErr }, { __error: outageErr }];
      const outcome = runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState }).then(
        () => null,
        (e) => e as Error
      );
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await outcome)?.message).toMatch(/503 still down/);
    }

    // Wait 30s cooldown -> half-open probe runs and fails
    await vi.advanceTimersByTimeAsync(30_000);
    scriptedResponses = [{ __error: outageErr }, { __error: outageErr }, { __error: outageErr }, { __error: outageErr }];
    const probe = runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState }).then(
      () => null,
      (e) => e as Error
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await probe)?.message).toMatch(/503 still down/);

    // Immediately re-opened: next call short-circuits with 503
    const callsAfterFailedProbe = generateContentCalls.length;
    await expect(
      runGeminiAgentTurn({ systemInstruction: "sys", goal: "g", simulationJson: SIM_JSON, simState })
    ).rejects.toMatchObject({ statusCode: 503, breakerState: "open" });
    expect(generateContentCalls).toHaveLength(callsAfterFailedProbe);
  });
});
