import { describe, expect, it } from "vitest";
import { createProblemDetails } from "./problemDetails.ts";

describe("createProblemDetails", () => {
  it("produces an RFC 9457 problem+json body with all standard fields", () => {
    const before = Date.now();
    const body = createProblemDetails({
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session not found",
      detail: "No session with id sess_123",
      instance: "/api/v1/sim/sessions/sess_123",
    });

    expect(body.type).toBe("https://logic-breach.dev/errors/session-not-found");
    expect(body.title).toBe("Session not found");
    expect(body.status).toBe(404);
    expect(body.detail).toBe("No session with id sess_123");
    expect(body.instance).toBe("/api/v1/sim/sessions/sess_123");
    expect(body.code).toBe("SESSION_NOT_FOUND");

    const ts = new Date(body.timestamp!).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(Date.now());
  });

  it("lowercases and kebab-cases the error code into the type URI", () => {
    const body = createProblemDetails({
      status: 429,
      code: "RATE_LIMIT_EXCEEDED",
      title: "Rate limited",
      detail: "Too many requests",
      instance: "/api/v1/ai/gemini/turn",
    });
    expect(body.type).toBe("https://logic-breach.dev/errors/rate-limit-exceeded");
    expect(body.status).toBe(429);
  });

  it("carries invalidParams through when provided", () => {
    const body = createProblemDetails({
      status: 400,
      code: "INVALID_PAYLOAD",
      title: "Invalid payload",
      detail: "Validation failed",
      instance: "/api/v1/sim/sessions",
      invalidParams: [{ name: "region", reason: "must be an ISO country code" }],
    });
    expect(body.invalidParams).toEqual([
      { name: "region", reason: "must be an ISO country code" },
    ]);
  });

  it("omits invalidParams when not provided", () => {
    const body = createProblemDetails({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      title: "Internal error",
      detail: "Unexpected failure",
      instance: "/api/v1/sim/sessions",
    });
    expect(body.invalidParams).toBeUndefined();
  });
});
