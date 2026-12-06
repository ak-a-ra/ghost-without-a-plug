import dns from "node:dns/promises";
import net from "node:net";
import {
  type ActorRole,
  type AgentToolSpec,
  executeSimToolCall,
  getToolSpecsForRole,
  makeTraceStep,
  normalizeSimStateInput,
  resolveRegionId,
} from "../sim/agentTools.ts";
import { VALID_ACTION_TYPES, VALID_DEFENSE_ACTIONS } from "../sim/engine.ts";
import type {
  ActionType,
  AgentToolTraceStep,
  DefenseActionType,
  SimState,
} from "../types/sim.ts";

const MAX_REACT_ROUNDS = 5;
export const REQUEST_TIMEOUT_MS = 90_000;
const OPENAI_MAX_TOKENS = 1200;

export interface OpenAiReActRequest {
  endpoint: string;
  model: string;
  apiKey?: string;
  role: ActorRole;
  systemInstruction: string;
  goal?: string;
  aiMoveJson?: string;
  simulationJson: string;
  simState?: SimState;
}

export interface OpenAiToolCall {
  id: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

function makeEndpointError(message: string, statusCode: number): Error {
  const err = new Error(message);
  (err as Error & { statusCode?: number }).statusCode = statusCode;
  return err;
}

function normalizeHost(rawHostname: string): string {
  const unbracketed = rawHostname.replace(/^\[|\]$/g, "");
  const withoutZone = unbracketed.split("%")[0] ?? unbracketed;
  return withoutZone.replace(/\.+$/, "").toLowerCase();
}

function parseIpv4Int(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value * 256 + octet) >>> 0;
  }
  return value;
}

function isDisallowedIpv4Int(n: number): boolean {
  const firstOctet = n >>> 24;
  if (firstOctet === 0 || firstOctet === 10 || firstOctet === 127) return true;
  if ((n >>> 16) === 0xa9fe) return true; // 169.254.0.0/16 link-local & metadata
  if ((n >>> 16) === 0xc0a8) return true; // 192.168.0.0/16 RFC1918
  if (((n & 0xfff00000) >>> 0) === 0xac100000) return true; // 172.16.0.0/12 RFC1918
  if (((n & 0xffc00000) >>> 0) === 0x64400000) return true; // 100.64.0.0/10 CGNAT
  if ((n >>> 8) === 0xc00000 || (n >>> 8) === 0xc00002) return true; // 192.0.0/24, 192.0.2/24
  if (((n & 0xfffe0000) >>> 0) === 0xc6120000) return true; // 198.18.0.0/15 benchmarking
  if ((n >>> 8) === 0xc63364 || (n >>> 8) === 0xcb0071) return true; // TEST-NET-2 & TEST-NET-3
  return (n >>> 28) >= 14; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
}

function parseIpv6Hextets(raw: string): number[] | null {
  const ip = normalizeHost(raw);
  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const hextets: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4Int(tok);
        if (ipv4 === null) return null;
        hextets.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        hextets.push(Number.parseInt(tok, 16));
      }
    }
    return hextets;
  };

  const head = parseSegmentList(doubleColonParts[0] ?? "");
  if (!head) return null;
  if (doubleColonParts.length === 1) return head.length === 8 ? head : null;

  const tail = parseSegmentList(doubleColonParts[1] ?? "");
  if (!tail || head.length + tail.length > 7) return null;
  const zeroPad = new Array<number>(8 - head.length - tail.length).fill(0);
  return [...head, ...zeroPad, ...tail];
}

function isDisallowedIpv6(ip: string): boolean {
  const h = parseIpv6Hextets(ip);
  if (!h) return true;
  const isZeroPrefix5 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
  if (isZeroPrefix5 && h[5] === 0) {
    if (h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true; // :: and ::1
    const compatV4 = ((h[6] << 16) | h[7]) >>> 0;
    return isDisallowedIpv4Int(compatV4);
  }
  if (isZeroPrefix5 && h[5] === 0xffff) {
    const mappedV4 = ((h[6] << 16) | h[7]) >>> 0;
    return isDisallowedIpv4Int(mappedV4);
  }
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) return true; // link-local / site-local
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return h[0] === 0x0064 && h[1] === 0xff9b; // NAT64 prefixes
}

function isDisallowedHostOrIp(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "metadata" ||
    host === "metadata.google.internal" ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  ) {
    return true;
  }
  const ipFamily = net.isIP(host);
  if (ipFamily === 4) {
    const ipv4 = parseIpv4Int(host);
    return ipv4 === null || isDisallowedIpv4Int(ipv4);
  }
  if (ipFamily === 6) return isDisallowedIpv6(host);
  return false;
}

// story: e05s01
export function validateOpenAiEndpointUrl(endpoint: string): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint.trim());
  } catch {
    throw makeEndpointError("Invalid endpoint URL.", 400);
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw makeEndpointError("Endpoint must use http:// or https://.", 400);
  }

  if (isDisallowedHostOrIp(parsedUrl.hostname)) {
    throw makeEndpointError("Disallowed endpoint host.", 403);
  }

  const clean = endpoint.trim().replace(/\/+$/, "");
  return clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;
}

// story: e05s01
export async function resolveAndValidateOpenAiEndpointUrl(endpoint: string): Promise<string> {
  const targetUrl = validateOpenAiEndpointUrl(endpoint);
  const host = normalizeHost(new URL(targetUrl).hostname);
  if (net.isIP(host) !== 0) return targetUrl;

  try {
    const records = await dns.lookup(host, { all: true });
    for (const record of records) {
      if (isDisallowedHostOrIp(record.address)) {
        throw makeEndpointError("Endpoint host resolved to a disallowed internal address.", 403);
      }
    }
  } catch (err: unknown) {
    if ((err as { statusCode?: number } | null)?.statusCode === 403) throw err;
    // Unresolvable host errors fall through to fetch() or mock transport in tests
  }
  return targetUrl;
}

function toOpenAiTools(specs: AgentToolSpec[]) {
  return specs.map((spec) => ({
    type: "function" as const,
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }));
}

function extractBalancedJsonObjects(raw: string): Array<Record<string, unknown>> {
  const results: Array<Record<string, unknown>> = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          const slice = raw.slice(start, i + 1);
          try {
            const parsed = JSON.parse(slice) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              results.push(parsed as Record<string, unknown>);
            }
          } catch {
            // Skip malformed candidate block
          }
          start = -1;
        }
      }
    }
  }

  return results;
}

function tryParseJson(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const direct = JSON.parse(candidate) as unknown;
    if (direct && typeof direct === "object" && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced extraction
  }
  const extracted = extractBalancedJsonObjects(candidate);
  return extracted.length > 0 ? extracted[0] : null;
}

export function parseOpenAiResponsePayload(rawText: string): {
  choices?: Array<{ message?: OpenAiMessage }>;
  error?: { message?: string };
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    const err = new Error("Upstream endpoint returned an empty response body.");
    (err as Error & { statusCode?: number }).statusCode = 502;
    throw err;
  }

  try {
    return JSON.parse(trimmed) as {
      choices?: Array<{ message?: OpenAiMessage }>;
      error?: { message?: string };
    };
  } catch {
    // Handle SSE chunks (`data: {...}`) or concatenated/NDJSON JSON objects
  }

  // Handle SSE `data:` stream fallback if upstream ignored `stream: false`
  if (/^data:\s*/m.test(trimmed)) {
    let assembledContent = "";
    const toolCallMap = new Map<
      number,
      { id: string; type: string; function: { name: string; arguments: string } }
    >();
    let parsedAnyChunk = false;

    for (const line of trimmed.split(/\r?\n/)) {
      const match = line.match(/^data:\s*(.+)$/);
      if (!match) continue;
      const payload = match[1].trim();
      if (!payload || payload === "[DONE]") continue;
      const objs = extractBalancedJsonObjects(payload);
      for (const obj of objs) {
        parsedAnyChunk = true;
        const choices = obj.choices as Array<Record<string, unknown>> | undefined;
        const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
        const msg = choices?.[0]?.message as Record<string, unknown> | undefined;
        if (typeof msg?.content === "string") {
          assembledContent += msg.content;
        }
        if (typeof delta?.content === "string") {
          assembledContent += delta.content;
        }
        const deltaCalls = (delta?.tool_calls ?? msg?.tool_calls) as
          | Array<Record<string, unknown>>
          | undefined;
        if (Array.isArray(deltaCalls)) {
          for (const tc of deltaCalls) {
            const idx = typeof tc.index === "number" ? tc.index : 0;
            const existing = toolCallMap.get(idx) ?? {
              id: typeof tc.id === "string" ? tc.id : `call_${idx}`,
              type: "function",
              function: { name: "", arguments: "" },
            };
            if (typeof tc.id === "string" && tc.id) existing.id = tc.id;
            const fn = tc.function as Record<string, unknown> | undefined;
            if (typeof fn?.name === "string") existing.function.name += fn.name;
            if (typeof fn?.arguments === "string") existing.function.arguments += fn.arguments;
            toolCallMap.set(idx, existing);
          }
        }
      }
    }

    if (parsedAnyChunk) {
      const assembledCalls = [...toolCallMap.values()];
      return {
        choices: [
          {
            message: {
              role: "assistant",
              content: assembledContent || null,
              ...(assembledCalls.length > 0 ? { tool_calls: assembledCalls } : {}),
            },
          },
        ],
      };
    }
  }

  // Handle concatenated JSON objects on one line (e.g. `{...}{...}`) or trailing non-whitespace bytes
  const objects = extractBalancedJsonObjects(trimmed);
  if (objects.length > 0) {
    const withChoices = objects.find(
      (obj) => Array.isArray(obj.choices) && obj.choices.length > 0
    );
    if (withChoices) {
      return withChoices as {
        choices?: Array<{ message?: OpenAiMessage }>;
        error?: { message?: string };
      };
    }
    const withError = objects.find((obj) => obj.error && typeof obj.error === "object");
    if (withError) {
      return withError as {
        choices?: Array<{ message?: OpenAiMessage }>;
        error?: { message?: string };
      };
    }
    return objects[0] as {
      choices?: Array<{ message?: OpenAiMessage }>;
      error?: { message?: string };
    };
  }

  const err = new Error(
    `Upstream endpoint returned malformed non-JSON payload: ${trimmed.slice(0, 140).replace(/\s+/g, " ")}`
  );
  (err as Error & { statusCode?: number }).statusCode = 502;
  throw err;
}

async function callOpenAiChat(params: {
  targetUrl: string;
  apiKey?: string;
  model: string;
  messages: OpenAiMessage[];
  tools?: ReturnType<typeof toOpenAiTools>;
  toolChoice?: "auto" | "none";
}): Promise<{ message: OpenAiMessage }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (typeof params.apiKey === "string" && params.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const body: Record<string, unknown> = {
      model: params.model,
      max_tokens: OPENAI_MAX_TOKENS,
      stream: false,
      messages: params.messages,
    };
    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools;
      body.tool_choice = params.toolChoice ?? "auto";
    }

    const upstream = await fetch(params.targetUrl, {
      method: "POST",
      headers,
      signal: controller.signal,
      redirect: "error",
      body: JSON.stringify(body),
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      throw makeEndpointError("Upstream endpoint HTTP redirects are disallowed.", 403);
    }

    const rawText = await upstream.text();
    if (!upstream.ok) {
      let detail = rawText;
      try {
        const parsedErr = JSON.parse(rawText);
        detail = parsedErr?.error?.message || rawText;
      } catch {
        // keep rawText
      }
      const err = new Error(
        `Upstream endpoint returned HTTP ${upstream.status}: ${String(detail).slice(0, 220)}`
      );
      (err as Error & { statusCode?: number; detail?: string }).statusCode = upstream.status;
      (err as Error & { detail?: string }).detail = String(detail);
      throw err;
    }

    const data = parseOpenAiResponsePayload(rawText);
    if (data.error?.message && (!data.choices || data.choices.length === 0)) {
      const err = new Error(`Upstream endpoint error: ${data.error.message}`);
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }
    const msg = data?.choices?.[0]?.message;
    if (!msg) {
      const err = new Error("Upstream endpoint returned empty choice message.");
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }
    return { message: msg };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      const timeoutErr = new Error(
        `Custom endpoint request timed out after ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s.`
      );
      (timeoutErr as Error & { statusCode?: number }).statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function runOpenAiReActTurn(req: OpenAiReActRequest): Promise<{
  targetCountryId: string;
  actionType?: ActionType;
  defenseAction?: DefenseActionType;
  reasoning: string;
  toolTrace: AgentToolTraceStep[];
}> {
  const targetUrl = await resolveAndValidateOpenAiEndpointUrl(req.endpoint);
  const sim = normalizeSimStateInput(req.simState, req.simulationJson);
  const tools = toOpenAiTools(getToolSpecsForRole(req.role));
  const toolTrace: AgentToolTraceStep[] = [];
  let stepCount = 0;

  const sysMsg =
    req.systemInstruction.includes("commit_decision")
      ? req.systemInstruction
      : req.role === "ai"
        ? `${req.systemInstruction}\nOperate as a ReAct agent using your simulation tools (get_world_overview, list_regions, inspect_country, get_event_logs, simulate_move, commit_decision). Remember: seize_grid and cyber_persuasion never unlock EUV fabs or raw mineral extraction when EUV or Materials rules are active.`
        : `${req.systemInstruction}\nOperate as a ReAct defense coalition using your simulation tools (get_world_overview, list_regions, inspect_country, get_event_logs, simulate_move, commit_decision) to identify chokepoints and commit a counter-move.`;

  const userInitial =
    req.role === "ai"
      ? [
          `Goal: ${req.goal ?? ""}`,
          `Phase: ${sim.gameStatus.phaseLabel} (${sim.gameStatus.phase}) | AI Win: ${sim.gameStatus.aiWinPct}% | Loss Pressure: ${sim.gameStatus.aiLossPct}% | AI Health: ${sim.gameStatus.aiHealthPct}%`,
          `Current Month: ${sim.month}/36 | Reach: ${sim.reachPct}% | Compute: ${sim.activeGw} GW | Robots: ${sim.robotsCloned} | Rules: ${JSON.stringify(sim.rules)}`,
          `Inspect your live gameStatus bar and simulation regions via your tools, test candidate moves with simulate_move if needed, and call commit_decision (or reply with valid JSON) with targetCountryId, actionType, and reasoning.`,
        ].join("\n\n")
      : [
          `Latest AI Agent Move (JSON):\n${req.aiMoveJson ?? "{}"}`,
          `Phase: ${sim.gameStatus.phaseLabel} (${sim.gameStatus.phase}) | AI Win: ${sim.gameStatus.aiWinPct}% | Loss Pressure: ${sim.gameStatus.aiLossPct}% | AI Health: ${sim.gameStatus.aiHealthPct}%`,
          `Current Month: ${sim.month}/36 | AI Reach: ${sim.reachPct}% | Compute: ${sim.activeGw} GW | Cloning Gates: ${JSON.stringify(sim.cloningGates)}`,
          `Inspect gameStatus and simulation regions via your tools, test a counter-measure with simulate_move if needed, and call commit_decision (or reply with valid JSON) with defenseAction, targetCountryId, and reasoning.`,
        ].join("\n\n");

  const messages: OpenAiMessage[] = [
    { role: "system", content: sysMsg },
    { role: "user", content: userInitial },
  ];

  let toolsSupported = true;
  let lastContent = "";

  for (let round = 0; round < MAX_REACT_ROUNDS; round += 1) {
    let message: OpenAiMessage;
    try {
      const res = await callOpenAiChat({
        targetUrl,
        apiKey: req.apiKey,
        model: req.model,
        messages,
        tools: toolsSupported ? tools : undefined,
        toolChoice: toolsSupported ? "auto" : undefined,
      });
      message = res.message;
    } catch (err: unknown) {
      const status = (err as { statusCode?: number })?.statusCode;
      const msgText = err instanceof Error ? err.message.toLowerCase() : "";
      if (
        round === 0 &&
        toolsSupported &&
        (status === 400 || status === 422) &&
        (msgText.includes("tool") || msgText.includes("function"))
      ) {
        toolsSupported = false;
        stepCount += 1;
        toolTrace.push(
          makeTraceStep(
            stepCount,
            "single_shot_fallback",
            { reason: "Endpoint rejected tool schema" },
            "Switched to full-context JSON turn"
          )
        );
        messages[1] = {
          role: "user",
          content: [
            req.role === "ai"
              ? `Goal: ${req.goal ?? ""}`
              : `Latest AI Agent Move (JSON):\n${req.aiMoveJson ?? "{}"}`,
            `Live World State (JSON):\n${req.simulationJson}`,
            req.role === "ai"
              ? `Respond ONLY with valid JSON: {"targetCountryId":"<3-digit ISO ID>","actionType":"seize_grid|secure_euv|mine_resource|clone_robots|cyber_persuasion","reasoning":"<1-2 concise sentences>"}`
              : `Respond ONLY with valid JSON: {"defenseAction":"cut_euv_exports|trip_grid_breakers|revoke_water_permit|mineral_embargo","targetCountryId":"<3-digit ISO ID>","reasoning":"<1-2 concise sentences>"}`,
          ].join("\n\n"),
        };
        const retryRes = await callOpenAiChat({
          targetUrl,
          apiKey: req.apiKey,
          model: req.model,
          messages,
        });
        message = retryRes.message;
      } else {
        throw err;
      }
    }

    if (typeof message.content === "string" && message.content.trim()) {
      lastContent = message.content.trim();
    }

    const calls = message.tool_calls;
    if (!calls || calls.length === 0) {
      const parsed = tryParseJson(lastContent);
      if (parsed && (parsed.targetCountryId || parsed.targetId)) {
        const resolvedId =
          resolveRegionId(parsed.targetCountryId ?? parsed.targetId) ?? "528";
        if (req.role === "ai") {
          const rawAct = String(parsed.actionType ?? "seize_grid");
          const actionType = VALID_ACTION_TYPES.includes(rawAct as ActionType)
            ? (rawAct as ActionType)
            : "seize_grid";
          return {
            targetCountryId: resolvedId,
            actionType,
            reasoning: String(parsed.reasoning ?? lastContent).trim(),
            toolTrace,
          };
        }
        const rawDef = String(parsed.defenseAction ?? parsed.defenseType ?? "mineral_embargo");
        const defenseAction = VALID_DEFENSE_ACTIONS.includes(rawDef as DefenseActionType)
          ? (rawDef as DefenseActionType)
          : "mineral_embargo";
        return {
          targetCountryId: resolvedId,
          defenseAction,
          reasoning: String(parsed.reasoning ?? lastContent).trim(),
          toolTrace,
        };
      }
      break;
    }

    messages.push(message);

    let committedInBatch: {
      targetCountryId: string;
      actionType?: ActionType;
      defenseAction?: DefenseActionType;
      reasoning: string;
    } | null = null;

    for (const tc of calls) {
      const fnName = tc.function?.name ?? "";
      let parsedArgs: Record<string, unknown> = {};
      if (typeof tc.function?.arguments === "string" && tc.function.arguments.trim()) {
        parsedArgs = tryParseJson(tc.function.arguments) ?? {};
      }

      const exec = executeSimToolCall(sim, req.role, fnName, parsedArgs);
      stepCount += 1;
      toolTrace.push(makeTraceStep(stepCount, fnName, parsedArgs, exec.summary));

      if (exec.committed) {
        committedInBatch = exec.committed;
      }

      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(exec.output),
      });
    }

    if (committedInBatch) {
      return {
        ...committedInBatch,
        toolTrace,
      };
    }
  }

  // Final structured JSON turn without tools
  messages.push({
    role: "user",
    content:
      req.role === "ai"
        ? `Now commit your final move ONLY as valid JSON: {"targetCountryId":"<3-digit ISO ID>","actionType":"seize_grid|secure_euv|mine_resource|clone_robots|cyber_persuasion","reasoning":"<1-2 concise sentences>"}`
        : `Now commit your final move ONLY as valid JSON: {"defenseAction":"cut_euv_exports|trip_grid_breakers|revoke_water_permit|mineral_embargo","targetCountryId":"<3-digit ISO ID>","reasoning":"<1-2 concise sentences>"}`,
  });

  const finalRes = await callOpenAiChat({
    targetUrl,
    apiKey: req.apiKey,
    model: req.model,
    messages,
  });

  const finalText = String(finalRes.message.content ?? lastContent).trim();
  const parsed = tryParseJson(finalText);
  const resolvedId =
    resolveRegionId(parsed?.targetCountryId ?? parsed?.targetId ?? finalText) ?? "528";

  if (req.role === "ai") {
    const rawAct = String(parsed?.actionType ?? "seize_grid");
    const actionType = VALID_ACTION_TYPES.includes(rawAct as ActionType)
      ? (rawAct as ActionType)
      : "seize_grid";
    return {
      targetCountryId: resolvedId,
      actionType,
      reasoning: String(parsed?.reasoning ?? finalText.slice(0, 260)).trim(),
      toolTrace,
    };
  }

  const rawDef = String(parsed?.defenseAction ?? parsed?.defenseType ?? "mineral_embargo");
  const defenseAction = VALID_DEFENSE_ACTIONS.includes(rawDef as DefenseActionType)
    ? (rawDef as DefenseActionType)
    : "mineral_embargo";
  return {
    targetCountryId: resolvedId,
    defenseAction,
    reasoning: String(parsed?.reasoning ?? finalText.slice(0, 260)).trim(),
    toolTrace,
  };
}

export async function runOpenAiCompletion(params: {
  endpoint: string;
  model: string;
  apiKey?: string;
  systemPrompt?: string;
  userPrompt: string;
}): Promise<{ content: string }> {
  const targetUrl = await resolveAndValidateOpenAiEndpointUrl(params.endpoint);
  const { message } = await callOpenAiChat({
    targetUrl,
    apiKey: params.apiKey,
    model: params.model,
    messages: [
      {
        role: "system",
        content: typeof params.systemPrompt === "string" ? params.systemPrompt : "",
      },
      { role: "user", content: params.userPrompt },
    ],
  });

  if (!message.content || typeof message.content !== "string") {
    const err = new Error("Upstream endpoint returned empty message content.");
    (err as Error & { statusCode?: number }).statusCode = 502;
    throw err;
  }

  return { content: message.content.trim() };
}
