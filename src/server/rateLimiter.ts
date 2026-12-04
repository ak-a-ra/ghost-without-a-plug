import type { NextFunction, Request, Response } from "express";
import { sendProblem } from "./problemDetails.ts";

interface KeyBucket {
  timestamps: number[];
}

const buckets = new Map<string, KeyBucket>();
const WINDOW_MS = 60_000;

export function rateLimiterMiddleware(req: Request, res: Response, next: NextFunction) {
  const keyId = req.apiKey?.id || req.ip || "anonymous";
  const limit = req.apiKey?.rateLimit || 30;
  const now = Date.now();

  let bucket = buckets.get(keyId);
  if (!bucket) {
    bucket = { timestamps: [] };
    buckets.set(keyId, bucket);
  }

  // Purge timestamps older than 60s
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < WINDOW_MS);

  const currentCount = bucket.timestamps.length;
  const remaining = Math.max(0, limit - currentCount);
  const oldest = bucket.timestamps[0] || now;
  const resetSec = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));

  res.setHeader("X-RateLimit-Limit", String(limit));
  res.setHeader("X-RateLimit-Remaining", String(remaining));
  res.setHeader("X-RateLimit-Reset", String(resetSec));

  if (currentCount >= limit) {
    res.setHeader("Retry-After", String(resetSec));
    return sendProblem(res, {
      status: 429,
      code: "RATE_LIMIT_EXCEEDED",
      title: "Rate Limit Exceeded",
      detail: `API key exceeded quota of ${limit} requests per minute. Retry in ${resetSec}s.`,
      instance: req.originalUrl,
    });
  }

  bucket.timestamps.push(now);
  next();
}
