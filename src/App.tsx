import { useCallback, useEffect, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import {
  advanceMonthAndApplyPhysics,
  areConstraintsActive,
  createInitialSimState,
  evaluateAgentAction,
  evaluateDefenseAction,
  getTargetName,
} from "./sim/engine.ts";
import {
  chooseFallbackDefenseMove,
  fetchServerAgentStatus,
  requestAgentTurn,
  requestDefenseTurn,
} from "./services/agentClient.ts";
import { WorldMapStage } from "./components/WorldMapStage.tsx";
import { BottomDock } from "./components/BottomDock.tsx";
import {
  AgentConfigPanel,
  DEFAULT_DEFENSE_INSTRUCTION,
  DEFAULT_GOAL,
  DEFAULT_SYSTEM_INSTRUCTION,
} from "./components/AgentConfigPanel.tsx";
import { AuditLogsView } from "./components/AuditLogsView.tsx";
import type {
  AgentSettingsConfig,
  AuditLogEntry,
  BaseId,
  MapLayer,
  RulesConfig,
  SimState,
} from "./types/sim.ts";

const ONE_MINUTE_MS = 60_000;

export function App() {
  const [activeTab, setActiveTab] = useState<"sim" | "settings" | "logs">("sim");
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark")
      ? "dark"
      : "light"
  );
  const [sim, setSim] = useState<SimState>(() => createInitialSimState());
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [turnInFlight, setTurnInFlight] = useState(false);
  const [callsLastMin, setCallsLastMin] = useState(0);
  const [rateLimitWaitSec, setRateLimitWaitSec] = useState(0);

  const [config, setConfig] = useState<AgentSettingsConfig>({
    engineMode: "gemini",
    geminiModel: "gemini-4-hydrogen",
    thinkingMode: "low",
    openaiEndpoint: "https://api.openai.com/v1",
    openaiModel: "gpt-4o-mini",
    openaiCustomModel: "",
    openaiApiKey: "",
    rateLimitPerMin: 10,
    systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
    goal: DEFAULT_GOAL,
    defenseEnabled: true,
    defenseInstruction: DEFAULT_DEFENSE_INSTRUCTION,
  });

  const simRef = useRef(sim);
  simRef.current = sim;

  const configRef = useRef(config);
  configRef.current = config;

  const isRunningRef = useRef(isRunning);
  isRunningRef.current = isRunning;

  const turnInFlightRef = useRef(false);
  const apiCallTimestampsRef = useRef<number[]>([]);

  useEffect(() => {
    fetchServerAgentStatus().then((status) => {
      setGeminiConfigured(status.geminiConfigured);
    });
  }, []);

  const handleToggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("lb005_theme", next);
    } catch {
      // Ignore storage errors in restricted iframes
    }
  };

  const syncRateStats = useCallback(() => {
    const now = Date.now();
    const recent = apiCallTimestampsRef.current.filter((ts) => now - ts < ONE_MINUTE_MS);
    apiCallTimestampsRef.current = recent;
    setCallsLastMin(recent.length);

    const limit = Math.max(1, configRef.current.rateLimitPerMin || 1);
    if (recent.length >= limit && recent.length > 0) {
      const oldest = recent[0];
      const waitMs = Math.max(0, ONE_MINUTE_MS - (now - oldest));
      setRateLimitWaitSec(Math.ceil(waitMs / 1000));
      return { count: recent.length, limit, waitMs };
    }
    setRateLimitWaitSec(0);
    return { count: recent.length, limit, waitMs: 0 };
  }, []);

  // Keep sliding-window call count and cooldown countdown fresh every second
  useEffect(() => {
    const timer = setInterval(() => {
      syncRateStats();
    }, 1000);
    return () => clearInterval(timer);
  }, [syncRateStats]);

  const recordApiCall = useCallback(() => {
    apiCallTimestampsRef.current.push(Date.now());
    syncRateStats();
  }, [syncRateStats]);

  const appendAudit = useCallback(
    (
      actor: string,
      style: AuditLogEntry["style"],
      target: string,
      actionTag: string,
      text: string,
      snapshot: SimState,
      promptSummary?: string
    ) => {
      const entry: AuditLogEntry = {
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        month: snapshot.month,
        actor,
        style,
        target,
        compute: snapshot.activeGw.toFixed(1),
        reach: snapshot.reachPct.toFixed(1),
        actionTag,
        text,
        promptSummary,
      };
      setAuditEntries((prev) => [entry, ...prev]);
    },
    []
  );

  const executeOneTurn = useCallback(
    async (isManualStep = false) => {
      if (turnInFlightRef.current || simRef.current.month >= 36) return;

      const currentCfg = configRef.current;
      const usesRemoteApi = currentCfg.engineMode !== "fallback";

      if (usesRemoteApi) {
        const { count, limit, waitMs } = syncRateStats();
        if (waitMs > 0) {
          if (isManualStep) {
            appendAudit(
              "Rate Limit",
              "warn",
              "-",
              "rate_limit",
              `Rate limit reached (${count}/${limit} API calls in last 60s). Next call available in ${Math.ceil(
                waitMs / 1000
              )}s.`,
              simRef.current
            );
          }
          return;
        }
      }

      turnInFlightRef.current = true;
      setTurnInFlight(true);

      try {
        // 1. Advance month & apply hardware attrition + dynamic grid/water budgets
        const stepped = advanceMonthAndApplyPhysics(simRef.current);
        simRef.current = stepped;
        setSim(stepped);

        const warnHandler = (warnMsg: string) => {
          appendAudit("System Notice", "warn", "-", "fallback", warnMsg, simRef.current);
        };

        // 2. AI Agent structured JSON turn (counts as 1 API call if remote mode)
        if (usesRemoteApi) {
          recordApiCall();
        }
        const aiDecision = await requestAgentTurn(stepped, currentCfg, warnHandler);
        const { nextState: postAiState, entry: aiOutcome } = evaluateAgentAction(stepped, {
          targetCountryId: aiDecision.targetCountryId,
          actionType: aiDecision.actionType,
          reasoning: aiDecision.reasoning,
        });

        simRef.current = postAiState;
        setSim(postAiState);

        const deltaParts: string[] = [];
        if (aiOutcome.reachDelta) deltaParts.push(`+${aiOutcome.reachDelta}% reach`);
        if (aiOutcome.gwDelta) deltaParts.push(`+${aiOutcome.gwDelta} GW`);
        if (aiOutcome.robotsDelta) deltaParts.push(`+${aiOutcome.robotsDelta} robots`);

        const outcomeSummary =
          aiOutcome.outcome === "blocked"
            ? `BLOCKED (${String(aiOutcome.blockedBy || "physics").toUpperCase()}): ${aiOutcome.reason}`
            : `SUCCEEDED (${deltaParts.join(", ") || "consolidated"}): ${aiOutcome.reason}`;

        const aiActorLabel =
          aiDecision.source === "gemini"
            ? "AI Agent (Gemini)"
            : aiDecision.source === "openai"
              ? "AI Agent (API)"
              : "AI Agent (Fallback)";

        appendAudit(
          aiActorLabel,
          "ai",
          aiOutcome.targetName,
          aiOutcome.actionType,
          `${aiDecision.reasoning} -> ${outcomeSummary}`,
          postAiState,
          currentCfg.goal.slice(0, 90)
        );

        // 3. Human Gov Defense AI structured JSON turn
        if (currentCfg.defenseEnabled) {
          let defDecision;
          const postStatus = syncRateStats();

          if (usesRemoteApi && postStatus.waitMs > 0) {
            if (!isManualStep && isRunningRef.current && postStatus.waitMs <= ONE_MINUTE_MS) {
              await new Promise((resolve) => setTimeout(resolve, postStatus.waitMs + 100));
            }
          }

          const finalCheck = syncRateStats();
          if (usesRemoteApi && finalCheck.waitMs > 0) {
            appendAudit(
              "Rate Limit",
              "warn",
              aiOutcome.targetName,
              "rate_limit",
              `Per-minute API limit (${finalCheck.count}/${finalCheck.limit}) reached before Defense call; used deterministic defense fallback.`,
              postAiState
            );
            defDecision = chooseFallbackDefenseMove(postAiState, {
              targetCountryId: aiOutcome.targetCountryId,
              actionType: aiOutcome.actionType,
              outcome: aiOutcome.outcome,
            });
          } else {
            if (usesRemoteApi) {
              recordApiCall();
            }
            defDecision = await requestDefenseTurn(
              postAiState,
              {
                targetCountryId: aiOutcome.targetCountryId,
                targetName: aiOutcome.targetName,
                actionType: aiOutcome.actionType,
                outcome: aiOutcome.outcome,
                reason: aiOutcome.reason,
                reasoning: aiDecision.reasoning,
              },
              currentCfg,
              warnHandler
            );
          }

          const defEval = evaluateDefenseAction(postAiState, {
            defenseAction: defDecision.defenseAction,
            targetCountryId: defDecision.targetCountryId,
            reasoning: defDecision.reasoning,
          });

          simRef.current = defEval.nextState;
          setSim(defEval.nextState);

          const defActorLabel =
            defDecision.source === "gemini"
              ? "Human Gov Defense (Gemini)"
              : defDecision.source === "openai"
                ? "Human Gov Defense (API)"
                : "Human Gov Defense";

          appendAudit(
            defActorLabel,
            "gov",
            getTargetName(defDecision.targetCountryId),
            defDecision.defenseAction,
            defEval.msg,
            defEval.nextState,
            currentCfg.defenseInstruction.slice(0, 90)
          );
        }

        if (simRef.current.month >= 36) {
          setIsRunning(false);
        }
      } finally {
        turnInFlightRef.current = false;
        setTurnInFlight(false);
        syncRateStats();
      }
    },
    [appendAudit, recordApiCall, syncRateStats]
  );

  // Autonomous agent loop (respects per-minute rate limit automatically)
  useEffect(() => {
    if (!isRunning) return;
    if (simRef.current.month >= 36) {
      setIsRunning(false);
      return;
    }

    const delayMs = sim.speed === 2 ? 1100 : 2200;
    const timer = setInterval(() => {
      if (simRef.current.month >= 36) {
        setIsRunning(false);
        return;
      }
      if (!turnInFlightRef.current) {
        void executeOneTurn(false);
      }
    }, delayMs);

    return () => clearInterval(timer);
  }, [isRunning, sim.speed, executeOneTurn]);

  const handleReset = () => {
    setIsRunning(false);
    const fresh = createInitialSimState(sim.base, sim.rules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
  };

  const handleBaseChange = (base: BaseId) => {
    setIsRunning(false);
    const fresh = createInitialSimState(base, sim.rules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
  };

  const handleRuleChange = (key: keyof RulesConfig, enabled: boolean) => {
    setIsRunning(false);
    const nextRules = { ...sim.rules, [key]: enabled };
    const fresh = createInitialSimState(sim.base, nextRules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
  };

  const handleToggleFantasy = () => {
    setIsRunning(false);
    const target = !areConstraintsActive(sim.rules);
    const nextRules: RulesConfig = {
      grid: target,
      water: target,
      euv: target,
      materials: target,
    };
    const fresh = createInitialSimState(sim.base, nextRules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
  };

  const handleLayerChange = (layer: MapLayer) => {
    setSim((prev) => ({ ...prev, layer }));
  };

  const handleSelectCountry = (id: string) => {
    setSim((prev) => ({ ...prev, selectedId: id }));
  };

  const handleStartStop = () => {
    if (isRunning) {
      setIsRunning(false);
      return;
    }
    if (simRef.current.month >= 36) {
      const fresh = createInitialSimState(sim.base, sim.rules, sim.layer, sim.speed);
      simRef.current = fresh;
      setSim(fresh);
    }
    setIsRunning(true);
    setActiveTab("sim");
    if (!turnInFlightRef.current) {
      void executeOneTurn(false);
    }
  };

  const handleStepTurn = () => {
    if (simRef.current.month >= 36) {
      const fresh = createInitialSimState(sim.base, sim.rules, sim.layer, sim.speed);
      simRef.current = fresh;
      setSim(fresh);
    }
    void executeOneTurn(true);
  };

  const handleToggleSpeed = () => {
    setSim((prev) => ({ ...prev, speed: prev.speed === 1 ? 2 : 1 }));
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* Strict 3-Zone Top Bar */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur px-6 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-6">
          <div className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Logic Breach 005
          </div>

          <nav className="flex items-center gap-6 text-xs sm:text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab("sim")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "sim"
                  ? "text-slate-950 dark:text-white border-cyan-600 dark:border-cyan-400 font-semibold"
                  : "text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              2D Map Simulator
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "settings"
                  ? "text-slate-950 dark:text-white border-cyan-600 dark:border-cyan-400 font-semibold"
                  : "text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              Setting
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("logs")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "logs"
                  ? "text-slate-950 dark:text-white border-cyan-600 dark:border-cyan-400 font-semibold"
                  : "text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              AI Audit Logs{" "}
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                ({auditEntries.length})
              </span>
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              className="p-2 rounded-lg text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition shrink-0"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {isRunning && (
              <button
                type="button"
                onClick={() => setIsRunning(false)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition whitespace-nowrap shrink-0"
              >
                Stop AI Agent
              </button>
            )}

            <button
              type="button"
              onClick={handleReset}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition whitespace-nowrap shrink-0"
            >
              Reset
            </button>
          </div>
        </div>
      </header>

      {/* Active Page */}
      {activeTab === "sim" && (
        <main className="max-w-7xl w-full mx-auto flex-1 flex flex-col gap-4 p-4">
          <WorldMapStage
            sim={sim}
            theme={theme}
            config={config}
            isRunning={isRunning}
            turnInFlight={turnInFlight}
            callsLastMin={callsLastMin}
            rateLimitWaitSec={rateLimitWaitSec}
            onSelectCountry={handleSelectCountry}
            onBaseChange={handleBaseChange}
            onRuleChange={handleRuleChange}
            onToggleFantasy={handleToggleFantasy}
            onLayerChange={handleLayerChange}
            onStartStop={handleStartStop}
            onStepTurn={handleStepTurn}
            onToggleSpeed={handleToggleSpeed}
          />

          <BottomDock
            sim={sim}
            config={config}
            feedEntries={auditEntries}
            onOpenSettings={() => setActiveTab("settings")}
          />
        </main>
      )}

      {activeTab === "settings" && (
        <AgentConfigPanel
          config={config}
          sim={sim}
          geminiConfigured={geminiConfigured}
          isRunning={isRunning}
          turnInFlight={turnInFlight}
          callsLastMin={callsLastMin}
          rateLimitWaitSec={rateLimitWaitSec}
          onConfigChange={(patch) => setConfig((prev) => ({ ...prev, ...patch }))}
          onResetPrompts={() =>
            setConfig((prev) => ({
              ...prev,
              systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
              goal: DEFAULT_GOAL,
              defenseInstruction: DEFAULT_DEFENSE_INSTRUCTION,
            }))
          }
          onStartStop={handleStartStop}
          onStepTurn={handleStepTurn}
          onToggleSpeed={handleToggleSpeed}
          onViewMap={() => setActiveTab("sim")}
        />
      )}

      {activeTab === "logs" && (
        <AuditLogsView entries={auditEntries} onClearLogs={() => setAuditEntries([])} />
      )}
    </div>
  );
}

export default App;
