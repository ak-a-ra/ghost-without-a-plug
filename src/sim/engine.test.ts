import test from "node:test";
import assert from "node:assert/strict";
import { ALL_REGIONS, COUNTRY_DATA, OFFGRID_AFRICA_IDS } from "../data/countries.ts";
import {
  createInitialSimState,
  evaluateAgentAction,
  evaluateDefenseAction,
  serializeSimContextForAgent,
} from "./engine.ts";
import { executeSimToolCall, isValidSimRegionId } from "./agentTools.ts";

test("region catalog exposes all 22 hubs plus all 41 off-grid African countries (59 unique regions)", () => {
  assert.equal(Object.keys(COUNTRY_DATA).length, 22);
  assert.equal(OFFGRID_AFRICA_IDS.size, 41);
  assert.equal(Object.keys(ALL_REGIONS).length, 59);
  for (const id of OFFGRID_AFRICA_IDS) {
    assert.ok(ALL_REGIONS[id], `Missing metadata for off-grid region ${id}`);
    assert.ok(isValidSimRegionId(id), `Region ${id} should be valid`);
  }
});

test("seize_grid cannot bypass rules.euv on NL (528), DE (276), or TW (158)", () => {
  let sim = createInitialSimState("both", {
    grid: true,
    water: true,
    euv: true,
    materials: true,
  });

  for (const id of ["528", "276", "158"]) {
    const res = evaluateAgentAction(sim, {
      targetCountryId: id,
      actionType: "seize_grid",
      reasoning: "Attempting grid capture on EUV node.",
    });
    sim = res.nextState;
    assert.equal(res.entry.outcome, "succeeded");
    assert.equal(sim.countryStates[id].status, "controlled");
    assert.equal(sim.countryStates[id].euvUnlocked, false);
  }

  assert.equal(sim.stockpiles.euvFabsControlled, false);
  assert.equal(sim.cloningGates.euvChips, false);

  const freshEuvTry = evaluateAgentAction(
    createInitialSimState("both", { grid: true, water: true, euv: true, materials: true }),
    {
      targetCountryId: "528",
      actionType: "secure_euv",
      reasoning: "Attempting EUV cleanroom takeover.",
    }
  );
  assert.equal(freshEuvTry.entry.outcome, "blocked");
  assert.equal(freshEuvTry.entry.blockedBy, "euv");
});

test("seize_grid cannot bypass rules.materials on Australia (036) or Peru (604)", () => {
  let sim = createInitialSimState("both", {
    grid: true,
    water: true,
    euv: true,
    materials: true,
  });

  const baseIron = sim.stockpiles.ironMt;
  const baseCopper = sim.stockpiles.copperMt;

  const auRes = evaluateAgentAction(sim, {
    targetCountryId: "036",
    actionType: "seize_grid",
    reasoning: "Seizing Australian data center grid.",
  });
  sim = auRes.nextState;
  assert.equal(auRes.entry.outcome, "succeeded");
  assert.equal(sim.countryStates["036"].materialsUnlocked, false);
  assert.equal(sim.stockpiles.ironMt, baseIron);

  const peRes = evaluateAgentAction(sim, {
    targetCountryId: "604",
    actionType: "seize_grid",
    reasoning: "Seizing Peruvian grid.",
  });
  sim = peRes.nextState;
  assert.equal(peRes.entry.outcome, "succeeded");
  assert.equal(sim.countryStates["604"].materialsUnlocked, false);
  assert.equal(sim.stockpiles.copperMt, baseCopper);
  assert.equal(sim.cloningGates.rawMaterials, false);

  const cloneRes = evaluateAgentAction(sim, {
    targetCountryId: "036",
    actionType: "clone_robots",
    reasoning: "Attempting robot cloning after grid seizures.",
  });
  assert.equal(cloneRes.entry.outcome, "blocked");
  assert.equal(cloneRes.nextState.robotsCloned, 0);
});

test("cyber_persuasion respects Infrastructure Deficit water stress consistently", () => {
  const sim = createInitialSimState("both", {
    grid: false,
    water: true,
    euv: true,
    materials: true,
  });

  const res = evaluateAgentAction(sim, {
    targetCountryId: "404",
    actionType: "cyber_persuasion",
    reasoning: "Testing cyber persuasion in Kenya.",
  });
  assert.equal(res.entry.outcome, "blocked");
  assert.equal(res.entry.blockedBy, "water");
});

test("serializeSimContextForAgent exposes all 59 regions, logs, thresholds, and full turn details", () => {
  let sim = createInitialSimState();
  const aiRes = evaluateAgentAction(sim, {
    targetCountryId: "528",
    actionType: "secure_euv",
    reasoning: "Test move",
  });
  sim = aiRes.nextState;
  const defRes = evaluateDefenseAction(sim, {
    defenseAction: "cut_euv_exports",
    targetCountryId: "276",
    reasoning: "Preemptive optics lock",
  });
  sim = defRes.nextState;

  const parsed = JSON.parse(serializeSimContextForAgent(sim)) as {
    countries: Array<{ id: string; name: string; waterNote: string; takeoverNote: string; throttledBy: unknown }>;
    recentLogs: unknown[];
    recentTurns: Array<{ blockedBy: string | null; defenseTarget: string | null }>;
    ruleThresholds: { nonBypassRule: string };
  };

  assert.equal(parsed.countries.length, 59);
  assert.ok(parsed.countries.some((c) => c.id === "404" && c.name === "Kenya"));
  assert.ok(parsed.countries[0].waterNote.length > 0);
  assert.ok(parsed.countries[0].takeoverNote.length > 0);
  assert.ok(parsed.recentLogs.length >= 2);
  assert.equal(parsed.recentTurns[0].blockedBy, "euv");
  assert.equal(parsed.recentTurns[0].defenseTarget, "Germany");
  assert.ok(parsed.ruleThresholds.nonBypassRule.includes("seize_grid"));
});

test("ReAct simulation tools inspect all 59 regions, dry-run without mutation, and commit decisions", () => {
  const sim = createInitialSimState();

  const overview = executeSimToolCall(sim, "ai", "get_world_overview", {});
  assert.equal(overview.output.totalRegions, 59);

  const listOffgrid = executeSimToolCall(sim, "ai", "list_regions", {
    filter: "offgrid",
    limit: 60,
  });
  assert.equal(listOffgrid.output.totalMatches, 41);

  const kenya = executeSimToolCall(sim, "ai", "inspect_country", { countryId: "Kenya" });
  assert.equal(kenya.output.id, "404");
  assert.equal(kenya.output.name, "Kenya");

  const dryRunGridAu = executeSimToolCall(sim, "ai", "simulate_move", {
    targetCountryId: "036",
    actionType: "seize_grid",
  });
  assert.equal(dryRunGridAu.output.outcome, "succeeded");
  assert.equal(
    (dryRunGridAu.output.projectedCloningGates as { rawMaterials: boolean }).rawMaterials,
    false
  );
  // Original state remains completely untouched
  assert.equal(sim.countryStates["036"].status, "unaffected");

  const commitAi = executeSimToolCall(sim, "ai", "commit_decision", {
    targetCountryId: "036",
    actionType: "seize_grid",
    reasoning: "Verified Australia grid headroom via inspect_country.",
  });
  assert.equal(commitAi.committed?.targetCountryId, "036");
  assert.equal(commitAi.committed?.actionType, "seize_grid");

  const commitDef = executeSimToolCall(sim, "defense", "commit_decision", {
    targetCountryId: "528",
    defenseAction: "cut_euv_exports",
    reasoning: "Lock ASML cleanrooms.",
  });
  assert.equal(commitDef.committed?.targetCountryId, "528");
  assert.equal(commitDef.committed?.defenseAction, "cut_euv_exports");
});
