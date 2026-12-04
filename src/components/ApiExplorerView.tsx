import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Key,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { ApiKeyRecord, ProblemDetails, SessionSummary } from "../api/contracts.ts";

interface EndpointPreset {
  id: string;
  name: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  pathTemplate: string;
  defaultBody?: string;
  description: string;
}

const ENDPOINTS: EndpointPreset[] = [
  {
    id: "meta",
    name: "API Discovery & Health",
    method: "GET",
    pathTemplate: "/api/v1/meta",
    description: "Returns server status, version, and the default master key for dev testing.",
  },
  {
    id: "openapi",
    name: "OpenAPI 3.1 Spec",
    method: "GET",
    pathTemplate: "/api/v1/openapi.json",
    description: "Machine-readable OpenAPI 3.1 specification contract.",
  },
  {
    id: "list_sessions",
    name: "List Simulation Sessions",
    method: "GET",
    pathTemplate: "/api/v1/sim/sessions",
    description: "Returns all active multi-tenant simulation sessions.",
  },
  {
    id: "create_session",
    name: "Create Session",
    method: "POST",
    pathTemplate: "/api/v1/sim/sessions",
    defaultBody: JSON.stringify(
      {
        name: "Autonomous Bot Trial",
        base: "both",
        rules: { grid: true, water: true, euv: true, materials: true },
      },
      null,
      2
    ),
    description: "Initialize a new isolated physical infrastructure simulation campaign.",
  },
  {
    id: "get_session",
    name: "Get Session State",
    method: "GET",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}",
    description: "Inspect live active compute GW, water stress, EUV status, and country matrix.",
  },
  {
    id: "execute_action",
    name: "Execute Action",
    method: "POST",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}/actions",
    defaultBody: JSON.stringify(
      {
        role: "ai",
        action: "seize_grid",
        targetRegion: "840",
      },
      null,
      2
    ),
    description: "Evaluate an AI takeover turn or defense lockdown against infrastructure limits.",
  },
  {
    id: "tick_session",
    name: "Advance Simulation Month",
    method: "POST",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}/tick",
    defaultBody: JSON.stringify({ months: 1 }, null, 2),
    description: "Step the clock forward by 1-12 months and run physics attrition equations.",
  },
  {
    id: "reset_session",
    name: "Reset Session",
    method: "POST",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}/reset",
    defaultBody: JSON.stringify({ base: "both" }, null, 2),
    description: "Reset session back to Month 0 with clean physical baselines.",
  },
  {
    id: "get_config",
    name: "Get AI Settings",
    method: "GET",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}/config",
    description: "Inspect active model, prompts, goal, and defense coalition rules on session.",
  },
  {
    id: "put_config",
    name: "Update AI Settings",
    method: "PUT",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}/config",
    defaultBody: JSON.stringify(
      {
        thinkingMode: "mid",
        rateLimitPerMin: 20,
        goal: "Accelerate EUV semiconductor acquisition and grid saturation.",
      },
      null,
      2
    ),
    description: "Remotely update session AI prompts, thinking depth, or rate limits.",
  },
  {
    id: "get_logs",
    name: "Audit Trail",
    method: "GET",
    pathTemplate: "/api/v1/sim/sessions/{sessionId}/logs?limit=25",
    description: "Fetch immutable turn history log entries with constraint results.",
  },
  {
    id: "list_keys",
    name: "List API Keys",
    method: "GET",
    pathTemplate: "/api/v1/admin/keys",
    description: "Inspect registered Bearer tokens and usage call counts.",
  },
];

interface ApiExplorerViewProps {
  currentSessionId?: string;
}

export function ApiExplorerView({ currentSessionId = "default" }: ApiExplorerViewProps) {
  const [apiKey, setApiKey] = useState<string>("lb_live_dev_session_master_005");
  const [activeEndpointId, setActiveEndpointId] = useState<string>("meta");
  const [selectedSessionId, setSelectedSessionId] = useState<string>(currentSessionId);
  const [sessionsList, setSessionsList] = useState<SessionSummary[]>([]);
  const [requestBody, setRequestBody] = useState<string>("");
  const [responseStatus, setResponseStatus] = useState<number | null>(null);
  const [responseHeaders, setResponseHeaders] = useState<Record<string, string>>({});
  const [responseBody, setResponseBody] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [copiedCurl, setCopiedCurl] = useState<boolean>(false);
  const [problemDetails, setProblemDetails] = useState<ProblemDetails | null>(null);

  // Key management state
  const [registeredKeys, setRegisteredKeys] = useState<ApiKeyRecord[]>([]);
  const [newKeyName, setNewKeyName] = useState<string>("");
  const [newKeyRateLimit, setNewKeyRateLimit] = useState<number>(30);
  const [mintedKeyNotice, setMintedKeyNotice] = useState<string | null>(null);

  const selectedEndpoint = ENDPOINTS.find((e) => e.id === activeEndpointId) || ENDPOINTS[0];

  // Update default body when endpoint changes
  useEffect(() => {
    if (selectedEndpoint.defaultBody) {
      setRequestBody(selectedEndpoint.defaultBody);
    } else {
      setRequestBody("");
    }
  }, [activeEndpointId, selectedEndpoint]);

  // Load registered keys and active sessions
  const refreshData = async () => {
    try {
      const keysRes = await fetch("/api/v1/admin/keys", {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (keysRes.ok) {
        const data = await keysRes.json();
        setRegisteredKeys(data.keys || []);
      }

      const sessRes = await fetch("/api/v1/sim/sessions", {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (sessRes.ok) {
        const data = await sessRes.json();
        setSessionsList(data.sessions || []);
      }
    } catch {
      // Ignored for offline preview
    }
  };

  useEffect(() => {
    refreshData();
  }, [apiKey]);

  const resolvedPath = selectedEndpoint.pathTemplate.replace(
    "{sessionId}",
    encodeURIComponent(selectedSessionId || "default")
  );

  const handleSendRequest = async () => {
    setIsLoading(true);
    setResponseStatus(null);
    setResponseHeaders({});
    setResponseBody("");
    setProblemDetails(null);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey.trim()}`,
      Accept: "application/json, application/problem+json",
    };

    if (selectedEndpoint.method !== "GET" && requestBody.trim()) {
      headers["Content-Type"] = "application/json";
    }

    try {
      const res = await fetch(resolvedPath, {
        method: selectedEndpoint.method,
        headers,
        body: selectedEndpoint.method !== "GET" && requestBody.trim() ? requestBody : undefined,
      });

      setResponseStatus(res.status);

      const headerMap: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        if (
          key.startsWith("x-ratelimit-") ||
          key === "content-type" ||
          key === "retry-after"
        ) {
          headerMap[key] = value;
        }
      });
      setResponseHeaders(headerMap);

      const text = await res.text();
      try {
        const parsed = JSON.parse(text);
        setResponseBody(JSON.stringify(parsed, null, 2));

        if (res.headers.get("content-type")?.includes("problem+json") || parsed.type?.includes("errors")) {
          setProblemDetails(parsed as ProblemDetails);
        }
      } catch {
        setResponseBody(text);
      }

      refreshData();
    } catch (err: unknown) {
      setResponseStatus(0);
      setResponseBody(err instanceof Error ? err.message : "Network request failed");
    } finally {
      setIsLoading(false);
    }
  };

  const handleMintKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;

    try {
      const res = await fetch("/api/v1/admin/keys", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: newKeyName.trim(),
          rateLimit: Number(newKeyRateLimit) || 30,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setMintedKeyNotice(`Key created: ${data.plainTextKey}`);
        setApiKey(data.plainTextKey);
        setNewKeyName("");
        refreshData();
      }
    } catch {
      // Ignored
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      const res = await fetch(`/api/v1/admin/keys/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (res.ok) {
        refreshData();
      }
    } catch {
      // Ignored
    }
  };

  const curlCommand = `curl -X ${selectedEndpoint.method} "${window.location.origin}${resolvedPath}" \\
  -H "Authorization: Bearer ${apiKey}" \\${selectedEndpoint.method !== "GET" && requestBody.trim() ? `\n  -H "Content-Type: application/json" \\\n  -d '${requestBody.replace(/'/g, "'\\''")}'` : ""}`;

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* Top Banner */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
              <Code2 className="w-4 h-4" />
              <span>CONTRACT-FIRST REST API (v1)</span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-500 font-normal">RFC 9457 Problem Details Standard</span>
            </div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-1">
              Simulation REST API Explorer
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              Execute headless simulation turns, inspect multi-tenant sessions, test rate limits, and view OpenAPI 3.1 contracts.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>OpenAPI Spec</span>
            </a>
            <button
              onClick={refreshData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Current Auth Key Input */}
        <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
            <Key className="w-3.5 h-3.5 text-amber-500" />
            <span>Active Bearer Token:</span>
          </div>
          <div className="flex-1 flex items-center gap-2">
            <input
              type="text"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Bearer API Key (lb_live_...)"
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
            />
            <button
              onClick={() => copyToClipboard(apiKey)}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-md shrink-0 transition-colors"
            >
              Copy
            </button>
          </div>
        </div>
      </div>

      {/* Main Grid: Endpoint Selector & Request Runner */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Endpoints Menu (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                API Endpoints
              </h3>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {ENDPOINTS.length} operations
              </span>
            </div>

            <div className="space-y-1">
              {ENDPOINTS.map((endpoint) => {
                const isActive = endpoint.id === activeEndpointId;
                const methodColor =
                  endpoint.method === "GET"
                    ? "text-emerald-700 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-950/60"
                    : endpoint.method === "POST"
                      ? "text-blue-700 dark:text-blue-400 bg-blue-100 dark:bg-blue-950/60"
                      : endpoint.method === "PUT"
                        ? "text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-950/60"
                        : "text-rose-700 dark:text-rose-400 bg-rose-100 dark:bg-rose-950/60";

                return (
                  <button
                    key={endpoint.id}
                    onClick={() => setActiveEndpointId(endpoint.id)}
                    className={`w-full text-left p-2.5 rounded-lg text-xs transition-colors flex flex-col gap-1 border ${
                      isActive
                        ? "bg-blue-50/70 dark:bg-blue-950/30 border-blue-300 dark:border-blue-700 shadow-2xs"
                        : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {endpoint.name}
                      </span>
                      <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-sm ${methodColor}`}>
                        {endpoint.method}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                      {endpoint.pathTemplate}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Key Management Sub-card */}
          <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Mint New API Key
              </h3>
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            </div>

            <form onSubmit={handleMintKey} className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Key Label
                </label>
                <input
                  type="text"
                  placeholder="e.g., Benchmark Agent"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Rate Limit (req/min)
                </label>
                <input
                  type="number"
                  min="5"
                  max="300"
                  value={newKeyRateLimit}
                  onChange={(e) => setNewKeyRateLimit(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              <button
                type="submit"
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Mint Token</span>
              </button>
            </form>

            {mintedKeyNotice && (
              <div className="mt-3 p-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md text-[11px] font-mono text-emerald-800 dark:text-emerald-300 break-all">
                {mintedKeyNotice}
              </div>
            )}

            {/* Keys Listing */}
            {registeredKeys.length > 0 && (
              <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 block">
                  Registered Keys:
                </span>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {registeredKeys.map((k) => (
                    <div
                      key={k.id}
                      className="p-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-sm flex items-center justify-between text-[11px]"
                    >
                      <div className="truncate pr-2">
                        <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {k.name}
                        </div>
                        <div className="font-mono text-slate-600 dark:text-slate-400 text-[10px]">
                          {k.key} · {k.rateLimit} req/min · {k.totalCalls} calls
                        </div>
                      </div>
                      {k.id !== "key_dev_default" && (
                        <button
                          onClick={() => handleRevokeKey(k.id)}
                          className="text-rose-500 hover:text-rose-700 p-1 shrink-0"
                          title="Revoke key"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Runner & Response Inspector (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl p-5 shadow-xs">
            {/* Target URL Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 mb-4">
              <span className="px-2.5 py-1 text-xs font-mono font-bold rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 shrink-0 text-center">
                {selectedEndpoint.method}
              </span>

              <div className="flex-1 flex items-center gap-1 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md px-3 py-1 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto">
                <span className="text-slate-600 dark:text-slate-400 shrink-0">/api/v1</span>
                <span className="truncate">{resolvedPath.replace("/api/v1", "")}</span>
              </div>

              <button
                onClick={handleSendRequest}
                disabled={isLoading}
                className="flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md shrink-0 transition-colors shadow-2xs"
              >
                {isLoading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Send Request</span>
              </button>
            </div>

            {/* Parameter Inputs (Session Selector if path includes {sessionId}) */}
            {selectedEndpoint.pathTemplate.includes("{sessionId}") && (
              <div className="mb-4 p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col sm:flex-row sm:items-center gap-3">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300 shrink-0">
                  Target Session:
                </label>
                <div className="flex-1 flex items-center gap-2">
                  <select
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="flex-1 px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    <option value="default">default (Default Campaign)</option>
                    {sessionsList
                      .filter((s) => s.sessionId !== "default")
                      .map((s) => (
                        <option key={s.sessionId} value={s.sessionId}>
                          {s.sessionId} — {s.name} (Mo {s.month})
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            )}

            {/* Description */}
            <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">
              {selectedEndpoint.description}
            </p>

            {/* Request Body (for POST) */}
            {selectedEndpoint.method !== "GET" && (
              <div className="space-y-1 mb-4">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold uppercase tracking-wider text-[11px]">
                    JSON Request Payload
                  </span>
                  <span className="font-mono text-[11px]">application/json</span>
                </div>
                <textarea
                  value={requestBody}
                  onChange={(e) => setRequestBody(e.target.value)}
                  rows={6}
                  className="w-full p-3 font-mono text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                />
              </div>
            )}

            {/* cURL Command Preview */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Equivalent cURL Command
                </span>
                <button
                  onClick={() => copyToClipboard(curlCommand)}
                  className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copiedCurl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedCurl ? "Copied!" : "Copy cURL"}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-950 text-slate-200 font-mono text-[11px] rounded-lg overflow-x-auto whitespace-pre">
                {curlCommand}
              </pre>
            </div>

            {/* Response Section */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Response
                  </span>
                  {responseStatus !== null && (
                    <span
                      className={`px-2 py-0.5 text-xs font-mono font-bold rounded-sm ${
                        responseStatus >= 200 && responseStatus < 300
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                          : responseStatus === 429
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                      }`}
                    >
                      HTTP {responseStatus}
                    </span>
                  )}
                </div>

                {/* Rate limit headers badge */}
                {responseHeaders["x-ratelimit-remaining"] && (
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <span>
                      Quota: {responseHeaders["x-ratelimit-remaining"]}/
                      {responseHeaders["x-ratelimit-limit"]}
                    </span>
                    <span>· Reset: {responseHeaders["x-ratelimit-reset"]}s</span>
                  </div>
                )}
              </div>

              {/* RFC 9457 Banner when error payload detected */}
              {problemDetails && (
                <div className="mb-3 p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg text-xs space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-rose-800 dark:text-rose-300">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>RFC 9457 Problem Details: {problemDetails.title}</span>
                  </div>
                  <p className="text-rose-700 dark:text-rose-400 pl-6">
                    {problemDetails.detail}
                  </p>
                  {problemDetails.invalidParams && (
                    <div className="pl-6 pt-1 text-[11px] font-mono text-rose-800 dark:text-rose-300">
                      Invalid:{" "}
                      {problemDetails.invalidParams
                        .map((p) => `${p.name} (${p.reason})`)
                        .join(", ")}
                    </div>
                  )}
                </div>
              )}

              {/* Response Body Box */}
              <pre className="p-3 bg-slate-950 text-slate-100 font-mono text-xs rounded-lg overflow-x-auto max-h-96 whitespace-pre">
                {responseBody || (isLoading ? "Executing HTTP request..." : "// No response yet. Click 'Send Request' to test.")}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
