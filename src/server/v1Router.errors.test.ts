import request from "supertest";
import { describe, expect, it, vi, afterEach } from "vitest";
import express from "express";
import { v1Router } from "./v1Router.ts";
import { keyManager } from "./authMiddleware.ts";
import { sessionStore } from "./sessionStore.ts";
import { createInitialSimState } from "../sim/engine.ts";

const DEV_KEY = keyManager.DEFAULT_DEV_KEY;
const auth = (r: request.Test) => r.set("Authorization", `Bearer ${DEV_KEY}`);

function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/v1", v1Router);
  return app;
}

const app = buildApp();

function createSession(name = "err probe") {
  return auth(request(app).post("/api/v1/sim/sessions")).send({ name });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("v1Router — admin key 404s", () => {
  it("DELETE /admin/keys/:id for an unknown key returns 404 INVALID_API_KEY", async () => {
    const res = await auth(request(app).delete("/api/v1/admin/keys/does-not-exist"));
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.body.code).toBe("INVALID_API_KEY");
    expect(res.body.detail).toContain("does-not-exist");
  });
});

describe("v1Router — session creation validation", () => {
  it("rejects an unknown base with 400 INVALID_PAYLOAD", async () => {
    const res = await auth(request(app).post("/api/v1/sim/sessions")).send({ base: "mars" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
    expect(res.body.invalidParams[0].name).toBe("base");
  });

  it("accepts an explicit base and rules override", async () => {
    const res = await auth(request(app).post("/api/v1/sim/sessions")).send({
      base: "us",
      rules: { grid: false },
    });
    expect(res.status).toBe(201);
    expect(res.body.state.rules.grid).toBe(false);
  });
});

describe("v1Router — unknown session 404s", () => {
  it("DELETE /sim/sessions/:id for a ghost returns 404 SESSION_NOT_FOUND", async () => {
    const res = await auth(request(app).delete("/api/v1/sim/sessions/sess_ghost"));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("SESSION_NOT_FOUND");
  });

  it("POST /sim/sessions/:id/actions for a ghost returns 404", async () => {
    const res = await auth(request(app).post("/api/v1/sim/sessions/sess_ghost/actions")).send({
      role: "ai",
      action: "seize_grid",
      targetRegion: "528",
    });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("SESSION_NOT_FOUND");
  });

  it("POST /sim/sessions/:id/tick for a ghost returns 404", async () => {
    const res = await auth(request(app).post("/api/v1/sim/sessions/sess_ghost/tick")).send({});
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("SESSION_NOT_FOUND");
  });

  it("POST /sim/sessions/:id/reset for a ghost returns 404", async () => {
    const res = await auth(request(app).post("/api/v1/sim/sessions/sess_ghost/reset")).send({});
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("SESSION_NOT_FOUND");
  });

  it("GET /sim/sessions/:id/logs for a ghost returns 404", async () => {
    const res = await auth(request(app).get("/api/v1/sim/sessions/sess_ghost/logs"));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("SESSION_NOT_FOUND");
  });

  it("GET and PUT /sim/sessions/:id/config for a ghost return 404", async () => {
    const got = await auth(request(app).get("/api/v1/sim/sessions/sess_ghost/config"));
    expect(got.status).toBe(404);
    expect(got.body.code).toBe("SESSION_NOT_FOUND");

    const put = await auth(request(app).put("/api/v1/sim/sessions/sess_ghost/config")).send({});
    expect(put.status).toBe(404);
    expect(put.body.code).toBe("SESSION_NOT_FOUND");
  });
});

describe("v1Router — action validation branches", () => {
  it("rejects an invalid role with INVALID_PAYLOAD (role param)", async () => {
    const id = (await createSession("role probe")).body.sessionId;
    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "admin",
      action: "seize_grid",
      targetRegion: "528",
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
    expect(res.body.invalidParams[0].name).toBe("role");
  });

  it("rejects an action that is invalid for the role with INVALID_ACTION and the expected list", async () => {
    const id = (await createSession("action probe")).body.sessionId;
    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "propagandize",
      targetRegion: "528",
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_ACTION");
    expect(res.body.detail).toContain("seize_grid");
  });

  it("rejects an unresolvable target region with INVALID_REGION", async () => {
    const id = (await createSession("region probe")).body.sessionId;
    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "seize_grid",
      targetRegion: "Atlantis",
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_REGION");
  });

  it("returns 409 RULE_CONFLICT when the engine refuses the move", async () => {
    const id = (await createSession("conflict probe")).body.sessionId;
    const state = createInitialSimState();
    vi.spyOn(sessionStore, "executeAction").mockReturnValue({
      success: false,
      message: "Sim constraint violated: node already hardened.",
      state,
      auditEntry: { id: "log_x", m: 0, type: "warn", msg: "constraint" },
    });

    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "seize_grid",
      targetRegion: "528",
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("RULE_CONFLICT");
    expect(res.body.detail).toContain("hardened");
  });

  it("returns 500 INTERNAL_SERVER_ERROR when execution throws", async () => {
    const id = (await createSession("boom probe")).body.sessionId;
    vi.spyOn(sessionStore, "executeAction").mockImplementation(() => {
      throw new Error("engine exploded");
    });

    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "ai",
      action: "seize_grid",
      targetRegion: "528",
    });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(res.body.title).toBe("Action Execution Error");
    expect(res.body.detail).toBe("engine exploded");
  });
});

describe("v1Router — tick validation branches", () => {
  it("rejects months outside 1..12 with 400 INVALID_PAYLOAD", async () => {
    const id = (await createSession("tick probe")).body.sessionId;

    const zero = await auth(request(app).post(`/api/v1/sim/sessions/${id}/tick`)).send({ months: 0 });
    expect(zero.status).toBe(400);
    expect(zero.body.code).toBe("INVALID_PAYLOAD");
    expect(zero.body.invalidParams[0].name).toBe("months");

    const tooMany = await auth(
      request(app).post(`/api/v1/sim/sessions/${id}/tick`)
    ).send({ months: 13 });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.code).toBe("INVALID_PAYLOAD");
  });

  it("returns 500 when the tick computation throws", async () => {
    const id = (await createSession("tick boom")).body.sessionId;
    vi.spyOn(sessionStore, "tickSession").mockImplementation(() => {
      throw new Error("physics exploded");
    });

    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/tick`)).send({ months: 1 });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("INTERNAL_SERVER_ERROR");
    expect(res.body.title).toBe("Simulation Tick Error");
    expect(res.body.detail).toBe("physics exploded");
  });
});

describe("v1Router — log query params", () => {
  it("honours limit and sinceMonth filters", async () => {
    const id = (await createSession("log filter")).body.sessionId;
    await auth(request(app).post(`/api/v1/sim/sessions/${id}/tick`)).send({ months: 2 });

    const limited = await auth(
      request(app).get(`/api/v1/sim/sessions/${id}/logs?limit=1`)
    );
    expect(limited.status).toBe(200);
    expect(limited.body.returnedCount).toBe(1);
    expect(limited.body.totalLogs).toBeGreaterThanOrEqual(1);

    const since = await auth(
      request(app).get(`/api/v1/sim/sessions/${id}/logs?sinceMonth=99`)
    );
    expect(since.status).toBe(200);
    expect(since.body.returnedCount).toBe(0);
  });
});
