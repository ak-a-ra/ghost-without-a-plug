// @vitest-environment node
//
// e01s04 — Integration tests:
//   1. Supertest full-cycle: create session -> AI action -> tick -> reset
//      through the real v1Router + sessionStore + engine stack, asserting
//      that simulation state actually advances (month 0 -> 3 -> 0).
//   2. Mocked-Gemini end-to-end: client request -> geminiService (mocked
//      @google/genai) -> engine ReAct loop -> response reflects the live
//      sim state the client passed in.
//
// NOTE on mocking: @google/genai is mocked for the WHOLE module, so block
// 1 (the pure HTTP full-cycle) must be written without any dependency on
// real or mocked genai behavior — it only exercises the session routes.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";

import { v1Router } from "./v1Router.ts";
import { keyManager } from "./authMiddleware.ts";
import {
  advanceMonthAndApplyPhysics,
  createInitialSimState,
} from "../sim/engine.ts";
import type { SimState } from "../types/sim.ts";

type GenaiCall = {
  model: string;
  contents: unknown[];
  config: Record<string, unknown>;
};
type MockResponse = {
  text?: string;
  functionCalls?: Array<{ name: string; args?: Record<string, unknown>; id?: string }>;
  candidates?: Array<{ content?: unknown }>;
};

const genaiCalls: GenaiCall[] = [];
const scripted: MockResponse[] = [];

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
      generateContent: vi.fn(async (args: GenaiCall) => {
        genaiCalls.push(args);
        const next = scripted.shift();
        if (!next) throw new Error("mock genai exhausted: no scripted response");
        return next;
      }),
    };
  }

  return { GoogleGenAI, ThinkingLevel, Type };
});

// Hoisted import after vi.mock registration.
import { runGeminiAgentTurn } from "./geminiService.ts";

function buildApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/v1", v1Router);
  return app;
}

const app = buildApp();
const bearer = keyManager.DEFAULT_DEV_KEY;

function auth(r: request.Test): request.Test {
  return r.set("Authorization", `Bearer ${bearer}`);
}

describe("integration — supertest full cycle (v1Router + sessionStore + engine)", () => {
  it("create -> AI action -> tick x3 -> reset: simulation month advances 0 -> 3 -> 0", async () => {
    // 1. Create a session from a live initial state (month 0, seeded logs).
    const createRes = await auth(request(app).post("/api/v1/sim/sessions"))
      .send({ name: "Integration Campaign", base: "both" })
      .expect(201);
    const session = createRes.body;
    expect(typeof session.sessionId).toBe("string");
    expect(session.state.month).toBe(0);
    expect(Array.isArray(session.state.logs)).toBe(true);
    const id = session.sessionId as string;

    // 2. Execute an AI action through the router + sessionStore + engine.
    const actionRes = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "seize_grid",
      targetRegion: "528",
      idempotencyKey: "int-ic-1",
    });
    // The action is applied and audited (whether succeeded or blocked); an action does not advance time.
    expect(actionRes.status).toBe(200);
    expect(actionRes.body.actionTaken).toMatchObject({
      role: "ai",
      action: "seize_grid",
      targetRegion: "528",
    });
    expect(actionRes.body.month).toBe(0);
    expect(typeof actionRes.body.auditEntry.msg).toBe("string");
    expect(actionRes.body.state).toBeDefined();

    // story: e05s02 — Physics-blocked move returns 200 with outcome 'blocked' and matches /logs.
    const blockedRes = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "secure_euv",
      targetRegion: "528",
    });
    expect(blockedRes.status).toBe(200);
    expect(blockedRes.body.success).toBe(false);
    expect(blockedRes.body.outcome).toBe("blocked");
    expect(blockedRes.body.state).toBeDefined();
    expect(blockedRes.body.auditEntry.msg).toContain("AGENT BLOCKED");

    // Idempotent replay of the same key returns without double-applying.
    const replay = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "seize_grid",
      targetRegion: "528",
      idempotencyKey: "int-ic-1",
    });
    expect(replay.status).toBe(200);
    expect(replay.body.message).toMatch(/Idempotent replay/i);

    // 3. Tick three months — the engine's physics advance the state.
    const tickRes = await auth(request(app).post(`/api/v1/sim/sessions/${id}/tick`))
      .send({ months: 3 })
      .expect(200);
    expect(tickRes.body.month).toBe(3);
    expect(tickRes.body.advancedMonths).toBe(3);
    expect(tickRes.body.summary).toContain("3 month");
    expect(tickRes.body.state.month).toBe(3);

    // 4. Read the session back through the router: state is shared & live.
    const getRes = await auth(request(app).get(`/api/v1/sim/sessions/${id}`)).expect(200);
    expect(getRes.body.state.month).toBe(3);

    // 5. Reset back to month 0 with a fresh initial state.
    const resetRes = await auth(request(app).post(`/api/v1/sim/sessions/${id}/reset`))
      .send({})
      .expect(200);
    expect(resetRes.body.state.month).toBe(0);
    expect(resetRes.body.message).toContain("Month 0");

    // 6. The audit log accumulated entries through the cycle.
    const logsRes = await auth(request(app).get(`/api/v1/sim/sessions/${id}/logs`)).expect(200);
    expect(logsRes.body.totalLogs).toBeGreaterThan(0);
    expect(Array.isArray(logsRes.body.logs)).toBe(true);
  });
});

describe("integration — mocked-Gemini end-to-end (service -> engine)", () => {
  beforeEach(() => {
    genaiCalls.length = 0;
    scripted.length = 0;
    process.env.GEMINI_API_KEY = "test-key-123";
  });
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
  });

  it("client request -> geminiService (mock) -> ReAct loop -> decision reflects live sim state", async () => {
    // A live state advanced three months, the way a real client session would hold.
    let sim: SimState = createInitialSimState("both", {
      grid: true,
      water: true,
      euv: true,
      materials: true,
    });
    sim = advanceMonthAndApplyPhysics(sim);
    sim = advanceMonthAndApplyPhysics(sim);
    sim = advanceMonthAndApplyPhysics(sim);
    expect(sim.month).toBe(3);

    // The model commits a single decision in one ReAct round.
    scripted.push({
      functionCalls: [
        {
          id: "fc_1",
          name: "commit_decision",
          args: {
            targetCountryId: "528",
            actionType: "seize_grid",
            reasoning: "Seize the CN base grid to unlock the compute core.",
          },
        },
      ],
    });

    const result = await runGeminiAgentTurn({
      systemInstruction: "You are the AI takeover agent. Use tools, then call commit_decision.",
      goal: "Achieve global compute control.",
      simulationJson: JSON.stringify(sim),
      simState: sim,
    });

    // The decision handed back to the client reflects the committed move.
    expect(result.targetCountryId).toBe("528");
    expect(result.actionType).toBe("seize_grid");
    expect(result.reasoning).toContain("compute");
    expect(result.toolTrace.length).toBeGreaterThan(0);

    // The model was driven by the LIVE sim state: its first prompt carried
    // the advanced month, not a fresh month-0 state.
    expect(genaiCalls.length).toBe(1);
    expect(JSON.stringify(genaiCalls[0].contents)).toContain("Month: 3/36");
    expect(genaiCalls[0].model).toBe("gemini-4-hydrogen");
  });

  it("no server key -> runGeminiAgentTurn rejects with a 400 status code", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(
      runGeminiAgentTurn({
        systemInstruction: "sys",
        goal: "win",
        simulationJson: JSON.stringify(createInitialSimState()),
      })
    ).rejects.toMatchObject({ statusCode: 400, message: /GEMINI_API_KEY/ });
  });
});
