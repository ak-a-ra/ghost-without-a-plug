import { describe, expect, it } from "vitest";
import { sessionStore } from "./sessionStore.ts";

describe("sessionStore", () => {
  it("bootstraps the default session and creates sessions with sane defaults", () => {
    expect(sessionStore.getSession("default")).not.toBeNull();

    const s = sessionStore.createSession({ name: "  Test Campaign  " });
    expect(s.id).toMatch(/^sess_/);
    expect(s.name).toBe("Test Campaign");
    expect(s.baseConfig).toBe("both");
    expect(s.rulesConfig).toEqual({ grid: true, water: true, euv: true, materials: true });
    expect(s.agentConfig.engineMode).toBe("gemini");
    expect(s.agentConfig.defenseEnabled).toBe(true);
    expect(s.turnHistory.length).toBeGreaterThan(0);
    expect(s.processedIdempotencyKeys.size).toBe(0);
  });

  it("trims name or falls back to derived name, and honors explicitId", () => {
    const explicit = sessionStore.createSession({ explicitId: "sess_explicit_1" });
    expect(explicit.id).toBe("sess_explicit_1");
    expect(explicit.name).toBe(`Session ${explicit.id.slice(-6)}`);

    const spaced = sessionStore.createSession({ name: "   " });
    expect(spaced.name).toBe(`Session ${spaced.id.slice(-6)}`);
  });

  it("getSession returns null for unknown ids and touches lastAccessedAt", async () => {
    expect(sessionStore.getSession("sess_does_not_exist")).toBeNull();

    const s = sessionStore.createSession({ name: "touch probe" });
    const before = s.lastAccessedAt;
    await new Promise((r) => setTimeout(r, 5));
    const fetched = sessionStore.getSession(s.id);
    expect(new Date(fetched!.lastAccessedAt).getTime()).toBeGreaterThan(
      new Date(before).getTime()
    );
  });

  it("updateSessionConfig merges a patch and returns a copy", () => {
    const s = sessionStore.createSession({ name: "config probe" });
    const updated = sessionStore.updateSessionConfig(s.id, {
      engineMode: "openai",
      rateLimitPerMin: 99,
    });
    expect(updated?.engineMode).toBe("openai");
    expect(updated?.rateLimitPerMin).toBe(99);
    // untouched fields survive
    expect(updated?.defenseEnabled).toBe(true);
    // returned copy does not alias the stored config
    expect(updated).not.toBe(sessionStore.getSession(s.id)!.agentConfig);

    expect(sessionStore.updateSessionConfig("sess_no_such", { goal: "x" })).toBeNull();
  });

  it("deleteSession removes non-default sessions but re-initializes the default", () => {
    const s = sessionStore.createSession({ name: "doomed" });
    expect(sessionStore.deleteSession(s.id)).toBe(true);
    expect(sessionStore.getSession(s.id)).toBeNull();

    expect(sessionStore.deleteSession("default")).toBe(true);
    const freshDefault = sessionStore.getSession("default");
    expect(freshDefault).not.toBeNull();
    expect(freshDefault?.name).toBe("Default Campaign");
    expect(freshDefault?.state.month).toBe(0); // freshly reset state
  });

  it("executeAction rejects unknown sessions with a thrown error", () => {
    expect(() =>
      sessionStore.executeAction("sess_ghost", {
        role: "agent",
        action: "propagandize",
      } as never)
    ).toThrow(/not found/i);
  });

  it("executeAction applies a valid defense action and appends to turnHistory", () => {
    const s = sessionStore.createSession({ name: "action probe" });
    const monthBefore = s.state.month;
    const historyLenBefore = s.turnHistory.length; // live ref: capture BEFORE mutating

    const result = sessionStore.executeAction(s.id, {
      role: "defense",
      action: "mineral_embargo",
      targetRegion: "528",
    } as never);

    // Applied or warned is fine; either way an audit entry must be appended.
    expect(typeof result.success).toBe("boolean");
    expect(result.message).not.toBe("");
    expect(result.state.month).toBe(monthBefore);
    expect(result.auditEntry).toBeDefined();
    const stored = sessionStore.getSession(s.id)!;
    // turnHistory seeded from state.logs (initial BREAKOUT log); one audit
    // entry appended for the action itself.
    expect(stored.turnHistory.length).toBe(historyLenBefore + 1);
    expect(result.auditEntry.msg).toMatch(/GOV DEFENSE|Defense/i);
  });

  it("executeAction replays idempotently for a repeated idempotencyKey without advancing", () => {
    const s = sessionStore.createSession({ name: "idem probe" });
    const req = { role: "defense", action: "monitor_grid", idempotencyKey: "idem-001" } as never;

    const first = sessionStore.executeAction(s.id, req);
    const historyLen = sessionStore.getSession(s.id)!.turnHistory.length;

    const replay = sessionStore.executeAction(s.id, req);
    expect(replay.success).toBe(true);
    expect(replay.message).toMatch(/idempotent/i);
    expect(replay.auditEntry.id).toBe(first.auditEntry.id);
    expect(sessionStore.getSession(s.id)!.turnHistory.length).toBe(historyLen);
  });

  it("resetSession restores initial state and clears idempotency keys", () => {
    const s = sessionStore.createSession({ name: "reset probe" });
    sessionStore.executeAction(s.id, {
      role: "defense",
      action: "monitor_grid",
      idempotencyKey: "idem-reset",
    } as never);
    sessionStore.tickSession(s.id, 2);

    const afterTick = sessionStore.getSession(s.id)!;
    expect(afterTick.state.month).toBe(2);

    const reset = sessionStore.resetSession(s.id);
    expect(reset.state.month).toBe(0);
    expect(reset.processedIdempotencyKeys.size).toBe(0);
    expect(reset.turnHistory.length).toBe(reset.state.logs.length);
  });

  it("tickSession advances months clamped to 1..12 and throws on unknown session", () => {
    const s = sessionStore.createSession({ name: "tick probe" });
    const result = sessionStore.tickSession(s.id, 99);
    expect(result.advancedMonths).toBe(12);
    expect(result.month).toBe(12);
    expect(result.summary).toMatch(/12 month/);

    expect(() => sessionStore.tickSession("sess_ghost")).toThrow(/not found/i);
  });

  it("listSessions returns summaries sorted by most-recent access", async () => {
    const older = sessionStore.createSession({ name: "older" });
    await new Promise((r) => setTimeout(r, 10)); // ensure distinct lastAccessedAt
    const newer = sessionStore.createSession({ name: "newer" });

    const summaries = sessionStore.listSessions();
    const idxNewer = summaries.findIndex((x) => x.sessionId === newer.id);
    const idxOlder = summaries.findIndex((x) => x.sessionId === older.id);
    expect(idxNewer).toBeGreaterThanOrEqual(0);
    expect(idxOlder).toBeGreaterThanOrEqual(0);
    expect(idxNewer).toBeLessThan(idxOlder);

    const summary = summaries.find((x) => x.sessionId === newer.id)!;
    expect(summary.name).toBe("newer");
    expect(typeof summary.month).toBe("number");
    expect(typeof summary.reachPct).toBe("number");
    expect(typeof summary.controlledRegions).toBe("number");
  });
});
