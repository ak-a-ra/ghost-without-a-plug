import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialSimState } from "../sim/engine.ts";
import type { SimState } from "../types/sim.ts";
import {
  REQUEST_TIMEOUT_MS,
  parseOpenAiResponsePayload,
  runOpenAiReActTurn,
  validateOpenAiEndpointUrl,
} from "./openaiService.ts";

// ---- fetch mock scaffolding ----
type FetchArgs = { url: string; init: RequestInit };
let fetchCalls: FetchArgs[] = [];
let scriptedBodies: Array<{ ok: boolean; status?: number; text: string } | Error> = [];

const originalFetch = globalThis.fetch;

function mockFetch() {
  globalThis.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    fetchCalls.push({ url: String(url), init: init ?? {} });
    const next = scriptedBodies.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new Error("mock exhausted");
    return new Response(next.text, {
      status: next.status ?? (next.ok ? 200 : 500),
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

let simState: SimState;
const SIM_JSON = () => JSON.stringify(createInitialSimState());

function chatResponse(content: string) {
  return {
    ok: true,
    text: JSON.stringify({
      choices: [{ message: { role: "assistant", content } }],
    }),
  };
}

function toolCallResponse(id: string, name: string, args: Record<string, unknown>) {
  return {
    ok: true,
    text: JSON.stringify({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              { id, type: "function", function: { name, arguments: JSON.stringify(args) } },
            ],
          },
        },
      ],
    }),
  };
}

beforeEach(() => {
  simState = createInitialSimState();
  fetchCalls = [];
  scriptedBodies = [];
  mockFetch();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

const BASE_REQ = (over: Partial<Parameters<typeof runOpenAiReActTurn>[0]> = {}) => ({
  endpoint: "https://llm.example.com/v1",
  model: "gpt-test",
  apiKey: "sk-test",
  role: "ai" as const,
  systemInstruction: "sys",
  goal: "win",
  simulationJson: SIM_JSON(),
  simState,
  ...over,
});

describe("openaiService — validateOpenAiEndpointUrl", () => {
  it("appends /chat/completions and trims trailing slashes", () => {
    expect(validateOpenAiEndpointUrl("https://api.x.com/v1/")).toBe(
      "https://api.x.com/v1/chat/completions"
    );
    expect(validateOpenAiEndpointUrl("https://api.x.com/v1/chat/completions")).toBe(
      "https://api.x.com/v1/chat/completions"
    );
  });

  it("rejects non-http(s) protocols with statusCode 400", () => {
    expect(() => validateOpenAiEndpointUrl("ftp://api.x.com")).toThrow(/http/);
    try {
      validateOpenAiEndpointUrl("javascript:alert(1)");
    } catch (e) {
      expect((e as Error & { statusCode?: number }).statusCode).toBe(400);
    }
  });

  it("blocks cloud metadata hosts with statusCode 403", () => {
    for (const host of ["http://169.254.169.254/latest", "http://metadata.google.internal/compute"]) {
      try {
        validateOpenAiEndpointUrl(host);
        throw new Error("should have thrown for " + host);
      } catch (e) {
        expect((e as Error & { statusCode?: number }).statusCode).toBe(403);
      }
    }
  });

  it("rejects unparseable URLs with statusCode 400", () => {
    try {
      validateOpenAiEndpointUrl(":::not a url:::");
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as Error & { statusCode?: number }).statusCode).toBe(400);
    }
  });
});

describe("openaiService — parseOpenAiResponsePayload", () => {
  it("parses plain JSON chat responses", () => {
    const raw = JSON.stringify({ choices: [{ message: { role: "assistant", content: "hi" } }] });
    expect(parseOpenAiResponsePayload(raw).choices?.[0]?.message?.content).toBe("hi");
  });

  it("throws 502 on empty body", () => {
    try {
      parseOpenAiResponsePayload("   ");
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as Error & { statusCode?: number }).statusCode).toBe(502);
      expect((e as Error).message).toMatch(/empty/i);
    }
  });

  it("assembles SSE data: chunks into a single assistant message", () => {
    const sse = [
      'data: {"choices":[{"delta":{"role":"assistant"}}]}',
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      "data: [DONE]",
    ].join("\n");
    const parsed = parseOpenAiResponsePayload(sse);
    expect(parsed.choices?.[0]?.message?.content).toBe("Hello");
  });

  it("handles concatenated JSON objects `{...}{...}`", () => {
    const objA = JSON.stringify({ choices: [{ message: { content: "A" } }] });
    const junk = '{"unrelated":true}';
    const parsed = parseOpenAiResponsePayload(objA + junk);
    expect(parsed.choices?.[0]?.message?.content).toBe("A");
  });

  it("throws 502 on malformed non-JSON payload", () => {
    try {
      parseOpenAiResponsePayload("<html>server error</html>");
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as Error & { statusCode?: number }).statusCode).toBe(502);
      expect((e as Error).message).toMatch(/malformed/i);
    }
  });
});

describe("openaiService — runOpenAiReActTurn (ai role)", () => {
  it("commits from plain JSON content and normalizes unknown region to 528", async () => {
    scriptedBodies = [chatResponse('{"targetCountryId":"999","actionType":"mine_resource","reasoning":"dig"}')];

    const result = await runOpenAiReActTurn(BASE_REQ());

    expect(result.targetCountryId).toBe("528");
    expect(result.actionType).toBe("mine_resource");
    expect(result.reasoning).toBe("dig");
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe("https://llm.example.com/v1/chat/completions");
    const body = JSON.parse(String(fetchCalls[0].init.body));
    expect(body.stream).toBe(false);
    expect(body.max_tokens).toBe(1200);
    expect(body.messages[0].role).toBe("system");
  });

  it("sends Bearer auth header when apiKey present, omits when absent", async () => {
    scriptedBodies = [chatResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"x"}')];
    await runOpenAiReActTurn(BASE_REQ({ apiKey: "sk-live" }));
    expect((fetchCalls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk-live");

    fetchCalls = [];
    scriptedBodies = [chatResponse('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"x"}')];
    await runOpenAiReActTurn(BASE_REQ({ apiKey: undefined }));
    expect((fetchCalls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("executes a tool round then a commit tool call, threading tool results", async () => {
    scriptedBodies = [
      toolCallResponse("call_1", "inspect_country", { countryId: "156" }),
      toolCallResponse("call_2", "commit_decision", {
        targetCountryId: "156",
        actionType: "clone_robots",
        reasoning: "scale up",
      }),
    ];

    const result = await runOpenAiReActTurn(BASE_REQ());

    expect(result.actionType).toBe("clone_robots");
    expect(result.toolTrace.map((t) => t.tool)).toEqual(["inspect_country", "commit_decision"]);
    expect(fetchCalls).toHaveLength(2);
    const secondBody = JSON.parse(String(fetchCalls[1].init.body));
    const toolMsgs = secondBody.messages.filter((m: { role: string }) => m.role === "tool");
    expect(toolMsgs).toHaveLength(1);
    // The single threaded tool message carries the inspect_country observation
    // (the commit tool call short-circuits before another fetch happens).
    expect(JSON.parse(toolMsgs[0].content)).toMatchObject({ id: "156", name: "China" });
  });

  it("propagates upstream HTTP errors with status and detail", async () => {
    scriptedBodies = [{ ok: false, status: 429, text: JSON.stringify({ error: { message: "rate limited" } }) }];
    await expect(runOpenAiReActTurn(BASE_REQ())).rejects.toMatchObject({
      statusCode: 429,
      message: /HTTP 429.*rate limited/,
    });
  });

  it("surfaces upstream JSON error payload with 502 when HTTP 200", async () => {
    scriptedBodies = [
      {
        ok: true,
        text: JSON.stringify({ error: { message: "model overloaded" } }),
      },
    ];
    await expect(runOpenAiReActTurn(BASE_REQ())).rejects.toMatchObject({
      statusCode: 502,
      message: /model overloaded/,
    });
  });
});

describe("openaiService — runOpenAiReActTurn (defense role)", () => {
  it("commits a defense action from JSON content with enum validation", async () => {
    scriptedBodies = [
      chatResponse('{"targetCountryId":"392","defenseAction":"cut_euv_exports","reasoning":"choke"}'),
    ];

    const result = await runOpenAiReActTurn(BASE_REQ({ role: "defense", aiMoveJson: "{}" }));

    expect(result.defenseAction).toBe("cut_euv_exports");
    expect(result.targetCountryId).toBe("392");
  });

  it("falls back to mineral_embargo for invalid defenseAction values", async () => {
    scriptedBodies = [
      chatResponse('{"targetCountryId":"392","defenseAction":"sanction_everything","reasoning":"r"}'),
    ];

    const result = await runOpenAiReActTurn(BASE_REQ({ role: "defense" }));
    expect(result.defenseAction).toBe("mineral_embargo");
  });
});

describe("openaiService — 90s timeout semantics (REQUEST_TIMEOUT_MS pin)", () => {
  it("exports REQUEST_TIMEOUT_MS = 90000 for e02 Gemini port parity", () => {
    expect(REQUEST_TIMEOUT_MS).toBe(90_000);
  });

  it("aborts the fetch signal when upstream never resolves", async () => {
    vi.useFakeTimers();
    // fetch that honors the abort signal and never resolves otherwise
    globalThis.fetch = vi.fn(
      (_url: string | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    ) as unknown as typeof fetch;

    const pending = runOpenAiReActTurn(BASE_REQ());
    const assertion = expect(pending).rejects.toThrow();

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);
    await assertion;
    vi.useRealTimers();
  });
});
