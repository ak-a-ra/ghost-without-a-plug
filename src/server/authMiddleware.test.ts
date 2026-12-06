import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
// Response used only in cast helper below
import { keyManager, requireBearerAuth } from "./authMiddleware.ts";

interface MockRes {
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
  setHeader(name: string, value: string): void;
  status(code: number): unknown;
  json(payload: unknown): unknown;
}

function mockRes(): MockRes {
  const res = {
    headers: {} as Record<string, string>,
    statusCode: 0,
    body: null as unknown,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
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

const req = (authorization?: string) =>
  ({ headers: authorization ? { authorization } : {}, originalUrl: "/test" }) as unknown as Request;

const next: NextFunction = vi.fn();

describe("keyManager", () => {
  it("mints an active key that validates, lists masked, and revokes", () => {
    const { rawKey } = keyManager.mintKey("test client", 45);

    expect(rawKey).toMatch(/^lb_live_/);
    expect(keyManager.getKey(rawKey)?.name).toBe("test client");
    expect(keyManager.getKey(rawKey)?.rateLimit).toBe(45);

    // listing never exposes the plaintext key
    const listed = keyManager.listKeys().find((k) => k.id !== "key_dev_default");
    expect(listed?.key).not.toBe(rawKey);
    expect(listed?.key).toContain("••••••••");

    expect(keyManager.revokeKey(rawKey)).toBe(true);
    expect(keyManager.getKey(rawKey)).toBeNull();
  });

  it("clamps rate limit into the 5..300 range", () => {
    expect(keyManager.mintKey("low", 1).record.rateLimit).toBe(5);
    expect(keyManager.mintKey("high", 999).record.rateLimit).toBe(300);
  });

  it("rejects a revoked key", () => {
    const { record } = keyManager.mintKey("doomed");
    keyManager.revokeKey(record.id);
    expect(keyManager.getKey(record.key)).toBeNull();
  });

  it("revokeKey on the default dev key resets its counters but keeps it active", () => {
    // The dev key has usage recorded on it by other tests; revoking must NOT
    // deactivate it — it is re-initialized, not deleted.
    expect(keyManager.revokeKey(keyManager.DEFAULT_DEV_KEY)).toBe(true);
    const res = mockRes();
    const testReq = req(`Bearer ${keyManager.DEFAULT_DEV_KEY}`);
    let called = false;
    requireBearerAuth(testReq, res as unknown as Response, (() => {
      called = true;
    }) as NextFunction);
    expect(called).toBe(true); // still an accepted key
    expect(testReq.apiKey?.id).toBe("key_dev_default");
    expect(res.statusCode).toBe(0); // no 4xx written
  });

  it("revokeKey returns false for an unknown key", () => {
    expect(keyManager.revokeKey("lb_live_never_minted")).toBe(false);
    expect(keyManager.revokeKey("totally-unknown-id")).toBe(false);
  });
});

describe("requireBearerAuth", () => {
  beforeEach(() => {
    vi.mocked(next).mockClear();
  });

  it("rejects a missing Authorization header with 401 MISSING_TOKEN ProblemDetails", () => {
    const res = mockRes();
    requireBearerAuth(req(), res as unknown as Response, next);

    expect(res.statusCode).toBe(401);
    expect(res.headers["Content-Type"]).toBe("application/problem+json");
    expect(res.body).toMatchObject({ code: "MISSING_TOKEN", status: 401 });
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a non-Bearer header with 401", () => {
    const res = mockRes();
    requireBearerAuth(req("Basic dXNlcjpwYXNz"), res as unknown as Response, next);
    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects an unknown key with 403 INVALID_API_KEY ProblemDetails", () => {
    const res = mockRes();
    requireBearerAuth(req("Bearer lb_live_not_a_real_key"), res as unknown as Response, next);

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ code: "INVALID_API_KEY", status: 403 });
    expect(next).not.toHaveBeenCalled();
  });

  it("accepts the default dev key, attaches the record to req, and calls next", () => {
    const res = mockRes();
    const testReq = req(`Bearer ${keyManager.DEFAULT_DEV_KEY}`);
    let called = false;
    requireBearerAuth(testReq, res as unknown as Response, (() => {
      called = true;
    }) as NextFunction);

    // middleware mutates req in place; next() is called with no args
    expect(called).toBe(true);
    expect(testReq.apiKey?.id).toBe("key_dev_default");
  });

  it("accepts a freshly minted key, attaches its record, and calls next", () => {
    const { rawKey } = keyManager.mintKey("integration client");
    const res = mockRes();
    const testReq = req(`Bearer ${rawKey}`);
    let called = false;
    requireBearerAuth(testReq, res as unknown as Response, (() => {
      called = true;
    }) as NextFunction);

    expect(called).toBe(true);
    expect(testReq.apiKey?.name).toBe("integration client");
  });
});
