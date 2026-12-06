import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Code2, Map, Menu, Moon, ScrollText, Settings, Sun } from "lucide-react";
import {
  advanceMonthAndApplyPhysics,
  areConstraintsActive,
  createInitialSimState,
  evaluateAgentAction,
  evaluateDefenseAction,
  getTargetName,
} from "./sim/engine.ts";
import {
  advanceRestMonth,
  chooseFallbackDefenseMove,
  executeRestAction,
  fetchRestSession,
  fetchServerAgentStatus,
  fetchSessionConfig,
  formatProblemSummary,
  requestAgentTurn,
  requestDefenseTurn,
  resetRestSession,
  updateSessionConfig,
} from "./services/agentClient.ts";
import type { ProblemDetails } from "./api/contracts.ts";
import { WorldMapStage } from "./components/WorldMapStage.tsx";
import { BottomDock } from "./components/BottomDock.tsx";
import { ApiExplorerView } from "./components/ApiExplorerView.tsx";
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
  const [activeTab, setActiveTab] = useState<"sim" | "api" | "settings" | "logs">("sim");
  const [navMenuOpen, setNavMenuOpen] = useState(false);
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
  const lastSyncErrorRef = useRef<Record<string, number>>({});
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const navMenuRef = useRef<HTMLDivElement | null>(null);
  const navTriggerRef = useRef<HTMLButtonElement | null>(null);

  // story: e05s02
  const enqueueSync = useCallback((task: () => Promise<void>) => {
    const next = syncQueueRef.current.then(task, task);
    syncQueueRef.current = next.catch(() => {});
  }, []);

  const appendAudit = useCallback(
    (
      actor: string,
      style: AuditLogEntry["style"],
      target: string,
      actionTag: string,
      text: string,
      snapshot: SimState,
      promptSummary?: string,
      toolTrace?: AuditLogEntry["toolTrace"]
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
        toolTrace,
      };
      setAuditEntries((prev) => [entry, ...prev]);
    },
    []
  );

  const reportSyncError = useCallback(
    (label: string, error?: ProblemDetails) => {
      if (!error) return;
      const summary = formatProblemSummary(error);
      console.warn(`[sync] ${label} failed: ${summary}`);
      const key = `${label}:${error.status}:${error.code ?? error.title}:${error.detail}`;
      const now = Date.now();
      const prevAt = lastSyncErrorRef.current[key] ?? 0;
      if (now - prevAt < 15_000) return;
      lastSyncErrorRef.current[key] = now;
      appendAudit(
        "API Sync",
        "warn",
        "-",
        "sync_error",
        `${label} failed (${summary})`,
        simRef.current
      );
    },
    [appendAudit]
  );

  useEffect(() => {
    fetchServerAgentStatus().then((status) => {
      setGeminiConfigured(status.geminiConfigured);
      reportSyncError("Agent status check", status.error);
    });
    fetchRestSession("default").then((res) => {
      if (res.state) {
        setSim(res.state);
        simRef.current = res.state;
      } else if (res.error) {
        reportSyncError("Session load", res.error);
      }
    });
    fetchSessionConfig("default").then((res) => {
      if (res.config) {
        setConfig(res.config);
        configRef.current = res.config;
      } else if (res.error) {
        reportSyncError("Session config load", res.error);
      }
    });
  }, [reportSyncError]);

  useEffect(() => {
    if (!navMenuOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (navMenuRef.current && !navMenuRef.current.contains(event.target as Node)) {
        setNavMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNavMenuOpen(false);
        navTriggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [navMenuOpen]);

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

  const executeOneTurn = useCallback(
    async (isManualStep = false) => {
      if (
        turnInFlightRef.current ||
        simRef.current.month >= 36 ||
        simRef.current.gameStatus.outcome !== "ongoing"
      ) {
        return;
      }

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
        enqueueSync(async () => {
          const res = await advanceRestMonth("default", 1);
          reportSyncError("Session tick", res.error);
        });

        const warnHandler = (warnMsg: string) => {
          appendAudit("System Notice", "warn", "-", "fallback", warnMsg, simRef.current);
        };

        // 2. AI Agent ReAct turn (counts as 1 API turn against rate limit)
        if (usesRemoteApi) {
          recordApiCall();
        }
        const aiDecision = await requestAgentTurn(stepped, currentCfg, warnHandler);
        const { nextState: postAiState, entry: aiOutcome } = evaluateAgentAction(stepped, {
          targetCountryId: aiDecision.targetCountryId,
          actionType: aiDecision.actionType,
          reasoning: aiDecision.reasoning,
          toolTrace: aiDecision.toolTrace,
        });

        simRef.current = postAiState;
        setSim(postAiState);

        enqueueSync(async () => {
          const res = await executeRestAction("default", {
            role: "ai",
            action: aiDecision.actionType,
            targetRegion: aiDecision.targetCountryId,
            agentTrace: aiDecision.toolTrace,
          });
          reportSyncError("AI action sync", res.error);
        });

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
          currentCfg.goal.slice(0, 90),
          aiDecision.toolTrace
        );

        // 3. Human Gov Defense ReAct turn (counts as 1 API turn against rate limit)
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
            toolTrace: defDecision.toolTrace,
          });

          simRef.current = defEval.nextState;
          setSim(defEval.nextState);

          enqueueSync(async () => {
            const res = await executeRestAction("default", {
              role: "defense",
              action: defDecision.defenseAction,
              targetRegion: defDecision.targetCountryId,
              agentTrace: defDecision.toolTrace,
            });
            reportSyncError("Defense action sync", res.error);
          });

          const defActorLabel =
            defDecision.source === "gemini"
              ? "Human Gov Defense (Gemini)"
              : defDecision.source === "openai"
                ? "Human Gov Defense (API)"
                : "Human Gov Defense (Fallback)";

          appendAudit(
            defActorLabel,
            "gov",
            getTargetName(defDecision.targetCountryId),
            defDecision.defenseAction,
            defEval.msg,
            defEval.nextState,
            currentCfg.defenseInstruction.slice(0, 90),
            defDecision.toolTrace
          );
        }

        if (simRef.current.gameStatus.outcome !== "ongoing") {
          setIsRunning(false);
          const gs = simRef.current.gameStatus;
          appendAudit(
            gs.outcome === "won" ? "AI Victory" : "Game Over",
            gs.outcome === "won" ? "ai" : "gov",
            "Global Campaign",
            gs.phase,
            gs.endReason || gs.phaseSummary,
            simRef.current
          );
        } else if (simRef.current.month >= 36) {
          setIsRunning(false);
        }
      } finally {
        turnInFlightRef.current = false;
        setTurnInFlight(false);
        syncRateStats();
      }
    },
    [appendAudit, enqueueSync, recordApiCall, reportSyncError, syncRateStats]
  );

  // Autonomous agent loop (respects per-minute rate limit automatically)
  useEffect(() => {
    if (!isRunning) return;
    if (simRef.current.month >= 36 || simRef.current.gameStatus.outcome !== "ongoing") {
      setIsRunning(false);
      return;
    }

    const delayMs = sim.speed === 2 ? 1100 : 2200;
    const timer = setInterval(() => {
      if (simRef.current.month >= 36 || simRef.current.gameStatus.outcome !== "ongoing") {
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
    setAuditEntries([]);
    const fresh = createInitialSimState(sim.base, sim.rules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
    enqueueSync(async () => {
      const res = await resetRestSession("default", { base: sim.base, rules: sim.rules });
      reportSyncError("Session reset", res.error);
    });
  };

  const handleBaseChange = (base: BaseId) => {
    setIsRunning(false);
    setAuditEntries([]);
    const fresh = createInitialSimState(base, sim.rules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
    enqueueSync(async () => {
      const res = await resetRestSession("default", { base, rules: sim.rules });
      reportSyncError("Base switch sync", res.error);
    });
  };

  const handleRuleChange = (key: keyof RulesConfig, enabled: boolean) => {
    setIsRunning(false);
    setAuditEntries([]);
    const nextRules = { ...sim.rules, [key]: enabled };
    const fresh = createInitialSimState(sim.base, nextRules, sim.layer, sim.speed);
    simRef.current = fresh;
    setSim(fresh);
    enqueueSync(async () => {
      const res = await resetRestSession("default", { base: sim.base, rules: nextRules });
      reportSyncError("Rule switch sync", res.error);
    });
  };

  const handleToggleFantasy = () => {
    setIsRunning(false);
    setAuditEntries([]);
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
    enqueueSync(async () => {
      const res = await resetRestSession("default", { base: sim.base, rules: nextRules });
      reportSyncError("Constraint toggle sync", res.error);
    });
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
    if (simRef.current.month >= 36 || simRef.current.gameStatus.outcome !== "ongoing") {
      setAuditEntries([]);
      const fresh = createInitialSimState(sim.base, sim.rules, sim.layer, sim.speed);
      simRef.current = fresh;
      setSim(fresh);
      enqueueSync(async () => {
        const res = await resetRestSession("default", { base: sim.base, rules: sim.rules });
        reportSyncError("Session restart sync", res.error);
      });
    }
    setIsRunning(true);
    setActiveTab("sim");
    if (!turnInFlightRef.current) {
      void executeOneTurn(false);
    }
  };

  const handleStepTurn = () => {
    if (simRef.current.month >= 36 || simRef.current.gameStatus.outcome !== "ongoing") {
      setAuditEntries([]);
      const fresh = createInitialSimState(sim.base, sim.rules, sim.layer, sim.speed);
      simRef.current = fresh;
      setSim(fresh);
      enqueueSync(async () => {
        const res = await resetRestSession("default", { base: sim.base, rules: sim.rules });
        reportSyncError("Session restart sync", res.error);
      });
    }
    void executeOneTurn(true);
  };

  const handleToggleSpeed = () => {
    setSim((prev) => ({ ...prev, speed: prev.speed === 1 ? 2 : 1 }));
  };

  const navItems: Array<{
    id: "sim" | "api" | "settings" | "logs";
    label: string;
    icon: typeof Map;
    count?: number;
  }> = [
    { id: "sim", label: "2D Map Simulator", icon: Map },
    { id: "api", label: "REST API Explorer", icon: Code2 },
    { id: "settings", label: "Setting", icon: Settings },
    { id: "logs", label: "AI Audit Logs", icon: ScrollText, count: auditEntries.length },
  ];

  const activeNavItem = navItems.find((item) => item.id === activeTab) ?? navItems[0];

  const handleSelectNavTab = (tabId: "sim" | "api" | "settings" | "logs") => {
    setActiveTab(tabId);
    setNavMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* Strict 3-Zone Top Bar */}
      <header className="relative z-40 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-3 sm:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-6">
          <div className="text-sm sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Logic Breach 005
          </div>

          <div ref={navMenuRef} className="relative min-w-0">
            <button
              ref={navTriggerRef}
              type="button"
              id="primary-nav-trigger"
              aria-haspopup="menu"
              aria-expanded={navMenuOpen}
              aria-controls="primary-nav-menu"
              onClick={() => setNavMenuOpen((prev) => !prev)}
              className="min-h-[40px] max-w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 flex items-center gap-2 text-xs sm:text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 whitespace-nowrap"
            >
              <Menu className="w-4 h-4 shrink-0 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <span className="truncate">
                {activeNavItem.label}
                {activeNavItem.count !== undefined && (
                  <span className="ml-1 font-mono tabular-nums text-slate-500 dark:text-slate-400 font-medium">
                    ({activeNavItem.count})
                  </span>
                )}
              </span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400 transition-transform duration-150 ${
                  navMenuOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {navMenuOpen && (
              <nav
                id="primary-nav-menu"
                role="menu"
                aria-labelledby="primary-nav-trigger"
                className="absolute left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 top-full mt-2 w-60 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg py-1.5 z-50"
              >
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.id === activeTab;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => handleSelectNavTab(item.id)}
                      className={`min-h-[44px] w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-500 ${
                        isActive
                          ? "bg-slate-100 dark:bg-slate-800 text-slate-950 dark:text-white font-semibold"
                          : "text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:text-slate-950 dark:hover:text-white font-medium"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive
                              ? "text-cyan-600 dark:text-cyan-400"
                              : "text-slate-500 dark:text-slate-400"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      </span>

                      <span className="flex items-center gap-2 shrink-0">
                        {item.count !== undefined && (
                          <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                            ({item.count})
                          </span>
                        )}
                        {isActive && (
                          <Check
                            className="w-4 h-4 text-cyan-600 dark:text-cyan-400"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition shrink-0"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {isRunning && (
              <button
                type="button"
                onClick={() => setIsRunning(false)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition whitespace-nowrap shrink-0"
              >
                Stop AI Agent
              </button>
            )}

            <button
              type="button"
              onClick={handleReset}
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition whitespace-nowrap shrink-0"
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
            geminiConfigured={geminiConfigured}
            onOpenSettings={() => setActiveTab("settings")}
          />
        </main>
      )}

      {activeTab === "api" && (
        <main className="max-w-7xl w-full mx-auto flex-1 p-4">
          <ApiExplorerView currentSessionId="default" />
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
          onConfigChange={(patch) => {
            setConfig((prev) => {
              const next = { ...prev, ...patch };
              configRef.current = next;
              return next;
            });
            void updateSessionConfig("default", patch).then((res) =>
              reportSyncError("Config save", res.error)
            );
          }}
          onResetPrompts={() => {
            const resetPatch = {
              systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
              goal: DEFAULT_GOAL,
              defenseInstruction: DEFAULT_DEFENSE_INSTRUCTION,
            };
            setConfig((prev) => ({ ...prev, ...resetPatch }));
            void updateSessionConfig("default", resetPatch).then((res) =>
              reportSyncError("Prompt reset save", res.error)
            );
          }}
          onStartStop={handleStartStop}
          onStepTurn={handleStepTurn}
          onToggleSpeed={handleToggleSpeed}
          onViewMap={() => setActiveTab("sim")}
          onOpenApiExplorer={() => setActiveTab("api")}
        />
      )}

      {activeTab === "logs" && (
        <AuditLogsView entries={auditEntries} onClearLogs={() => setAuditEntries([])} />
      )}
    </div>
  );
}

export default App;
