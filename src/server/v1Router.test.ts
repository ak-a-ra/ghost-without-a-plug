import request from "supertest";
import { describe, expect, it } from "vitest";
import express from "express";
import { v1Router } from "./v1Router.ts";
import { keyManager } from "./authMiddleware.ts";

const DEV_KEY = keyManager.DEFAULT_DEV_KEY;
const auth = (r: request.Test) => r.set("Authorization", `Bearer ${DEV_KEY}`);

function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/v1", v1Router);
  return app;
}

const app = buildApp();

describe("v1Router — discovery (public)", () => {
  it("GET /meta exposes name, docs and defaultDevKey without auth", async () => {
    const res = await request(app).get("/api/v1/meta");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: "Logic Breach 005 Simulation API",
      status: "healthy",
      defaultDevKey: DEV_KEY,
      docs: "/api/v1/openapi.json",
    });
  });

  it("GET /openapi.json returns a spec with paths for all routes", async () => {
    const res = await request(app).get("/api/v1/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(Object.keys(res.body.paths)).toContain("/sim/sessions");
    expect(Object.keys(res.body.paths)).toContain("/admin/keys");
  });
});

describe("v1Router — auth gate", () => {
  it("rejects protected endpoints without a token with 401 ProblemDetails", async () => {
    const res = await request(app).get("/api/v1/admin/keys");
    expect(res.status).toBe(401);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.body.code).toBe("MISSING_TOKEN");
  });

  it("rejects protected endpoints with an unknown token with 403", async () => {
    const res = await request(app)
      .get("/api/v1/admin/keys")
      .set("Authorization", "Bearer lb_live_not_real");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("INVALID_API_KEY");
  });
});

describe("v1Router — admin key management", () => {
  it("mints, lists (masked) and revokes a key end-to-end", async () => {
    const mint = await auth(request(app).post("/api/v1/admin/keys")).send({
      name: "router-e2e client",
      rateLimit: 50,
    });
    expect(mint.status).toBe(201);
    expect(mint.body.keyRecord.name).toBe("router-e2e client");
    expect(mint.body.keyRecord.maskedKey).toContain("••••");
    expect(mint.body.plainTextKey).toMatch(/^lb_live_/);
    expect(mint.body.note).toMatch(/securely/i);

    const listed = await auth(request(app).get("/api/v1/admin/keys"));
    expect(listed.status).toBe(200);
    const found = listed.body.keys.find(
      (k: { id: string }) => k.id === mint.body.keyRecord.id
    );
    expect(found.key).not.toBe(mint.body.plainTextKey); // masked

    const revoked = await auth(
      request(app).delete(`/api/v1/admin/keys/${mint.body.keyRecord.id}`)
    );
    expect(revoked.status).toBe(204);
    const afterRevoke = await request(app)
      .get("/api/v1/sim/sessions")
      .set("Authorization", `Bearer ${mint.body.plainTextKey}`);
    expect(afterRevoke.status).toBe(403);
  });

  it("rejects mint without name with 400 INVALID_PAYLOAD ProblemDetails", async () => {
    const res = await auth(request(app).post("/api/v1/admin/keys")).send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
    expect(res.body.invalidParams).toEqual([
      { name: "name", reason: "Must be a non-empty string" },
    ]);
  });
});

describe("v1Router — session lifecycle", () => {
  it("creates a session, reads it, updates config, ticks, resets, deletes", async () => {
    const created = await auth(request(app).post("/api/v1/sim/sessions")).send({
      name: "router lifecycle",
    });
    expect(created.status).toBe(201);
    const id = created.body.sessionId;
    expect(id).toMatch(/^sess_/);

    const got = await auth(request(app).get(`/api/v1/sim/sessions/${id}`));
    expect(got.status).toBe(200);
    expect(got.body.sessionId).toBe(id);

    const cfg = await auth(request(app).put(`/api/v1/sim/sessions/${id}/config`)).send({
      engineMode: "openai",
      rateLimitPerMin: 42,
    });
    expect(cfg.status).toBe(200);

    const tick = await auth(request(app).post(`/api/v1/sim/sessions/${id}/tick`)).send({
      months: 3,
    });
    expect(tick.status).toBe(200);
    expect(tick.body.month).toBe(3);

    const reset = await auth(request(app).post(`/api/v1/sim/sessions/${id}/reset`)).send({});
    expect(reset.status).toBe(200);
    expect(reset.body.state.month).toBe(0);

    const del = await auth(request(app).delete(`/api/v1/sim/sessions/${id}`));
    expect(del.status).toBe(204);
    const gone = await auth(request(app).get(`/api/v1/sim/sessions/${id}`));
    expect(gone.status).toBe(404);
  });

  it("returns 404 ProblemDetails for an unknown session id", async () => {
    const res = await auth(request(app).get("/api/v1/sim/sessions/sess_ghost"));
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
  });

  it("logs endpoint returns array with the initial BREAKOUT event", async () => {
    const created = await auth(request(app).post("/api/v1/sim/sessions")).send({
      name: "logs probe",
    });
    const res = await auth(
      request(app).get(`/api/v1/sim/sessions/${created.body.sessionId}/logs`)
    );
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.logs)).toBe(true);
    expect(res.body.logs.length).toBeGreaterThan(0);
    expect(res.body.logs[0].msg).toContain("BREAKOUT");
  });
});

describe("v1Router — actions validation", () => {
  it("rejects an invalid role with 400 INVALID_PAYLOAD ProblemDetails", async () => {
    const created = await auth(request(app).post("/api/v1/sim/sessions")).send({ name: "bad action" });
    const id = created.body.sessionId;

    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "definitely_not_valid",
      action: "propagandize",
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_PAYLOAD");
    expect(res.body.invalidParams[0].name).toBe("role");
  });

  it("applies a valid defense action and returns 200 with message", async () => {
    const created = await auth(request(app).post("/api/v1/sim/sessions")).send({ name: "ok action" });
    const id = created.body.sessionId;

    const res = await auth(request(app).post(`/api/v1/sim/sessions/${id}/actions`)).send({
      role: "defense",
      action: "mineral_embargo",
      targetRegion: "528",
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatch(/Hardened|Defense/i);
    expect(res.body.auditEntry ?? res.body.turnIndex).toBeDefined();
  });
});

describe("v1Router — rate limit integration", () => {
  it("returns 429 ProblemDetails when a minted key exceeds its quota", async () => {
    const mint = await auth(request(app).post("/api/v1/admin/keys")).send({
      name: "ratelimit probe",
      rateLimit: 5,
    });
    const tinyKey = mint.body.plainTextKey;

    let last: request.Response | undefined;
    for (let i = 0; i < 7; i++) {
      last = await request(app)
        .get("/api/v1/sim/sessions")
        .set("Authorization", `Bearer ${tinyKey}`);
    }
    expect(last).toBeDefined();
    expect(last!.status).toBe(429);
    expect(last!.body.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(last!.headers["retry-after"]).toBeDefined();
  });
});
