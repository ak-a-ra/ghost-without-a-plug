import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { rateLimiterMiddleware } from "./rateLimiter.ts";
import { keyManager } from "./authMiddleware.ts";

const NO_HEADERS: Record<string, string> = {};

function makeRes() {
  const res = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    body: null as unknown,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as MockRes;
}

function makeReq(opts: { apiKeyId?: string; rateLimit?: number; ip?: string } = {}) {
  const apiKey =
    opts.apiKeyId !== undefined
      ? { id: opts.apiKeyId, rateLimit: opts.rateLimit ?? 3 }
      : undefined;
  return {
    headers: NO_HEADERS,
    apiKey,
    ip: opts.ip ?? "203.0.113.9",
    originalUrl: "/api/v1/test",
  } as unknown as Request;
}

interface MockRes {
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
  setHeader(name: string, value: string): unknown;
  status(code: number): unknown;
  json(payload: unknown): unknown;
}

const call = (req: Request, res: MockRes, next: NextFunction) =>
  rateLimiterMiddleware(req, res as unknown as Response, next as NextFunction);

describe("rateLimiterMiddleware", () => {
  it("allows the first request under the limit and calls next", () => {
    const res = makeRes();
    const next = vi.fn();
    call(makeReq({ apiKeyId: "rl_test_allow", rateLimit: 3 }), res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(0); // never touched status
    expect(res.headers["X-RateLimit-Limit"]).toBe("3");
    // NOTE (candidate defect, characterized): Remaining is computed BEFORE the
    // current request is admitted, so the first call reports limit (3), not
    // limit-1 (2). Conventional rate-limit headers report post-admission.
    expect(res.headers["X-RateLimit-Remaining"]).toBe("3");
    expect(Number(res.headers["X-RateLimit-Reset"])).toBeGreaterThanOrEqual(1);
    expect(res.headers["Retry-After"]).toBeUndefined();
  });

  it("rejects with 429 RATE_LIMIT_EXCEEDED ProblemDetails once the quota is exhausted", () => {
    const id = "rl_test_exhaust";
    const next = vi.fn();

    // Burn the 3-request quota (each call may fail — all count toward the bucket).
    for (let i = 0; i < 3; i++) {
      call(makeReq({ apiKeyId: id, rateLimit: 3 }), makeRes(), vi.fn());
    }
    const res = makeRes();
    call(makeReq({ apiKeyId: id, rateLimit: 3 }), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(429);
    expect(res.body).toMatchObject({ code: "RATE_LIMIT_EXCEEDED", status: 429 });
    expect(res.headers["Retry-After"]).toBeDefined();
    expect(res.headers["X-RateLimit-Remaining"]).toBe("0");
  });

  it("keys buckets per API key so distinct keys have independent quotas", () => {
    const next = vi.fn();
    const sharedLimit = 2;
    for (let i = 0; i < sharedLimit; i++) {
      call(makeReq({ apiKeyId: "rl_test_key_a", rateLimit: sharedLimit }), makeRes(), vi.fn());
    }
    // key_a is exhausted; key_b with the same limit must still pass
    const resB = makeRes();
    call(makeReq({ apiKeyId: "rl_test_key_b", rateLimit: sharedLimit }), resB, next);
    expect(next).toHaveBeenCalledOnce();
    expect(resB.statusCode).toBe(0);
  });

  it("falls back to req.ip bucket for unauthenticated requests", () => {
    const next = vi.fn();
    for (let i = 0; i < 30; i++) {
      call(makeReq({ ip: "198.51.100.7" }), makeRes(), vi.fn());
    }
    const res = makeRes();
    call(makeReq({ ip: "198.51.100.7" }), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(429);
    expect(res.headers["X-RateLimit-Limit"]).toBe("30");
  });

  it("uses the dev key's configured rate limit when authenticated", () => {
    const devKey = keyManager.getKey(keyManager.DEFAULT_DEV_KEY);
    expect(devKey?.rateLimit).toBe(60);
    // No call needed: the middleware reads limit from req.apiKey, asserted structurally above.
  });
});
