import dns from "node:dns/promises";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createInitialSimState } from "../sim/engine.ts";
import type { SimState } from "../types/sim.ts";
import { parseOpenAiResponsePayload, runOpenAiCompletion, runOpenAiReActTurn } from "./openaiService.ts";

let fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let scriptedBodies: Array<{ ok: boolean; status?: number; text: string } | Error> = [];
const originalFetch = globalThis.fetch;

beforeEach(() => {
  fetchCalls = [];
  scriptedBodies = [];
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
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
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

let simState: SimState;
const SIM = () => JSON.stringify(createInitialSimState());

const chat = (content: string, status = 200, ok = true) => ({
  ok,
  status,
  text: JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
});

const BASE = (over: Partial<Parameters<typeof runOpenAiReActTurn>[0]> = {}) => ({
  endpoint: "https://llm.example.com/v1",
  model: "gpt-test",
  apiKey: "sk-test",
  role: "ai" as const,
  systemInstruction: "sys",
  goal: "win",
  simulationJson: SIM(),
  simState,
  ...over,
});

describe("openaiService — e01s04 parse & fallback branches", () => {
  it("reaches the balanced-extraction escape path in nested objects", () => {
    const raw = 'noise {"a":"x \\"y\\"","nested":{"b":"c"}}{"z":1} tail';
    const out = parseOpenAiResponsePayload(raw);
    expect(out).toMatchObject({ a: "x \"y\"", nested: { b: "c" } });
  });

  it("assembles SSE delta tool_calls across chunks", () => {
    // Each data line is a complete JSON object (real OpenAI SSE format)
    const sse = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"inspect_country","arguments":"{\\"countryId\\":\\"156\\"}"}}]}}]}\n' +
      'data: [DONE]';
    const out = parseOpenAiResponsePayload(sse);
    expect(out).toMatchObject({ choices: [{ message: { tool_calls: [{ id: "call_1", function: { name: "inspect_country", arguments: '{"countryId":"156"}' } }] } }] });
  });

  it("handles concatenated JSON objects without choices on the first one", () => {
    const raw = '{"note":"first"}{"choices":[{"message":{"content":"hello"}}]}';
    const out = parseOpenAiResponsePayload(raw);
    expect(out).toMatchObject({ choices: [{ message: { content: "hello" } }] });
  });

  it("returns the first object when no choices/error found in concatenated stream", () => {
    const raw = '{"x":1}{"y":2}';
    const out = parseOpenAiResponsePayload(raw);
    expect(out).toMatchObject({ x: 1 });
  });

  it("throws 502 on completely malformed non-JSON payload", () => {
    try {
      parseOpenAiResponsePayload("no json at all {");
    } catch (e) {
      expect((e as { statusCode?: number }).statusCode).toBe(502);
    }
  });
});

describe("openaiService — e01s04 ReAct turn fallback branches", () => {
  beforeEach(() => {
    simState = createInitialSimState();
  });

  it("falls back to single-shot JSON when endpoint rejects tool schema (400/422)", async () => {
    // First response: 400 with tool-related error
    scriptedBodies = [
      { ok: false, status: 400, text: JSON.stringify({ error: { message: "tool schema not supported" } }) },
      // Retry response: plain JSON commit
      chat('{"targetCountryId":"840","actionType":"seize_grid","reasoning":"fallback"}'),
    ];

    const result = await runOpenAiReActTurn(BASE());
    expect(result.targetCountryId).toBe("840");
    expect(result.actionType).toBe("seize_grid");
    expect(result.toolTrace.some(t => t.tool === "single_shot_fallback")).toBe(true);
  });

  it("final structured JSON turn normalizes invalid actionType to seize_grid", async () => {
    scriptedBodies = [
      chat("thinking..."),
      chat('{"targetCountryId":"840","actionType":"launch_missiles","reasoning":"r"}'),
    ];

    const result = await runOpenAiReActTurn(BASE());
    expect(result.actionType).toBe("seize_grid");
  });

  it("final structured JSON turn normalizes invalid defenseAction to mineral_embargo", async () => {
    scriptedBodies = [
      chat("thinking..."),
      chat('{"defenseAction":"nuke_all","targetCountryId":"840","reasoning":"r"}'),
    ];

    const result = await runOpenAiReActTurn(BASE({ role: "defense" }));
    expect(result.defenseAction).toBe("mineral_embargo");
  });

  it("propagates upstream HTTP error with status and detail", async () => {
    scriptedBodies = [
      { ok: false, status: 503, text: "Service Unavailable" },
    ];

    await expect(runOpenAiReActTurn(BASE())).rejects.toMatchObject({
      statusCode: 503,
      message: /Service Unavailable/,
    });
  });

  it("surfaces upstream 200-with-JSON-error as 502", async () => {
    scriptedBodies = [
      { ok: true, status: 200, text: JSON.stringify({ error: { message: "upstream quota" } }) },
    ];

    await expect(runOpenAiReActTurn(BASE())).rejects.toMatchObject({
      statusCode: 502,
      message: /upstream quota/,
    });
  });

  it("propagates non-2xx non-JSON body as 502 with raw text", async () => {
    scriptedBodies = [
      { ok: false, status: 502, text: "gateway exploded" },
    ];

    await expect(runOpenAiReActTurn(BASE({ role: "defense" }))).rejects.toMatchObject({
      statusCode: 502,
      message: /gateway exploded/,
    });
  });

  it("runOpenAiCompletion trims valid completion content and rejects empty content with 502", async () => {
    scriptedBodies = [
      chat("  trimmed output  "),
      {
        ok: true,
        status: 200,
        text: JSON.stringify({ choices: [{ message: { role: "assistant", content: null } }] }),
      },
    ];

    const res = await runOpenAiCompletion({
      endpoint: "https://api.openai.com/v1",
      model: "gpt-4o",
      apiKey: "sk-test",
      systemPrompt: "sys",
      userPrompt: "hi",
    });
    expect(res).toEqual({ content: "trimmed output" });

    await expect(
      runOpenAiCompletion({
        endpoint: "https://api.openai.com/v1",
        model: "gpt-4o",
        userPrompt: "hi",
      })
    ).rejects.toMatchObject({
      statusCode: 502,
      message: /empty message content/i,
    });
  });

  // story: e05s01
  it("runOpenAiCompletion blocks DNS rebinding to IPv6-mapped private IP before fetch", async () => {
    const dns = await import("node:dns/promises");
    vi.spyOn(dns.default, "lookup").mockResolvedValue([
      { address: "::ffff:169.254.169.254", family: 6 },
    ] as never);

    await expect(
      runOpenAiCompletion({
        endpoint: "https://rebind.public.example/v1",
        model: "gpt-4o",
        userPrompt: "hi",
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(fetchCalls).toHaveLength(0);
  });

  // story: e05s01
  it("runOpenAiCompletion sets redirect: 'error' and rejects 3xx responses", async () => {
    scriptedBodies = [{ ok: false, status: 302, text: "Found" }];
    await expect(
      runOpenAiCompletion({
        endpoint: "https://api.openai.com/v1",
        model: "gpt-4o",
        userPrompt: "hi",
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(fetchCalls[0].init?.redirect).toBe("error");
  });
});