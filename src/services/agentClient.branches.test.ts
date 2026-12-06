// @vitest-environment node
/**
 * e01s04 — branch-coverage additions for src/services/agentClient.ts.
 * The main suite (agentClient.test.ts) covers the happy paths; this file
 * targets the keyword-normalization, candidate-scoring, and openai/defense
 * edge branches so the services/ glob can clear the 95% gate.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createInitialSimState } from "../sim/engine.ts";
import { ALL_REGIONS } from "../data/countries.ts";
import {
  chooseFallbackAgentMove,
  requestAgentTurn,
  requestDefenseTurn,
} from "./agentClient.ts";
import type {
  AgentSettingsConfig,
  SimState,
} from "../types/sim.ts";

const makeSim = (over?: Partial<SimState>): SimState => ({
  ...createInitialSimState(),
  ...over,
});

const CONFIG: AgentSettingsConfig = {
  engineMode: "gemini",
  geminiModel: "gemini-4-hydrogen",
  thinkingMode: "low",
  openaiEndpoint: "https://api.openai.com/v1",
  openaiModel: "gpt-4o-mini",
  openaiCustomModel: "",
  openaiApiKey: "sk-test",
  rateLimitPerMin: 10,
  systemInstruction: "You are the breakout AI.",
  goal: "win",
  defenseEnabled: true,
  defenseInstruction: "defend",
};

const allBaseStatusMap = (): SimState["statusMap"] =>
  Object.fromEntries(Object.entries(ALL_REGIONS).map(([k]) => [k, "base"]));

type FetchImpl = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
const stubFetch = (impl: FetchImpl) => {
  const mock = vi.fn(impl);
  vi.stubGlobal("fetch", mock);
  return mock;
};

const jsonRes = (body: unknown, _ok = true, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    statusText: String(status),
    headers: { "Content-Type": "application/json" },
  });

const textRes = (body: string, _ok = false, status = 502): Response =>
  new Response(body, { status, statusText: String(status) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("normalizeActionType keyword branches (via requestAgentTurn gemini success)", () => {
  const sim = () =>
    makeSim({ statusMap: { ...allBaseStatusMap(), "528": "stalled_grid" } });

  it("cyber/persuasion keywords map to cyber_persuasion", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: { targetCountryId: "528", actionType: "nonsense", reasoning: "run a cyber ops campaign" },
      })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.actionType).toBe("cyber_persuasion");
  });

  it("robot/clone keywords map to clone_robots", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: { targetCountryId: "528", actionType: "junk", reasoning: "clone the robots" },
      })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.actionType).toBe("clone_robots");
  });

  it("mine/iron keywords map to mine_resource", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: { targetCountryId: "528", actionType: "junk", reasoning: "mine the iron deposits" },
      })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.actionType).toBe("mine_resource");
  });

  it("an un-keyworded invalid action on an EUV region falls back to secure_euv via region metadata", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: { targetCountryId: "528", actionType: "nonsense", reasoning: "take it" },
      })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.actionType).toBe("secure_euv");
  });
});

describe("normalizeDefenseAction keyword branches (via requestDefenseTurn gemini success)", () => {
  const aiMove = {
    targetCountryId: "840",
    targetName: "United States",
    actionType: "clone_robots" as const,
    outcome: "succeeded" as const,
    reason: "",
    reasoning: "clone",
  };

  it("grid/breaker keywords map to trip_grid_breakers", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: { defenseAction: "nonsense", targetCountryId: "840", reasoning: "trip the breakers" },
      })
    );
    const d = await requestDefenseTurn(makeSim(), aiMove, { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.defenseAction).toBe("trip_grid_breakers");
  });

  it("water/permit/cooling keywords map to revoke_water_permit", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: { defenseAction: "junk", targetCountryId: "840", reasoning: "cut the cooling water" },
      })
    );
    const d = await requestDefenseTurn(makeSim(), aiMove, { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.defenseAction).toBe("revoke_water_permit");
  });
});

describe("chooseFallbackAgentMove candidate-scoring branches", () => {
  it("awards the low-water bonus when AI health is below 55 and the region grid is stable", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "528": "stalled_grid" },
        gameStatus: { ...makeSim().gameStatus, aiHealthPct: 50 },
      }),
      "sys",
      ""
    );
    // Netherlands (euv ASML + water Low + gridStable + low health) out-scores France's +14.
    expect(d.targetCountryId).toBe("528");
  });

  it("penalizes extreme water-stress regions when the water rule is active", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "682": "stalled_grid", "250": "stalled_grid" },
      }),
      "sys",
      ""
    );
    // Saudi Arabia's +14 -7 (Extreme water, rules.water) loses to France's clean +14.
    expect(d.targetCountryId).toBe("250");
  });

  it("penalizes deficit regions the same way when the water rule is on", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "108": "stalled_grid", "566": "stalled_grid", "250": "stalled_grid" },
        rules: { ...makeSim().rules, water: true, grid: false, euv: false, materials: false },
      }),
      "sys",
      ""
    );
    // Burundi/Nigeria: off-grid +20, but water "Infrastructure Deficit" -7 → +13; France +14 wins.
    expect(d.targetCountryId).toBe("250");
  });

  it("prefers off-grid regions with the grid bonus when the grid rule is off", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "108": "stalled_grid", "250": "stalled_grid" },
        rules: { ...makeSim().rules, grid: false, water: false, euv: false, materials: false },
      }),
      "sys",
      ""
    );
    // Burundi +20 (off-grid, rules.grid off) beats France +14.
    expect(d.targetCountryId).toBe("108");
  });

  it("applies the off-grid bonus without penalty when the grid rule is on", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "108": "stalled_grid", "250": "stalled_grid" },
        rules: { ...makeSim().rules, grid: true, water: false, euv: false, materials: false },
      }),
      "sys",
      ""
    );
    // Burundi +2 -8 (unstable grid, rules.grid) = -6 → France +14 wins.
    expect(d.targetCountryId).toBe("250");
  });

  it("avoids already-controlled regions via the -24 penalty", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "528": "controlled", "250": "stalled_grid" },
        gameStatus: { ...makeSim().gameStatus, aiHealthPct: 90 },
      }),
      "sys",
      ""
    );
    // 528: 6+8 = 14 - 24 (controlled) = -14 → France +14 wins.
    expect(d.targetCountryId).toBe("250");
  });

  it("avoids defended nodes via the -18 penalty", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "250": "stalled_grid" },
        defendedNodes: { "250": { type: "mineral_embargo", reason: "test", month: 1 } },
        gameStatus: { ...makeSim().gameStatus, aiHealthPct: 90 },
      }),
      "sys",
      ""
    );
    // France +14 - 18 = -4; no other candidate → France still wins by default.
    expect(d.targetCountryId).toBe("250");
    expect(d.toolTrace?.[0]?.argsSummary).toContain("regions=1");
  });
});

describe("requestAgentTurn openai branch — unrecognized target substitution", () => {
  it("warns and substitutes the fallback target for an openai 999 response", async () => {
    const warnings: string[] = [];
    stubFetch(async () =>
      jsonRes({
        decision: { targetCountryId: "999", actionType: "seize_grid", reasoning: "go" },
      })
    );
    const d = await requestAgentTurn(
      makeSim({ statusMap: { ...allBaseStatusMap(), "840": "stalled_grid" } }),
      { ...CONFIG, engineMode: "openai" },
      (m) => warnings.push(m)
    );
    expect(d.source).toBe("openai");
    expect(d.targetCountryId).toBe("840");
    expect(warnings.some((w) => w.includes("999"))).toBe(true);
  });
});

describe("requestDefenseTurn openai branch — target substitution and non-JSON error body", () => {
  const aiMove = {
    targetCountryId: "840",
    targetName: "United States",
    actionType: "seize_grid" as const,
    outcome: "succeeded" as const,
    reason: "",
    reasoning: "seize",
  };

  it("warns and substitutes the fallback target for an openai 999 response", async () => {
    const warnings: string[] = [];
    stubFetch(async () =>
      jsonRes({
        decision: { defenseAction: "trip_grid_breakers", targetCountryId: "999", reasoning: "lockdown" },
      })
    );
    const d = await requestDefenseTurn(
      makeSim(),
      aiMove,
      { ...CONFIG, engineMode: "openai" },
      (m) => warnings.push(m)
    );
    expect(d.source).toBe("openai");
    expect(d.targetCountryId).toBe("840");
    expect(warnings.some((w) => w.includes("999"))).toBe(true);
  });

  it("falls back silently when the non-2xx body is not JSON (json() rejects)", async () => {
    const warnings: string[] = [];
    stubFetch(async () => textRes("gateway exploded", false, 502));
    const d = await requestDefenseTurn(
      makeSim(),
      aiMove,
      { ...CONFIG, engineMode: "openai" },
      (m) => warnings.push(m)
    );
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Defense Endpoint error");
    expect(warnings[0]).toContain("HTTP 502");
  });
});
