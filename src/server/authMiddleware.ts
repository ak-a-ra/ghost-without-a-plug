import { randomBytes, randomUUID } from "crypto";
import type { NextFunction, Request, Response } from "express";
import type { ApiKeyRecord } from "../api/contracts.ts";
import { sendProblem } from "./problemDetails.ts";

// Augment Express Request interface with authenticated API key
declare global {
  namespace Express {
    interface Request {
      apiKey?: ApiKeyRecord;
    }
  }
}

const FALLBACK_DEV_KEY = "lb_live_dev_session_master_005";

export function hasCustomDevKey(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.AUTH_DEV_KEY?.trim());
}

export function resolveDevKey(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AUTH_DEV_KEY?.trim();
  return configured ? configured : FALLBACK_DEV_KEY;
}

function maskKey(rawKey: string): string {
  if (rawKey.length >= 12) {
    return `${rawKey.slice(0, 8)}••••••••${rawKey.slice(-3)}`;
  }
  return "••••••••";
}

class KeyManager {
  private keys = new Map<string, ApiKeyRecord>();
  public readonly DEFAULT_DEV_KEY: string;
  public readonly isCustomDevKey: boolean;

  constructor(devKey = resolveDevKey(), isCustom = hasCustomDevKey()) {
    this.DEFAULT_DEV_KEY = devKey;
    this.isCustomDevKey = isCustom;
    // Seed standard development key for web preview
    this.keys.set(this.DEFAULT_DEV_KEY, {
      id: "key_dev_default",
      name: "Web Preview Client",
      key: this.DEFAULT_DEV_KEY,
      maskedKey: maskKey(this.DEFAULT_DEV_KEY),
      createdAt: new Date().toISOString(),
      rateLimit: 60,
      totalCalls: 0,
      active: true,
    });
  }

  public mintKey(name: string, rateLimit = 30): { record: ApiKeyRecord; rawKey: string } {
    const rawKey = `lb_live_${randomBytes(18).toString("base64url")}`;
    const id = `key_${randomUUID().slice(0, 8)}`;
    const maskedKey = `${rawKey.slice(0, 10)}••••••••${rawKey.slice(-4)}`;

    const record: ApiKeyRecord = {
      id,
      name: name.trim() || `API Client ${id}`,
      key: rawKey,
      maskedKey,
      createdAt: new Date().toISOString(),
      rateLimit: Math.max(5, Math.min(300, rateLimit)),
      totalCalls: 0,
      active: true,
    };

    this.keys.set(rawKey, record);
    return { record, rawKey };
  }

  public getKey(keyString: string): ApiKeyRecord | null {
    const rec = this.keys.get(keyString);
    if (!rec || !rec.active) return null;
    return rec;
  }

  public listKeys(): ApiKeyRecord[] {
    return Array.from(this.keys.values()).map((k) => ({
      ...k,
      key: k.maskedKey, // do not expose full plaintext key in listing
    }));
  }

  public revokeKey(idOrKey: string): boolean {
    for (const [rawKey, record] of this.keys.entries()) {
      if (record.id === idOrKey || rawKey === idOrKey) {
        if (rawKey === this.DEFAULT_DEV_KEY) {
          // Dev key cannot be deleted, but can be reset
          record.totalCalls = 0;
          return true;
        }
        record.active = false;
        this.keys.delete(rawKey);
        return true;
      }
    }
    return false;
  }

  public recordUsage(keyString: string) {
    const rec = this.keys.get(keyString);
    if (rec) {
      rec.totalCalls += 1;
      rec.lastUsedAt = new Date().toISOString();
    }
  }
}

export const keyManager = new KeyManager();

export function requireBearerAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return sendProblem(res, {
      status: 401,
      code: "MISSING_TOKEN",
      title: "Unauthorized: Missing Bearer Token",
      detail:
        "An 'Authorization: Bearer <token>' header is required. Include your API key or the default dev key.",
      instance: req.originalUrl,
    });
  }

  const token = authHeader.slice(7).trim();
  const keyRecord = keyManager.getKey(token);

  if (!keyRecord) {
    return sendProblem(res, {
      status: 403,
      code: "INVALID_API_KEY",
      title: "Forbidden: Invalid or Revoked API Key",
      detail: "The provided API key is either expired, invalid, or has been revoked.",
      instance: req.originalUrl,
    });
  }

  keyManager.recordUsage(token);
  req.apiKey = keyRecord;
  next();
}
