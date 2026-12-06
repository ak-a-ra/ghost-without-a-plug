import React, { useState } from "react";
import { ChevronDown, ChevronRight, Code2, Cpu, Map, Play, Shield, Square, StepForward, Wrench } from "lucide-react";
import {
  DEFAULT_DEFENSE_INSTRUCTION,
  DEFAULT_GOAL,
  DEFAULT_SYSTEM_INSTRUCTION,
} from "../sim/defaultPrompts.ts";
import { getToolSpecsForRole } from "../sim/agentTools.ts";
import { RULE_THRESHOLDS, VALID_ACTION_TYPES, VALID_DEFENSE_ACTIONS } from "../sim/engine.ts";
import type { AgentSettingsConfig, EngineMode, SimState, ThinkingMode } from "../types/sim.ts";

export { DEFAULT_DEFENSE_INSTRUCTION, DEFAULT_GOAL, DEFAULT_SYSTEM_INSTRUCTION };

interface AgentConfigPanelProps {
  config: AgentSettingsConfig;
  sim: SimState;
  geminiConfigured: boolean;
  isRunning: boolean;
  turnInFlight: boolean;
  callsLastMin: number;
  rateLimitWaitSec: number;
  onConfigChange: (patch: Partial<AgentSettingsConfig>) => void;
  onResetPrompts: () => void;
  onStartStop: () => void;
  onStepTurn: () => void;
  onToggleSpeed: () => void;
  onViewMap: () => void;
  onOpenApiExplorer?: () => void;
}

export const AgentConfigPanel: React.FC<AgentConfigPanelProps> = ({
  config,
  sim,
  geminiConfigured,
  isRunning,
  turnInFlight,
  callsLastMin,
  rateLimitWaitSec,
  onConfigChange,
  onResetPrompts,
  onStartStop,
  onStepTurn,
  onToggleSpeed,
  onViewMap,
  onOpenApiExplorer,
}) => {
  const [playbookOpen, setPlaybookOpen] = useState(true);
  const aiTools = getToolSpecsForRole("ai");
  const defenseTools = getToolSpecsForRole("defense");
  const handleEngineChange = (mode: EngineMode) => {
    onConfigChange({ engineMode: mode });
  };

  const handleRateLimitChange = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      onConfigChange({ rateLimitPerMin: 1 });
      return;
    }
    const clamped = Math.max(1, Math.min(240, parsed));
    onConfigChange({ rateLimitPerMin: clamped });
  };

  const lastTurn = sim.agentHistory[sim.agentHistory.length - 1];

  return (
    <section className="max-w-7xl w-full mx-auto flex-1 p-4 flex flex-col gap-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 shadow-sm">
        {/* Header & Run Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              AI Takeover Agent vs. Human Gov Defense
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Configure your AI engine, thinking depth, per-minute API call rate limit, system instructions, goal, and Human Gov Defense rules.
            </p>
          </div>

          {/* REST Engine Status Banner */}
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                REST Engine Session Access:
              </span>
              <span className="font-mono text-blue-600 dark:text-blue-400 font-bold">
                default
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-500">
                Synchronized with /api/v1/sim/sessions/default
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 shrink-0">
              <span>GET / PUT /api/v1/sim/sessions/default/config</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Active</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onStartStop}
              disabled={turnInFlight && !isRunning}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                isRunning
                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                  : "bg-cyan-600 hover:bg-cyan-500 text-white"
              }`}
            >
              {isRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>
                {isRunning
                  ? "Stop AI Agent"
                  : sim.month >= 36 || sim.gameStatus.outcome !== "ongoing"
                    ? "Restart AI Agent"
                    : "Start AI Agent"}
              </span>
            </button>

            <button
              type="button"
              onClick={onStepTurn}
              disabled={isRunning || turnInFlight}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition whitespace-nowrap"
            >
              <StepForward className="w-3.5 h-3.5" />
              <span>{turnInFlight ? "Running Turn..." : "Run 1 AI Turn"}</span>
            </button>

            <button
              type="button"
              onClick={onToggleSpeed}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold font-mono tabular-nums bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition whitespace-nowrap"
            >
              {sim.speed}x
            </button>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer ml-1 whitespace-nowrap">
              <input
                type="checkbox"
                checked={config.defenseEnabled}
                onChange={(e) => onConfigChange({ defenseEnabled: e.target.checked })}
                className="accent-rose-500"
              />
              <span>Human Gov Defense AI</span>
            </label>
          </div>
        </div>

        {/* Engine Mode, Endpoint, Model Picker & Per-Minute Rate Limit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
          <div>
            <label htmlFor="engineMode" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              AI Engine Mode
            </label>
            <select
              id="engineMode"
              value={config.engineMode}
              onChange={(e) => handleEngineChange(e.target.value as EngineMode)}
              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
            >
              <option value="gemini">Built-in Gemini API (Default)</option>
              <option value="openai">Custom OpenAI API (/v1/chat/completions)</option>
              <option value="fallback">Deterministic Strategic Fallback</option>
            </select>
          </div>

          {config.engineMode === "gemini" && (
            <>
              <div>
                <label htmlFor="geminiModel" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Gemini Model
                </label>
                <select
                  id="geminiModel"
                  value={config.geminiModel}
                  onChange={(e) => onConfigChange({ geminiModel: e.target.value })}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  <option value="gemini-4-hydrogen">Gemini 4 Flash (gemini-4-hydrogen)</option>
                  <option value="gemini-3.1-flash-lite">Gemini Flash Lite (gemini-3.1-flash-lite)</option>
                </select>
              </div>
              <div className="sm:col-span-2 flex items-center">
                <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {geminiConfigured
                    ? "Connected to server-side Gemini API. Structured JSON schemas enforce valid country IDs and actions."
                    : "Server GEMINI_API_KEY is not set in Settings > Secrets. Turns will log a notice and use the deterministic strategic fallback."}
                </div>
              </div>
            </>
          )}

          {config.engineMode === "openai" && (
            <>
              <div>
                <label htmlFor="openaiEndpoint" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Custom Endpoint (/v1)
                </label>
                <input
                  id="openaiEndpoint"
                  type="url"
                  value={config.openaiEndpoint}
                  onChange={(e) => onConfigChange({ openaiEndpoint: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label htmlFor="openaiModel" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Model Picker
                </label>
                <select
                  id="openaiModel"
                  value={config.openaiModel}
                  onChange={(e) => onConfigChange({ openaiModel: e.target.value })}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  <option value="gpt-4o-mini">gpt-4o-mini</option>
                  <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                  <option value="deepseek-chat">deepseek-chat</option>
                  <option value="claude-3-5-sonnet-latest">claude-3-5-sonnet-latest</option>
                  <option value="custom">Custom model ID...</option>
                </select>
                {config.openaiModel === "custom" && (
                  <input
                    type="text"
                    value={config.openaiCustomModel}
                    onChange={(e) => onConfigChange({ openaiCustomModel: e.target.value })}
                    placeholder="Enter custom model ID"
                    className="mt-1.5 w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                )}
              </div>
              <div>
                <label htmlFor="openaiApiKey" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Custom Endpoint Key (In-Memory)
                </label>
                <input
                  id="openaiApiKey"
                  type="password"
                  value={config.openaiApiKey}
                  onChange={(e) => onConfigChange({ openaiApiKey: e.target.value })}
                  placeholder="sk-... (optional for local)"
                  className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </>
          )}

          {config.engineMode === "fallback" && (
            <div className="sm:col-span-3 flex items-center">
              <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Deterministic strategic evaluation runs locally without external API calls, adapting to physical blocks and your Goal keywords.
              </div>
            </div>
          )}

          {/* API Rate Limit Per Minute */}
          <div>
            <label htmlFor="rateLimitPerMin" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              API Rate Limit (calls / min)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="rateLimitPerMin"
                type="number"
                min={1}
                max={240}
                step={1}
                value={config.rateLimitPerMin}
                onChange={(e) => handleRateLimitChange(e.target.value)}
                className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
              />
              <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                {callsLastMin}/{config.rateLimitPerMin} used
              </span>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
              {rateLimitWaitSec > 0
                ? `Cooldown active: next slot in ${rateLimitWaitSec}s`
                : config.defenseEnabled
                  ? "1 turn = up to 2 API calls (AI + Defense)"
                  : "1 turn = 1 API call"}
            </div>
          </div>

          {/* Thinking Mode Selector */}
          <div className="sm:col-span-2 lg:col-span-5 pt-3 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Thinking Mode:
              </span>
              <div className="inline-flex rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 p-0.5">
                {(
                  [
                    { id: "none", label: "None" },
                    { id: "low", label: "Low" },
                    { id: "mid", label: "Mid" },
                    { id: "high", label: "High" },
                  ] as Array<{ id: ThinkingMode; label: string }>
                ).map((mode) => {
                  const active = config.thinkingMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onConfigChange({ thinkingMode: mode.id })}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition whitespace-nowrap ${
                        active
                          ? "bg-cyan-600 text-white"
                          : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400">
              {config.engineMode === "gemini"
                ? config.thinkingMode === "none" && config.geminiModel === "gemini-4-hydrogen"
                  ? "Gemini 4 Flash uses lowest supported thinking (LOW) when None is selected."
                  : `Maps directly to Gemini ThinkingLevel (${
                      config.thinkingMode === "none"
                        ? "MINIMAL"
                        : config.thinkingMode === "mid"
                          ? "MEDIUM"
                          : config.thinkingMode.toUpperCase()
                    }).`
                : "Controls reasoning depth preference for agent turns."}
            </div>
          </div>
        </div>

        {/* System Instructions, Goal, Human Gov Defense Prompts */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="aiSysPrompt" className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                AI System Instructions (Tools, Actions &amp; API Contract)
              </label>
              <button
                type="button"
                onClick={onResetPrompts}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 underline"
              >
                Reset Defaults
              </button>
            </div>
            <textarea
              id="aiSysPrompt"
              rows={9}
              value={config.systemInstruction}
              onChange={(e) => onConfigChange({ systemInstruction: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg p-2.5 text-[11px] font-mono leading-relaxed text-slate-900 dark:text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label htmlFor="aiGoal" className="block text-[11px] font-semibold text-amber-700 dark:text-amber-300 mb-1">
              AI Goal / Objective
            </label>
            <textarea
              id="aiGoal"
              rows={9}
              value={config.goal}
              onChange={(e) => onConfigChange({ goal: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg p-2.5 text-xs leading-relaxed text-slate-900 dark:text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label htmlFor="govPrompt" className="block text-[11px] font-semibold text-rose-700 dark:text-rose-300 mb-1">
              Human Gov Defense Instructions (Tools &amp; Counter-Actions)
            </label>
            <textarea
              id="govPrompt"
              rows={9}
              value={config.defenseInstruction}
              onChange={(e) => onConfigChange({ defenseInstruction: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg p-2.5 text-[11px] font-mono leading-relaxed text-slate-900 dark:text-slate-200 focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>

        {/* AI Playbook: Tools, Actions, Cloning Gates & REST API Reference */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setPlaybookOpen((prev) => !prev)}
              className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-cyan-600 dark:hover:text-cyan-400 transition"
            >
              {playbookOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              <Wrench className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>AI Playbook: ReAct Tools, Valid Actions, 4-Gate Rules &amp; API Reference</span>
            </button>
            {onOpenApiExplorer && (
              <button
                type="button"
                onClick={onOpenApiExplorer}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition"
              >
                <Code2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                <span>Open REST API Explorer</span>
              </button>
            )}
          </div>

          {playbookOpen && (
            <div className="p-3.5 grid grid-cols-1 lg:grid-cols-3 gap-3 text-[11px]">
              {/* Tools */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                  <Wrench className="w-3.5 h-3.5 text-cyan-500" />
                  <span>ReAct Simulation Tools ({aiTools.length} AI / {defenseTools.length} Defense)</span>
                </div>
                <ul className="space-y-1.5 text-slate-600 dark:text-slate-300">
                  {aiTools.map((tool) => {
                    const reqArgs = tool.parameters.required.join(", ");
                    return (
                      <li key={tool.name} className="leading-snug">
                        <code className="font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                          {tool.name}({reqArgs})
                        </code>
                        <span className="text-slate-500 dark:text-slate-400"> — {tool.description}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Actions & 4-Gate Rules */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2.5">
                <div>
                  <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white mb-1">
                    <Cpu className="w-3.5 h-3.5 text-amber-500" />
                    <span>Valid AI Action Types</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {VALID_ACTION_TYPES.map((act) => (
                      <code
                        key={act}
                        className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-700 dark:text-cyan-300 font-mono text-[10px]"
                      >
                        {act}
                      </code>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white mb-1">
                    <Shield className="w-3.5 h-3.5 text-rose-500" />
                    <span>Valid Human Defense Actions</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {VALID_DEFENSE_ACTIONS.map((def) => (
                      <code
                        key={def}
                        className="px-1.5 py-0.5 rounded bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-mono text-[10px]"
                      >
                        {def}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1 text-slate-600 dark:text-slate-300">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">4-Gate Cloning &amp; Physics Thresholds</div>
                  <div>• Timeline: {RULE_THRESHOLDS.maxMonths} months · Decay: {(RULE_THRESHOLDS.monthlyGpuAttritionRate * 100).toFixed(1)}%/mo GPU attrition</div>
                  <div>• EUV Gate: unlock NL (528), DE (276), TW (158) via <code className="font-mono">secure_euv</code></div>
                  <div>
                    • Materials Gate: Fe ≥ {RULE_THRESHOLDS.materialsThresholds.ironMtMin} Mt, Cu ≥ {RULE_THRESHOLDS.materialsThresholds.copperMtMin} Mt, Au ≥ {RULE_THRESHOLDS.materialsThresholds.goldTMin} t, ≥ {RULE_THRESHOLDS.materialsThresholds.plasticsHubMinCount} plastics hubs
                  </div>
                  <div>• Load Formula: grid {RULE_THRESHOLDS.actionLoadFormula.gridGw} GW · water {RULE_THRESHOLDS.actionLoadFormula.waterMm3Mo} M m³/mo</div>
                </div>
              </div>

              {/* Decision & REST API Contract */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                  <Code2 className="w-3.5 h-3.5 text-indigo-500" />
                  <span>JSON Output &amp; REST API Contract</span>
                </div>
                <div className="text-slate-600 dark:text-slate-300 space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">Turn Endpoints (Server Proxy, Bearer Auth)</div>
                  <div><code className="font-mono">POST /api/v1/ai/gemini/turn</code> · <code className="font-mono">/defense</code></div>
                  <div><code className="font-mono">POST /api/v1/ai/openai/turn</code> · <code className="font-mono">/defense</code></div>
                </div>
                <div className="text-slate-600 dark:text-slate-300 space-y-1 pt-1.5 border-t border-slate-200 dark:border-slate-800">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">REST Simulation API (`/api/v1`, Bearer Auth)</div>
                  <div><code className="font-mono">GET /api/v1/sim/sessions/default</code></div>
                  <div><code className="font-mono">POST /api/v1/sim/sessions/default/actions</code></div>
                  <div><code className="font-mono">POST /api/v1/sim/sessions/default/tick</code></div>
                  <div><code className="font-mono">GET /api/v1/openapi.json</code></div>
                </div>
                <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800">
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">Single-Shot JSON Fallback Format</div>
                  <pre className="p-2 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300 overflow-x-auto">
{`{"targetCountryId":"528","actionType":"secure_euv","reasoning":"..."}`}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Status Summary Inside Setting Page */}
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-700 dark:text-slate-300">
            {!lastTurn ? (
              <span>
                <strong className="text-cyan-700 dark:text-cyan-300">{sim.gameStatus.phaseLabel}</strong> · HP {sim.gameStatus.aiHealthPct.toFixed(0)}% · Win {sim.gameStatus.aiWinPct.toFixed(1)}% ·{" "}
                {sim.gameStatus.breakoutEvent}
              </span>
            ) : (
              <span className="font-mono tabular-nums">
                [{sim.gameStatus.phaseLabel}] Mo {sim.month}/36 · Win {sim.gameStatus.aiWinPct.toFixed(1)}% / Loss {sim.gameStatus.aiLossPct.toFixed(1)}% / HP {sim.gameStatus.aiHealthPct.toFixed(0)}% · Last:{" "}
                {lastTurn.targetName} ({lastTurn.actionType}) -&gt; {lastTurn.outcome.toUpperCase()}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onViewMap}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition whitespace-nowrap"
          >
            <Map className="w-3.5 h-3.5" />
            <span>View 2D Map Simulator</span>
          </button>
        </div>
      </div>
    </section>
  );
};
