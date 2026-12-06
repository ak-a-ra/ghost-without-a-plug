import { describe, expect, it } from "vitest";
import { sessionStore } from "./sessionStore.ts";

describe("sessionStore — creation & config branches", () => {
  it("createSession with no options uses a generated id and default name", () => {
    const s = sessionStore.createSession();
    expect(s.id).toMatch(/^sess_/);
    expect(s.name).toBe(`Session ${s.id.slice(-6)}`);
    expect(s.state.month).toBe(0);
    expect(s.baseConfig).toBe("both");
    expect(s.rulesConfig).toEqual({ grid: true, water: true, euv: true, materials: true });
    expect(sessionStore.getSession(s.id)).toBe(s);
  });

  it("getSessionConfig returns null for an unknown session", () => {
    expect(sessionStore.getSessionConfig("sess_ghost")).toBeNull();
  });
});

describe("sessionStore — resetSession branches", () => {
  it("throws for an unknown session id", () => {
    expect(() => sessionStore.resetSession("sess_ghost")).toThrow(/sess_ghost not found/i);
  });

  it("applies base + rules overrides on reset and clears idempotency tracking", async () => {
    const s = sessionStore.createSession({ name: "reset probe" });
    const id = s.id;

    // Record one idempotent action, then prove the reset clears the key.
    sessionStore.executeAction(id, {
      role: "defense",
      action: "mineral_embargo",
      targetRegion: "528",
      idempotencyKey: "k-1",
    });
    const replay = sessionStore.executeAction(id, {
      role: "defense",
      action: "mineral_embargo",
      targetRegion: "528",
      idempotencyKey: "k-1",
    });
    expect(replay.message).toMatch(/Idempotent replay/i);

    const reset = sessionStore.resetSession(id, {
      base: "cn",
      rules: { grid: false },
    });
    expect(reset.baseConfig).toBe("cn");
    expect(reset.rulesConfig.grid).toBe(false);
    expect(reset.rulesConfig.water).toBe(true); // inherited from previous config
    expect(reset.state.month).toBe(0);

    const again = sessionStore.executeAction(id, {
      role: "defense",
      action: "mineral_embargo",
      targetRegion: "528",
      idempotencyKey: "k-1",
    });
    expect(again.message).not.toMatch(/Idempotent replay/i);
  });
});

describe("sessionStore — default session & expiry", () => {
  it("deleteSession on 'default' re-initializes instead of deleting", () => {
    expect(sessionStore.deleteSession("default")).toBe(true);
    const again = sessionStore.getSession("default");
    expect(again).not.toBeNull();
    expect(again!.state.month).toBe(0);
  });

  it("cleanupExpired removes stale sessions but keeps 'default'", () => {
    const s = sessionStore.createSession({ name: "stale probe" });
    const id = s.id;

    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    s.lastAccessedAt = fiveHoursAgo;
    const defaultSession = sessionStore.getSession("default")!;
    defaultSession.lastAccessedAt = fiveHoursAgo;

    // cleanupExpired is private; reach it through the stored handle.
    (sessionStore as unknown as { cleanupExpired(): void }).cleanupExpired();

    expect(sessionStore.getSession(id)).toBeNull();
    expect(sessionStore.getSession("default")).not.toBeNull();
  });
});
