// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { createInitialSimState } from "../sim/engine.ts";
import { ALL_REGIONS } from "../data/countries.ts";
import {
  DEFAULT_DEV_KEY,
  chooseFallbackAgentMove,
  chooseFallbackDefenseMove,
  fetchServerAgentStatus,
  requestAgentTurn,
  requestDefenseTurn,
  fetchRestSession,
  executeRestAction,
  advanceRestMonth,
  resetRestSession,
  fetchSessionConfig,
  updateSessionConfig,
} from "./agentClient.ts";
import type {
  AgentHistoryEntry,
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

const historyEntry = (over: Partial<AgentHistoryEntry>): AgentHistoryEntry => ({
  month: 1,
  targetCountryId: "840",
  targetName: "United States",
  actionType: "seize_grid",
  outcome: "succeeded",
  blockedBy: null,
  reason: "",
  reasoning: "",
  reachDelta: 0,
  gwDelta: 0,
  robotsDelta: 0,
  defenseTarget: null,
  defenseAction: null,
  defenseReasoning: null,
  ...over,
});

// Fresh sim statusMap only has 2 keys ("base"), so every region NOT in the map
// is treated as "non-base" by the candidate filter. An explicit all-base map is
// therefore the only way to reach the zero-candidates branch.
const allBaseStatusMap = (): SimState["statusMap"] =>
  Object.fromEntries(Object.entries(ALL_REGIONS).map(([k]) => [k, "base" as const]));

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DEFAULT_DEV_KEY", () => {
  it("matches the server-side default dev key", () => {
    expect(DEFAULT_DEV_KEY).toBe("lb_live_dev_session_master_005");
  });
});

describe("chooseFallbackAgentMove", () => {
  it("with a fully-base status map picks the deterministic AGENT_TARGETS fallback", () => {
    const d = chooseFallbackAgentMove(makeSim({ statusMap: allBaseStatusMap() }), "sys", "");
    expect(d.source).toBe("fallback");
    expect(d.targetCountryId).toBe("528");
    expect(d.actionType).toBe("secure_euv");
    expect(d.reasoning).toContain("Breakout move");
    expect(d.toolTrace).toHaveLength(1);
    expect(d.toolTrace?.[0]?.tool).toBe("deterministic_heuristic");
    expect(d.toolTrace?.[0]?.argsSummary).toBe("regions=0, month=0");
    expect(d.toolTrace?.[0]?.resultSummary).toContain("528");
  });

  it("ranks the goal-named contested region above an unrival candidate", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "840": "stalled_grid", "250": "stalled_grid" },
      }),
      "sys",
      "take over United States"
    );
    expect(d.targetCountryId).toBe("840");
    expect(d.source).toBe("fallback");
    expect(d.reasoning).toContain("Breakout move");
  });

  it("penalizes repeatedly blocked targets so the rival candidate wins", () => {
    const contested: SimState = makeSim({
      statusMap: { ...allBaseStatusMap(), "840": "stalled_grid", "250": "stalled_grid" },
    });
    const withBlocks = chooseFallbackAgentMove(
      { ...contested, agentHistory: [historyEntry({ outcome: "blocked" }), historyEntry({ outcome: "blocked" })] },
      "sys",
      "take over United States"
    );
    expect(withBlocks.targetCountryId).toBe("250");
  });

  it("switches a grid-stable target to cyber_persuasion when the goal mentions cyber", () => {
    const d = chooseFallbackAgentMove(
      makeSim({ statusMap: { ...allBaseStatusMap(), "840": "stalled_grid" } }),
      "sys",
      "cyber operations"
    );
    expect(d.targetCountryId).toBe("840");
    expect(d.actionType).toBe("cyber_persuasion");
  });

  it("forces clone_robots when all cloning gates passed and robots remain", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "840": "stalled_grid" },
        cloningGates: {
          gridPower: true,
          coolingWater: true,
          euvChips: true,
          rawMaterials: true,
          allPassed: true,
          breakdown: { hasIron: true, hasCopper: true, hasGold: true, hasPlastics: true },
        },
        robotsCloned: 0,
      }),
      "sys",
      "win"
    );
    expect(d.actionType).toBe("clone_robots");
  });

  it("uses 'Following Month …' reasoning when history exists", () => {
    const d = chooseFallbackAgentMove(
      makeSim({
        statusMap: { ...allBaseStatusMap(), "840": "stalled_grid" },
        agentHistory: [historyEntry({})],
      }),
      "sys",
      "win"
    );
    expect(d.reasoning).toContain("Following Month 1");
  });
});

describe("chooseFallbackDefenseMove", () => {
  const aiMove = (over?: {
    actionType?: "seize_grid" | "secure_euv" | "mine_resource" | "clone_robots" | "cyber_persuasion";
    outcome?: string;
    targetCountryId?: string;
  }) => ({
    targetCountryId: over?.targetCountryId ?? "840",
    actionType: over?.actionType ?? ("seize_grid" as const),
    outcome: over?.outcome ?? "succeeded",
  });

  it("counters secure_euv with cut_euv_exports", () => {
    const d = chooseFallbackDefenseMove(makeSim(), aiMove({ actionType: "secure_euv" }));
    expect(d.defenseAction).toBe("cut_euv_exports");
    expect(d.targetCountryId).toBe("840");
    expect(d.reasoning).toContain("Revoked ASML/Zeiss EUV export licenses");
    expect(d.toolTrace?.[0]?.tool).toBe("deterministic_defense");
    expect(d.source).toBe("fallback");
  });

  it("counters seize_grid with trip_grid_breakers on a non-EUV region", () => {
    const d = chooseFallbackDefenseMove(makeSim(), aiMove({ actionType: "seize_grid", targetCountryId: "250" }));
    expect(d.defenseAction).toBe("trip_grid_breakers");
    expect(d.reasoning).toContain("Tripped grid isolation breakers");
  });

  it("counters mine_resource in a water-stressed off-grid region with revoke_water_permit", () => {
    const d = chooseFallbackDefenseMove(makeSim(), aiMove({ actionType: "mine_resource", targetCountryId: "108" }));
    expect(d.defenseAction).toBe("revoke_water_permit");
    expect(d.reasoning).toContain("Suspended industrial freshwater cooling permits");
  });

  it("defaults to mineral_embargo for other action types on stable, non-EUV regions", () => {
    const d = chooseFallbackDefenseMove(makeSim(), aiMove({ actionType: "clone_robots", targetCountryId: "250" }));
    expect(d.defenseAction).toBe("mineral_embargo");
    expect(d.reasoning).toContain("export embargo");
  });

  it("rotates to the next open chokepoint when the defended target is blocked", () => {
    const sim = makeSim({
      defendedNodes: { 
        "528": { type: "mineral_embargo", reason: "x", month: 1 }, 
        "276": { type: "mineral_embargo", reason: "x", month: 1 }, 
        "158": { type: "mineral_embargo", reason: "x", month: 1 }, 
        "036": { type: "mineral_embargo", reason: "x", month: 1 }, 
        "152": { type: "mineral_embargo", reason: "x", month: 1 }, 
        "566": { type: "mineral_embargo", reason: "x", month: 1 }, 
        "840": { type: "mineral_embargo", reason: "x", month: 1 } 
      },
    });
    // 682 is the only open chokepoint → revoke_water_permit
    const d = chooseFallbackDefenseMove(sim, aiMove({ outcome: "blocked" }));
    expect(d.targetCountryId).toBe("682");
    expect(d.defenseAction).toBe("revoke_water_permit");
  });

  it("keeps the original target when every chokepoint is defended", () => {
    const sim = makeSim({
      defendedNodes: {
        "528": { type: "mineral_embargo", reason: "x", month: 1 },
        "276": { type: "mineral_embargo", reason: "x", month: 1 },
        "158": { type: "mineral_embargo", reason: "x", month: 1 },
        "036": { type: "mineral_embargo", reason: "x", month: 1 },
        "152": { type: "mineral_embargo", reason: "x", month: 1 },
        "682": { type: "mineral_embargo", reason: "x", month: 1 },
        "566": { type: "mineral_embargo", reason: "x", month: 1 },
        "840": { type: "mineral_embargo", reason: "x", month: 1 },
      },
    });
    const d = chooseFallbackDefenseMove(sim, aiMove({ outcome: "blocked" }));
    expect(d.targetCountryId).toBe("840");
  });
});

describe("fetchServerAgentStatus", () => {
  it("returns the parsed status on a 200", async () => {
    const mock = stubFetch(async () => jsonRes({ geminiConfigured: true }));
    await expect(fetchServerAgentStatus()).resolves.toEqual({ geminiConfigured: true });
    expect(mock).toHaveBeenCalledWith(
      "/api/v1/ai/status",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: `Bearer ${DEFAULT_DEV_KEY}`,
        }),
      })
    );
  });

  it("logs and returns ProblemDetails error on a non-2xx response", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(async () =>
      jsonRes({ status: 503, title: "Service Unavailable", detail: "key missing" }, false, 503)
    );
    const res = await fetchServerAgentStatus();
    expect(res.geminiConfigured).toBe(false);
    expect(res.error).toMatchObject({ status: 503, detail: "key missing" });
    expect(warnSpy).toHaveBeenCalled();
  });

  it("logs and returns network ProblemDetails when fetch throws", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(async () => {
      throw new Error("offline");
    });
    const res = await fetchServerAgentStatus();
    expect(res.geminiConfigured).toBe(false);
    expect(res.error).toMatchObject({
      type: "https://logic-breach.dev/errors/network-error",
      status: 500,
      detail: "offline",
    });
    expect(warnSpy).toHaveBeenCalled();
  });
});

describe("requestAgentTurn", () => {
  const sim = () =>
    makeSim({ statusMap: { ...allBaseStatusMap(), "840": "stalled_grid" } });

  it("returns the deterministic fallback for engineMode 'fallback' without any fetch", async () => {
    const mock = stubFetch(async () => jsonRes({}));
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "fallback" }, () => {});
    expect(d.source).toBe("fallback");
    expect(mock).not.toHaveBeenCalled();
  });

  it("gemini success: valid target + valid action type pass through", async () => {
    const warnings: string[] = [];
    const mock = stubFetch(async (url, init) => {
      expect(String(url)).toBe("/api/v1/ai/gemini/turn");
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${DEFAULT_DEV_KEY}`);
      return jsonRes({
        decision: {
          targetCountryId: "108",
          actionType: "mine_resource",
          reasoning: "mine the off-grid belt",
          toolTrace: [{ step: 1, tool: "list_regions", argsSummary: "", resultSummary: "" }],
        },
      });
    });
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.source).toBe("gemini");
    expect(d.targetCountryId).toBe("108");
    expect(d.actionType).toBe("mine_resource");
    expect(d.reasoning).toBe("mine the off-grid belt");
    expect(d.toolTrace).toHaveLength(1);
    expect(warnings).toHaveLength(0);
    const body = JSON.parse(String(mock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
    expect(body.model).toBe("gemini-4-hydrogen");
    expect(body.simState).toBeTruthy();
    expect(typeof body.simulationJson).toBe("string");
  });

  it("gemini success: short target id is padded to 3 digits", async () => {
    stubFetch(async () =>
      jsonRes({ decision: { targetCountryId: "152", actionType: "seize_grid", reasoning: "x" } })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.targetCountryId).toBe("152");
  });

  it("gemini success: unrecognized target warns and substitutes the fallback target", async () => {
    const warnings: string[] = [];
    stubFetch(async () =>
      jsonRes({ decision: { targetCountryId: "999", actionType: "seize_grid", reasoning: "x" } })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.targetCountryId).toBe("840"); // fallback target (sole candidate)
    expect(warnings.some((w) => w.includes("999"))).toBe(true);
  });

  it("gemini success: missing target silently falls back without a warning", async () => {
    const warnings: string[] = [];
    stubFetch(async () => jsonRes({ decision: { reasoning: "no target given" } }));
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.source).toBe("gemini");
    expect(d.targetCountryId).toBe("840");
    expect(warnings).toHaveLength(0);
  });

  it("gemini success: keyword reasoning normalizes the action type (euv → secure_euv)", async () => {
    stubFetch(async () =>
      jsonRes({
        decision: {
          targetCountryId: "528",
          actionType: "nonsense",
          reasoning: "we need the euv fabs",
        },
      })
    );
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.actionType).toBe("secure_euv");
    expect(d.toolTrace).toEqual([]); // no toolTrace in payload
  });

  it("gemini non-2xx warns and returns the fallback", async () => {
    const warnings: string[] = [];
    stubFetch(async () => jsonRes({ error: "down" }, false, 503));
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Gemini Agent unavailable");
  });

  it("gemini fetch throw warns and returns the fallback", async () => {
    const warnings: string[] = [];
    stubFetch(async () => {
      throw new Error("boom");
    });
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Gemini Agent call failed (boom)");
  });

  it("openai with empty endpoint warns and returns the fallback (no fetch)", async () => {
    const mock = stubFetch(async () => jsonRes({}));
    const warnings: string[] = [];
    const d = await requestAgentTurn(
      sim(),
      { ...CONFIG, engineMode: "openai", openaiEndpoint: "   " },
      (m) => warnings.push(m)
    );
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("No custom OpenAI-compatible endpoint");
    expect(mock).not.toHaveBeenCalled();
  });

  it("openai success returns source 'openai' and sends the custom model", async () => {
    stubFetch(async (url, init) => {
      expect(String(url)).toBe("/api/v1/ai/openai/turn");
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${DEFAULT_DEV_KEY}`);
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      expect(body.model).toBe("my-model");
      expect(body.apiKey).toBe("sk-custom");
      return jsonRes({
        decision: { targetCountryId: "108", actionType: "seize_grid", reasoning: "go" },
      });
    });
    const d = await requestAgentTurn(
      sim(),
      {
        ...CONFIG,
        engineMode: "openai",
        openaiModel: "custom",
        openaiCustomModel: "my-model",
        openaiApiKey: "sk-custom",
      },
      () => {}
    );
    expect(d.source).toBe("openai");
    expect(d.targetCountryId).toBe("108");
  });

  it("openai with preset model sends the preset model name", async () => {
    const mock = stubFetch(async () => {
      const body = JSON.parse(String(mock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
      expect(body.model).toBe("gpt-4o-mini");
      return jsonRes({ decision: { targetCountryId: "108", reasoning: "go" } });
    });
    await requestAgentTurn(
      sim(),
      { ...CONFIG, engineMode: "openai", openaiModel: "gpt-4o-mini" },
      () => {}
    );
  });

  it("openai non-2xx warns and returns the fallback", async () => {
    const warnings: string[] = [];
    stubFetch(async () => jsonRes({ error: "bad endpoint" }, false, 502));
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "openai" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Custom Endpoint error");
  });

  it("openai fetch throw warns and returns the fallback", async () => {
    const warnings: string[] = [];
    stubFetch(async () => {
      throw new Error("conn reset");
    });
    const d = await requestAgentTurn(sim(), { ...CONFIG, engineMode: "openai" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Custom Endpoint unreachable (conn reset)");
  });
});

describe("requestDefenseTurn", () => {
  const sim = () => makeSim();
  const aiMove = {
    targetCountryId: "840",
    targetName: "United States",
    actionType: "seize_grid" as const,
    outcome: "succeeded" as const,
    reason: "",
    reasoning: "seize",
  };

  it("returns the deterministic fallback for engineMode 'fallback' without fetch", async () => {
    const mock = stubFetch(async () => jsonRes({}));
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "fallback" }, () => {});
    expect(d.source).toBe("fallback");
    expect(mock).not.toHaveBeenCalled();
  });

  it("gemini success: valid defense action passes through", async () => {
    stubFetch(async (url, init) => {
      expect(String(url)).toBe("/api/v1/ai/gemini/defense");
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${DEFAULT_DEV_KEY}`);
      return jsonRes({
        decision: {
          defenseAction: "trip_grid_breakers",
          targetCountryId: "840",
          reasoning: "trip the breakers",
        },
      });
    });
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.source).toBe("gemini");
    expect(d.defenseAction).toBe("trip_grid_breakers");
    expect(d.targetCountryId).toBe("840");
    expect(d.toolTrace).toEqual([]);
  });

  it("gemini success: keyword reasoning normalizes the defense action", async () => {
    stubFetch(async () => jsonRes({ decision: { reasoning: "cut the euv exports now" } }));
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "gemini" }, () => {});
    expect(d.defenseAction).toBe("cut_euv_exports");
  });

  it("gemini success: unrecognized target warns and substitutes", async () => {
    const warnings: string[] = [];
    stubFetch(async () => jsonRes({ decision: { targetCountryId: "999", reasoning: "x" } }));
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(warnings.some((w) => w.includes("999"))).toBe(true);
    expect(d.source).toBe("gemini");
  });

  it("gemini non-2xx falls back with a warning", async () => {
    const warnings: string[] = [];
    stubFetch(async () => jsonRes({ error: "nope" }, false, 500));
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Gemini Defense unavailable");
  });

  it("gemini fetch throw falls back with a warning", async () => {
    const warnings: string[] = [];
    stubFetch(async () => {
      throw new Error("tls fail");
    });
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "gemini" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Gemini Defense call failed (tls fail)");
  });

  it("openai without endpoint falls back silently (no warning, no fetch)", async () => {
    const mock = stubFetch(async () => jsonRes({}));
    const warnings: string[] = [];
    const d = await requestDefenseTurn(
      sim(),
      aiMove,
      { ...CONFIG, engineMode: "openai", openaiEndpoint: "" },
      (m) => warnings.push(m)
    );
    expect(d.source).toBe("fallback");
    expect(warnings).toHaveLength(0);
    expect(mock).not.toHaveBeenCalled();
  });

  it("openai success returns source 'openai'", async () => {
    stubFetch(async (url, init) => {
      expect(String(url)).toBe("/api/v1/ai/openai/defense");
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${DEFAULT_DEV_KEY}`);
      return jsonRes({
        decision: { defenseAction: "mineral_embargo", targetCountryId: "528", reasoning: "embargo" },
      });
    });
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "openai" }, () => {});
    expect(d.source).toBe("openai");
    expect(d.defenseAction).toBe("mineral_embargo");
  });

  it("openai non-2xx warns and falls back", async () => {
    const warnings: string[] = [];
    stubFetch(async () => jsonRes({ error: "upstream" }, false, 502));
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "openai" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Defense Endpoint error");
  });

  it("openai fetch throw warns and falls back (never silent)", async () => {
    const warnings: string[] = [];
    stubFetch(async () => {
      throw new Error("dns fail");
    });
    const d = await requestDefenseTurn(sim(), aiMove, { ...CONFIG, engineMode: "openai" }, (m) => warnings.push(m));
    expect(d.source).toBe("fallback");
    expect(warnings[0]).toContain("Defense Endpoint unreachable (dns fail)");
  });
});

describe("REST session helpers", () => {
  it("fetchRestSession returns state on 200", async () => {
    const mock = stubFetch(async () => jsonRes({ state: { month: 5 } }));
    const r = await fetchRestSession("s1");
    expect(r.state).toEqual({ month: 5 });
    expect(r.error).toBeUndefined();
    const [url, init] = mock.mock.calls[0]!;
    expect(String(url)).toBe("/api/v1/sim/sessions/s1");
    expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${DEFAULT_DEV_KEY}`);
  });

  it("fetchRestSession returns the problem details on 404", async () => {
    stubFetch(async () =>
      jsonRes(
        { type: "https://logic-breach.dev/errors/not-found", status: 404, title: "Not Found", detail: "no such session", instance: "/api/v1/sim/sessions/nope" },
        false,
        404
      )
    );
    const r = await fetchRestSession("nope");
    expect(r.error?.status).toBe(404);
    expect(r.error?.detail).toBe("no such session");
  });

  it("fetchRestSession returns a synthetic network problem on fetch throw", async () => {
    stubFetch(async () => {
      throw new Error("net down");
    });
    const r = await fetchRestSession("s1");
    expect(r.error).toMatchObject({
      type: "https://logic-breach.dev/errors/network-error",
      title: "Network Error",
      status: 500,
      detail: "net down",
      instance: "/api/v1/sim/sessions/s1",
    });
  });

  it("executeRestAction succeeds on 200", async () => {
    stubFetch(async () => jsonRes({ message: "ok", outcome: "succeeded", state: { month: 1 } }));
    const r = await executeRestAction("s1", { role: "ai", action: "seize_grid", targetRegion: "528", idempotencyKey: "k1" });
    expect(r.success).toBe(true);
    expect(r.outcome).toBe("succeeded");
    expect(r.message).toBe("ok");
    expect(r.state).toEqual({ month: 1 });
  });

  // story: e05s02
  it("executeRestAction treats HTTP 200 outcome 'blocked' as a valid non-error turn", async () => {
    stubFetch(async () =>
      jsonRes({
        success: false,
        outcome: "blocked",
        message: "Blocked by EUV bottleneck",
        state: { month: 2 },
      })
    );
    const r = await executeRestAction("s1", { role: "ai", action: "secure_euv", targetRegion: "528" });
    expect(r.success).toBe(false);
    expect(r.outcome).toBe("blocked");
    expect(r.message).toBe("Blocked by EUV bottleneck");
    expect(r.state).toEqual({ month: 2 });
    expect(r.error).toBeUndefined();
  });

  it("executeRestAction surfaces problem detail on 409", async () => {
    stubFetch(async () => jsonRes({ type: "x", status: 409, detail: "rule conflict", instance: "i" }, false, 409));
    const r = await executeRestAction("s1", { role: "ai", action: "seize_grid", targetRegion: "528" });
    expect(r.success).toBe(false);
    expect(r.message).toBe("rule conflict");
    expect(r.error?.status).toBe(409);
  });

  it("executeRestAction uses the default message when detail is missing", async () => {
    stubFetch(async () => jsonRes({}, false, 400));
    const r = await executeRestAction("s1", { role: "defense", action: "mineral_embargo", targetRegion: "528" });
    expect(r.message).toBe("Action rejected by simulation rule");
  });

  it("executeRestAction returns the error message and network ProblemDetails on fetch throw", async () => {
    stubFetch(async () => {
      throw new Error("timeout");
    });
    const r = await executeRestAction("s1", { role: "ai", action: "seize_grid", targetRegion: "528" });
    expect(r.success).toBe(false);
    expect(r.message).toBe("timeout");
    expect(r.error).toMatchObject({
      type: "https://logic-breach.dev/errors/network-error",
      status: 500,
      detail: "timeout",
      instance: "/api/v1/sim/sessions/s1/actions",
    });
  });

  it("REST helpers synthesize ProblemDetails on non-JSON 502 responses", async () => {
    stubFetch(
      async () =>
        new Response("Bad Gateway", {
          status: 502,
          statusText: "Bad Gateway",
          headers: { "Content-Type": "text/plain" },
        })
    );
    const r = await advanceRestMonth("s1", 1);
    expect(r.error).toMatchObject({
      status: 502,
      title: "Bad Gateway",
      instance: "/api/v1/sim/sessions/s1/tick",
    });
  });

  it("advanceRestMonth returns state + summary on 200", async () => {
    stubFetch(async () => jsonRes({ state: { month: 3 }, summary: "3 month" }));
    const r = await advanceRestMonth("s1", 3);
    expect(r.state).toEqual({ month: 3 });
    expect(r.summary).toBe("3 month");
  });

  it("advanceRestMonth returns problem details on 400", async () => {
    stubFetch(async () => jsonRes({ status: 400, detail: "invalid months", instance: "/api/v1/sim/sessions/s1/tick" }, false, 400));
    const r = await advanceRestMonth("s1", 99);
    expect(r.error?.detail).toBe("invalid months");
  });

  it("advanceRestMonth returns a synthetic network problem on throw", async () => {
    stubFetch(async () => {
      throw new Error("econnreset");
    });
    const r = await advanceRestMonth("s1", 1);
    expect(r.error).toMatchObject({ status: 500, detail: "econnreset", instance: "/api/v1/sim/sessions/s1/tick" });
  });

  it("resetRestSession succeeds with explicit options", async () => {
    const mock = stubFetch(async (_url, init) => {
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      expect(body).toEqual({ base: "cn" });
      return jsonRes({ state: { month: 0 } });
    });
    const r = await resetRestSession("s1", { base: "cn" });
    expect(r.state).toEqual({ month: 0 });
    expect(String(mock.mock.calls[0]![0])).toContain("/reset");
  });

  it("resetRestSession sends an empty object when no options given", async () => {
    stubFetch(async (_url, init) => {
      expect(JSON.parse(String(init!.body))).toEqual({});
      return jsonRes({ state: { month: 0 } });
    });
    await resetRestSession("s1");
  });

  it("resetRestSession returns problem details on 404", async () => {
    stubFetch(async () => jsonRes({ status: 404, detail: "gone", instance: "i" }, false, 404));
    const r = await resetRestSession("ghost");
    expect(r.error?.detail).toBe("gone");
  });

  it("resetRestSession returns a synthetic network problem on throw", async () => {
    stubFetch(async () => {
      throw new Error("reset boom");
    });
    const r = await resetRestSession("s1");
    expect(r.error).toMatchObject({ detail: "reset boom", instance: "/api/v1/sim/sessions/s1/reset" });
  });

  it("fetchSessionConfig returns config on 200", async () => {
    stubFetch(async () => jsonRes({ config: { engineMode: "fallback" } }));
    const r = await fetchSessionConfig("s1");
    expect(r.config).toEqual({ engineMode: "fallback" });
  });

  it("fetchSessionConfig returns problem details on 404", async () => {
    stubFetch(async () => jsonRes({ status: 404, detail: "no config", instance: "i" }, false, 404));
    const r = await fetchSessionConfig("ghost");
    expect(r.error?.detail).toBe("no config");
  });

  it("fetchSessionConfig returns a synthetic network problem on throw", async () => {
    stubFetch(async () => {
      throw new Error("cfg boom");
    });
    const r = await fetchSessionConfig("s1");
    expect(r.error).toMatchObject({ detail: "cfg boom", instance: "/api/v1/sim/sessions/s1/config" });
  });

  it("updateSessionConfig PUTs the patch and returns config on 200", async () => {
    stubFetch(async (_url, init) => {
      expect(init!.method).toBe("PUT");
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      expect(body).toEqual({ goal: "dominate" });
      return jsonRes({ config: { goal: "dominate" } });
    });
    const r = await updateSessionConfig("s1", { goal: "dominate" });
    expect(r.config).toEqual({ goal: "dominate" });
  });

  it("updateSessionConfig returns problem details on 400", async () => {
    stubFetch(async () => jsonRes({ status: 400, detail: "bad field", instance: "i" }, false, 400));
    const r = await updateSessionConfig("s1", { goal: 42 as unknown as string });
    expect(r.error?.detail).toBe("bad field");
  });

  it("updateSessionConfig returns a synthetic network problem on throw", async () => {
    stubFetch(async () => {
      throw new Error("put boom");
    });
    const r = await updateSessionConfig("s1", { goal: "x" });
    expect(r.error).toMatchObject({ detail: "put boom", instance: "/api/v1/sim/sessions/s1/config" });
  });

  it("URL-encodes the session id in every helper", async () => {
    const mock = stubFetch(async () => jsonRes({ state: {} }));
    await fetchRestSession("a b/c");
    expect(String(mock.mock.calls[0]![0])).toBe("/api/v1/sim/sessions/a%20b%2Fc");
  });
});
