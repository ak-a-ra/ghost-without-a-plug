import { Router, type Response } from "express";
import { keyManager, requireBearerAuth } from "./authMiddleware.ts";
import { rateLimiterMiddleware } from "./rateLimiter.ts";
import { sendProblem } from "./problemDetails.ts";
import { sessionStore } from "./sessionStore.ts";
import { getOpenApiSpec } from "./openApiSpec.ts";
import {
  isGeminiConfigured,
  runGeminiAgentTurn,
  runGeminiDefenseTurn,
  type ThinkingMode,
} from "./geminiService.ts";
import {
  runOpenAiCompletion,
  runOpenAiReActTurn,
} from "./openaiService.ts";
import {
  VALID_ACTION_TYPES,
  VALID_DEFENSE_ACTIONS,
} from "../sim/engine.ts";
import {
  isValidSimRegionId,
  resolveRegionId,
} from "../sim/agentTools.ts";
import type {
  ApiErrorCode,
  CreateSessionRequest,
  ExecuteActionRequest,
  MintApiKeyRequest,
  ProblemDetails,
  ResetSessionRequest,
  TickSessionRequest,
} from "../api/contracts.ts";

export const v1Router = Router();

// 1. Public OpenAPI & Discovery Endpoints
// story: e05s01
v1Router.get("/meta", (_req, res) => {
  res.json({
    name: "Logic Breach 005 Simulation API",
    version: "1.0.0",
    docs: "/api/v1/openapi.json",
    ...(keyManager.isCustomDevKey ? {} : { defaultDevKey: keyManager.DEFAULT_DEV_KEY }),
    status: "healthy",
    timestamp: new Date().toISOString(),
  });
});

v1Router.get("/openapi.json", (_req, res) => {
  res.json(getOpenApiSpec());
});

// Protect all following endpoints with Bearer auth and per-key rate limiting
v1Router.use(requireBearerAuth);
v1Router.use(rateLimiterMiddleware);

// 2. Admin API Key Management
v1Router.get("/admin/keys", (_req, res) => {
  res.json({ keys: keyManager.listKeys() });
});

v1Router.post("/admin/keys", (req, res) => {
  const { name, rateLimit } = (req.body || {}) as MintApiKeyRequest;
  if (!name || typeof name !== "string" || !name.trim()) {
    return sendProblem(res, {
      status: 400,
      code: "INVALID_PAYLOAD",
      title: "Missing Name",
      detail: "Field 'name' is required when minting an API key.",
      instance: req.originalUrl,
      invalidParams: [{ name: "name", reason: "Must be a non-empty string" }],
    });
  }

  const { record, rawKey } = keyManager.mintKey(name, rateLimit);
  res.status(201).json({
    keyRecord: record,
    plainTextKey: rawKey,
    note: "Store this token securely; raw key will not be shown again in full.",
  });
});

v1Router.delete("/admin/keys/:id", (req, res) => {
  const id = req.params.id;
  const revoked = keyManager.revokeKey(id);
  if (!revoked) {
    return sendProblem(res, {
      status: 404,
      code: "INVALID_API_KEY",
      title: "Key Not Found",
      detail: `API key with ID or prefix '${id}' does not exist.`,
      instance: req.originalUrl,
    });
  }
  res.status(204).send();
});

// 3. Simulation Sessions
v1Router.get("/sim/sessions", (_req, res) => {
  res.json({ sessions: sessionStore.listSessions() });
});

v1Router.post("/sim/sessions", (req, res) => {
  const { name, base, rules } = (req.body || {}) as CreateSessionRequest;

  if (base && base !== "both" && base !== "us" && base !== "cn") {
    return sendProblem(res, {
      status: 400,
      code: "INVALID_PAYLOAD",
      title: "Invalid Base Identifier",
      detail: "Field 'base' must be one of: 'both', 'us', 'cn'.",
      instance: req.originalUrl,
      invalidParams: [{ name: "base", reason: "Must be 'both', 'us', or 'cn'" }],
    });
  }

  const session = sessionStore.createSession({ name, base, rules });
  res.status(201).json({
    sessionId: session.id,
    name: session.name,
    createdAt: session.createdAt,
    state: session.state,
  });
});

v1Router.get("/sim/sessions/:id", (req, res) => {
  const session = sessionStore.getSession(req.params.id);
  if (!session) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${req.params.id}' was not found or has expired.`,
      instance: req.originalUrl,
    });
  }
  res.json({
    sessionId: session.id,
    name: session.name,
    createdAt: session.createdAt,
    lastAccessedAt: session.lastAccessedAt,
    state: session.state,
  });
});

v1Router.delete("/sim/sessions/:id", (req, res) => {
  const id = req.params.id;
  const deleted = sessionStore.deleteSession(id);
  if (!deleted) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${id}' was not found.`,
      instance: req.originalUrl,
    });
  }
  res.status(204).send();
});

// 4. Action Execution
v1Router.post("/sim/sessions/:id/actions", (req, res) => {
  const sessionId = req.params.id;
  const session = sessionStore.getSession(sessionId);
  if (!session) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${sessionId}' was not found.`,
      instance: req.originalUrl,
    });
  }

  const { role, action, targetRegion, agentTrace, idempotencyKey } =
    (req.body || {}) as ExecuteActionRequest;

  if (role !== "ai" && role !== "defense") {
    return sendProblem(res, {
      status: 400,
      code: "INVALID_PAYLOAD",
      title: "Invalid Role",
      detail: "Field 'role' must be either 'ai' or 'defense'.",
      instance: req.originalUrl,
      invalidParams: [{ name: "role", reason: "Must be 'ai' or 'defense'" }],
    });
  }

  const isDefense = role === "defense";
  const isValidAction = isDefense
    ? VALID_DEFENSE_ACTIONS.includes(action as any)
    : VALID_ACTION_TYPES.includes(action as any);

  if (!action || !isValidAction) {
    const validList = isDefense ? VALID_DEFENSE_ACTIONS.join(", ") : VALID_ACTION_TYPES.join(", ");
    return sendProblem(res, {
      status: 400,
      code: "INVALID_ACTION",
      title: "Invalid Action",
      detail: `Action '${action}' is invalid for role '${role}'. Expected one of: ${validList}`,
      instance: req.originalUrl,
      invalidParams: [{ name: "action", reason: "Unsupported action identifier" }],
    });
  }

  const resolvedRegion = resolveRegionId(targetRegion);
  if (!resolvedRegion || !isValidSimRegionId(resolvedRegion)) {
    return sendProblem(res, {
      status: 400,
      code: "INVALID_REGION",
      title: "Invalid Region Target",
      detail: `Target region identifier '${targetRegion}' could not be resolved to a valid simulation territory.`,
      instance: req.originalUrl,
      invalidParams: [
        {
          name: "targetRegion",
          reason: "Unknown region name or UN M49 numeric code",
        },
      ],
    });
  }

  try {
    const result = sessionStore.executeAction(sessionId, {
      role,
      action,
      targetRegion: resolvedRegion,
      agentTrace,
      idempotencyKey,
    });

    // story: e05s02
    const isRecordedTurn = result.outcome === "blocked" || result.mutated === true;
    if (!result.success && !isRecordedTurn) {
      return sendProblem(res, {
        status: 409,
        code: "RULE_CONFLICT",
        title: "Simulation Constraint Violated",
        detail: result.message,
        instance: req.originalUrl,
      });
    }

    const outcome = result.outcome ?? (result.success ? "succeeded" : "blocked");
    res.json({
      sessionId,
      success: result.success,
      outcome,
      message: result.message,
      turnIndex: session.turnHistory.length,
      month: session.state.month,
      actionTaken: {
        role,
        action,
        targetRegion: resolvedRegion,
      },
      state: result.state,
      auditEntry: result.auditEntry,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Action failed";
    return sendProblem(res, {
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      title: "Action Execution Error",
      detail: msg,
      instance: req.originalUrl,
    });
  }
});

// 5. Month Advance / Tick
v1Router.post("/sim/sessions/:id/tick", (req, res) => {
  const sessionId = req.params.id;
  const session = sessionStore.getSession(sessionId);
  if (!session) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${sessionId}' was not found.`,
      instance: req.originalUrl,
    });
  }

  const { months } = (req.body || {}) as TickSessionRequest;
  const monthsToAdvance = typeof months === "number" ? months : 1;

  if (monthsToAdvance < 1 || monthsToAdvance > 12) {
    return sendProblem(res, {
      status: 400,
      code: "INVALID_PAYLOAD",
      title: "Invalid Advance Months",
      detail: "Field 'months' must be an integer between 1 and 12.",
      instance: req.originalUrl,
      invalidParams: [{ name: "months", reason: "Must be 1 <= months <= 12" }],
    });
  }

  try {
    const tickResult = sessionStore.tickSession(sessionId, monthsToAdvance);
    res.json({
      sessionId,
      month: tickResult.month,
      advancedMonths: tickResult.advancedMonths,
      state: tickResult.state,
      summary: tickResult.summary,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Tick computation failed";
    return sendProblem(res, {
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      title: "Simulation Tick Error",
      detail: msg,
      instance: req.originalUrl,
    });
  }
});

// 6. Reset Session
v1Router.post("/sim/sessions/:id/reset", (req, res) => {
  const sessionId = req.params.id;
  const session = sessionStore.getSession(sessionId);
  if (!session) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${sessionId}' was not found.`,
      instance: req.originalUrl,
    });
  }

  const options = (req.body || {}) as ResetSessionRequest;
  const resetSession = sessionStore.resetSession(sessionId, options);

  res.json({
    sessionId: resetSession.id,
    name: resetSession.name,
    message: "Simulation session reset to Month 0.",
    state: resetSession.state,
  });
});

// 7. Audit Logs
v1Router.get("/sim/sessions/:id/logs", (req, res) => {
  const session = sessionStore.getSession(req.params.id);
  if (!session) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${req.params.id}' was not found.`,
      instance: req.originalUrl,
    });
  }

  const limitQuery = Number(req.query.limit) || 100;
  const sinceMonthQuery = Number(req.query.sinceMonth) || 0;

  let logs = session.turnHistory.filter((entry) => entry.m >= sinceMonthQuery);
  if (limitQuery > 0) {
    logs = logs.slice(-limitQuery);
  }

  res.json({
    sessionId: session.id,
    totalLogs: session.turnHistory.length,
    returnedCount: logs.length,
    logs,
  });
});

// 8. Session AI Configuration & Prompts
v1Router.get("/sim/sessions/:id/config", (req, res) => {
  const cfg = sessionStore.getSessionConfig(req.params.id);
  if (!cfg) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${req.params.id}' was not found.`,
      instance: req.originalUrl,
    });
  }
  res.json({
    sessionId: req.params.id,
    config: cfg,
  });
});

v1Router.put("/sim/sessions/:id/config", (req, res) => {
  const sessionId = req.params.id;
  const patch = req.body || {};
  const updated = sessionStore.updateSessionConfig(sessionId, patch);
  if (!updated) {
    return sendProblem(res, {
      status: 404,
      code: "SESSION_NOT_FOUND",
      title: "Session Not Found",
      detail: `Simulation session '${sessionId}' was not found.`,
      instance: req.originalUrl,
    });
  }
  res.json({
    sessionId,
    config: updated,
    message: "Session AI configuration updated successfully.",
  });
});

function parseThinkingMode(value: unknown): ThinkingMode | undefined {
  return value === "none" || value === "low" || value === "mid" || value === "high"
    ? value
    : undefined;
}

function sendAiServiceError(
  res: Response,
  instance: string,
  err: unknown,
  defaultStatus: number,
  fallbackMessage: string
) {
  const pb = (err as { problemDetails?: ProblemDetails } | null)?.problemDetails;
  if (pb && typeof pb === "object" && typeof pb.status === "number") {
    return res
      .status(pb.status)
      .setHeader("Content-Type", "application/problem+json")
      .json({
        ...pb,
        instance,
        timestamp: pb.timestamp ?? new Date().toISOString(),
      });
  }

  const rawStatus = (err as { statusCode?: number; status?: number } | null)?.statusCode ??
    (err as { status?: number } | null)?.status;
  const status =
    typeof rawStatus === "number" && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : defaultStatus;
  const detail = err instanceof Error ? err.message : fallbackMessage;
  const code: ApiErrorCode =
    status === 400
      ? "INVALID_PAYLOAD"
      : status === 503
        ? "SERVICE_UNAVAILABLE"
        : "INTERNAL_SERVER_ERROR";

  return sendProblem(res, {
    status,
    code,
    title:
      status === 400
        ? "Invalid Request"
        : status === 403
          ? "Forbidden Endpoint"
          : status === 503
            ? "Service Unavailable"
            : status === 504
              ? "Upstream Timeout"
              : "AI Proxy Error",
    detail,
    instance,
  });
}

// 9. Protected AI Proxy Endpoints (Bearer auth + rate limiter applied above)
v1Router.get("/ai/status", (_req, res) => {
  res.json({ geminiConfigured: isGeminiConfigured() });
});

v1Router.post("/ai/gemini/turn", async (req, res) => {
  try {
    const { model, thinkingMode, systemInstruction, goal, simulationJson, simState } =
      req.body ?? {};
    if (typeof systemInstruction !== "string" || typeof simulationJson !== "string") {
      return sendProblem(res, {
        status: 400,
        code: "INVALID_PAYLOAD",
        title: "Invalid Gemini Turn Payload",
        detail: "Fields 'systemInstruction' and 'simulationJson' must be strings.",
        instance: req.originalUrl,
        invalidParams: [
          ...(typeof systemInstruction !== "string"
            ? [{ name: "systemInstruction", reason: "Must be a string" }]
            : []),
          ...(typeof simulationJson !== "string"
            ? [{ name: "simulationJson", reason: "Must be a string" }]
            : []),
        ],
      });
    }

    const decision = await runGeminiAgentTurn({
      model: typeof model === "string" ? model : undefined,
      thinkingMode: parseThinkingMode(thinkingMode),
      systemInstruction,
      goal: typeof goal === "string" ? goal : "",
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    return sendAiServiceError(
      res,
      req.originalUrl,
      err,
      500,
      "Gemini agent turn failed."
    );
  }
});

v1Router.post("/ai/gemini/defense", async (req, res) => {
  try {
    const { model, thinkingMode, defenseInstruction, aiMoveJson, simulationJson, simState } =
      req.body ?? {};
    if (
      typeof defenseInstruction !== "string" ||
      typeof aiMoveJson !== "string" ||
      typeof simulationJson !== "string"
    ) {
      return sendProblem(res, {
        status: 400,
        code: "INVALID_PAYLOAD",
        title: "Invalid Gemini Defense Payload",
        detail: "Fields 'defenseInstruction', 'aiMoveJson', and 'simulationJson' must be strings.",
        instance: req.originalUrl,
      });
    }

    const decision = await runGeminiDefenseTurn({
      model: typeof model === "string" ? model : undefined,
      thinkingMode: parseThinkingMode(thinkingMode),
      defenseInstruction,
      aiMoveJson,
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    return sendAiServiceError(
      res,
      req.originalUrl,
      err,
      500,
      "Gemini defense turn failed."
    );
  }
});

v1Router.post("/ai/openai/turn", async (req, res) => {
  try {
    const { endpoint, model, apiKey, systemInstruction, goal, simulationJson, simState } =
      req.body ?? {};
    if (
      typeof endpoint !== "string" ||
      typeof model !== "string" ||
      typeof systemInstruction !== "string" ||
      typeof simulationJson !== "string"
    ) {
      return sendProblem(res, {
        status: 400,
        code: "INVALID_PAYLOAD",
        title: "Invalid OpenAI Turn Payload",
        detail: "Missing endpoint, model, systemInstruction, or simulationJson.",
        instance: req.originalUrl,
      });
    }

    const decision = await runOpenAiReActTurn({
      endpoint,
      model,
      apiKey: typeof apiKey === "string" ? apiKey : undefined,
      role: "ai",
      systemInstruction,
      goal: typeof goal === "string" ? goal : "",
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    return sendAiServiceError(
      res,
      req.originalUrl,
      err,
      502,
      "OpenAI ReAct turn failed."
    );
  }
});

v1Router.post("/ai/openai/defense", async (req, res) => {
  try {
    const { endpoint, model, apiKey, defenseInstruction, aiMoveJson, simulationJson, simState } =
      req.body ?? {};
    if (
      typeof endpoint !== "string" ||
      typeof model !== "string" ||
      typeof defenseInstruction !== "string" ||
      typeof aiMoveJson !== "string" ||
      typeof simulationJson !== "string"
    ) {
      return sendProblem(res, {
        status: 400,
        code: "INVALID_PAYLOAD",
        title: "Invalid OpenAI Defense Payload",
        detail: "Missing defense request parameters.",
        instance: req.originalUrl,
      });
    }

    const decision = await runOpenAiReActTurn({
      endpoint,
      model,
      apiKey: typeof apiKey === "string" ? apiKey : undefined,
      role: "defense",
      systemInstruction: defenseInstruction,
      aiMoveJson,
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    return sendAiServiceError(
      res,
      req.originalUrl,
      err,
      502,
      "OpenAI Defense ReAct turn failed."
    );
  }
});

v1Router.post("/ai/openai", async (req, res) => {
  try {
    const { endpoint, model, apiKey, systemPrompt, userPrompt } = req.body ?? {};
    if (typeof endpoint !== "string" || typeof model !== "string" || typeof userPrompt !== "string") {
      return sendProblem(res, {
        status: 400,
        code: "INVALID_PAYLOAD",
        title: "Invalid OpenAI Prompt Payload",
        detail: "Missing endpoint, model, or userPrompt.",
        instance: req.originalUrl,
      });
    }

    const result = await runOpenAiCompletion({
      endpoint,
      model,
      apiKey: typeof apiKey === "string" ? apiKey : undefined,
      systemPrompt: typeof systemPrompt === "string" ? systemPrompt : undefined,
      userPrompt,
    });
    return res.json(result);
  } catch (err: unknown) {
    return sendAiServiceError(
      res,
      req.originalUrl,
      err,
      502,
      "Failed to reach custom OpenAI-compatible endpoint."
    );
  }
});

