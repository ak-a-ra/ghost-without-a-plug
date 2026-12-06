import type {
  ActionType,
  AgentSettingsConfig,
  AgentToolTraceStep,
  BaseId,
  DefenseActionType,
  RulesConfig,
  SimLogEntry,
  SimState,
} from "../types/sim.ts";

/**
 * RFC 9457 Problem Details Error Contract
 * Standardized machine-readable error format across all /api/v1 endpoints.
 */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code?: string;
  invalidParams?: Array<{ name: string; reason: string }>;
  timestamp?: string;
}

export type ApiErrorCode =
  | "INVALID_PAYLOAD"
  | "MISSING_TOKEN"
  | "INVALID_API_KEY"
  | "RATE_LIMIT_EXCEEDED"
  | "SESSION_NOT_FOUND"
  | "SESSION_EXPIRED"
  | "RULE_CONFLICT"
  | "INVALID_REGION"
  | "INVALID_ACTION"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_SERVER_ERROR";

export interface ApiKeyRecord {
  id: string;
  name: string;
  key: string;
  maskedKey: string;
  createdAt: string;
  lastUsedAt?: string;
  rateLimit: number; // requests allowed per minute
  totalCalls: number;
  active: boolean;
}

export interface CreateSessionRequest {
  base?: BaseId;
  rules?: Partial<RulesConfig>;
  name?: string;
}

export interface CreateSessionResponse {
  sessionId: string;
  name: string;
  createdAt: string;
  state: SimState;
}

export interface SessionSummary {
  sessionId: string;
  name: string;
  createdAt: string;
  lastAccessedAt: string;
  month: number;
  activeGw: number;
  reachPct: number;
  robotsCloned: number;
  controlledRegions: number;
}

export interface ExecuteActionRequest {
  role: "ai" | "defense";
  action: ActionType | DefenseActionType;
  targetRegion: string;
  agentTrace?: AgentToolTraceStep[];
  idempotencyKey?: string;
}

export interface ExecuteActionResponse {
  sessionId: string;
  success: boolean;
  outcome?: "succeeded" | "blocked";
  message: string;
  turnIndex: number;
  month: number;
  actionTaken: {
    role: "ai" | "defense";
    action: ActionType | DefenseActionType;
    targetRegion: string;
  };
  state: SimState;
  auditEntry: SimLogEntry;
}

export interface TickSessionRequest {
  months?: number;
  idempotencyKey?: string;
}

export interface TickSessionResponse {
  sessionId: string;
  month: number;
  advancedMonths: number;
  state: SimState;
  summary: string;
}

export interface ResetSessionRequest {
  base?: BaseId;
  rules?: Partial<RulesConfig>;
}

export interface MintApiKeyRequest {
  name: string;
  rateLimit?: number; // default 30 req/min
}

export interface MintApiKeyResponse {
  keyRecord: ApiKeyRecord;
  plainTextKey: string;
  note: string;
}

export interface ApiRateLimitHeaders {
  limit: number;
  remaining: number;
  resetSec: number;
}

export interface SessionConfigResponse {
  sessionId: string;
  config: AgentSettingsConfig;
  message?: string;
}

export type UpdateSessionConfigRequest = Partial<AgentSettingsConfig>;

