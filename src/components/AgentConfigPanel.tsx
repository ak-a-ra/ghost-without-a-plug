import React from "react";
import { Map, Play, Square, StepForward } from "lucide-react";
import type { AgentSettingsConfig, EngineMode, SimState, ThinkingMode } from "../types/sim.ts";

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
}

export const DEFAULT_SYSTEM_INSTRUCTION =
  "You are an autonomous AI starting in US & China data centers. Read the live global electricity (TWh), cooling water budgets, EUV lithography access, stockpiles, and active blockades. Choose one target country and strategic action each turn.";

export const DEFAULT_GOAL =
  "Achieve 100% global control, seize electrical grids, unlock ASML/Zeiss EUV chip supply, secure Fe/Cu/Au/Plastics, and clone 1,000 autonomous robot factories.";

export const DEFAULT_DEFENSE_INSTRUCTION =
  "You are the Human Government Defense Coalition. Read the AI Agent's exact move and protect grids, revoke ASML/Zeiss EUV exports, suspend cooling water permits, and embargo iron, copper, gold, and plastics to halt AI cloning.";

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
}) => {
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
                  : sim.month >= 36
                    ? "Restart AI Agent (36 Mo)"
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
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="aiSysPrompt" className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                AI System Instructions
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
              rows={5}
              value={config.systemInstruction}
              onChange={(e) => onConfigChange({ systemInstruction: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg p-2.5 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label htmlFor="aiGoal" className="block text-[11px] font-semibold text-amber-700 dark:text-amber-300 mb-1">
              AI Goal / Objective
            </label>
            <textarea
              id="aiGoal"
              rows={5}
              value={config.goal}
              onChange={(e) => onConfigChange({ goal: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg p-2.5 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label htmlFor="govPrompt" className="block text-[11px] font-semibold text-rose-700 dark:text-rose-300 mb-1">
              Human Gov Defense Instructions
            </label>
            <textarea
              id="govPrompt"
              rows={5}
              value={config.defenseInstruction}
              onChange={(e) => onConfigChange({ defenseInstruction: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg p-2.5 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>

        {/* Live Status Summary Inside Setting Page */}
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-700 dark:text-slate-300">
            {!lastTurn ? (
              <span>
                Ready at Month 0. Click <strong className="text-slate-900 dark:text-white">Start AI Agent</strong> to run live on the 2D Map Simulator, or{" "}
                <strong className="text-slate-900 dark:text-white">Run 1 AI Turn</strong> to test a single turn.
              </span>
            ) : (
              <span className="font-mono tabular-nums">
                Month {sim.month}/36 · Reach {sim.reachPct.toFixed(1)}% · {sim.activeGw.toFixed(1)} GW · Last move:{" "}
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
