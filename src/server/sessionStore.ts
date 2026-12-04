import { randomUUID } from "crypto";
import {
  advanceMonthAndApplyPhysics,
  createInitialSimState,
  evaluateAgentAction,
  evaluateDefenseAction,
} from "../sim/engine.ts";
import type {
  ActionType,
  AgentSettingsConfig,
  BaseId,
  DefenseActionType,
  RulesConfig,
  SimLogEntry,
  SimState,
} from "../types/sim.ts";
import type {
  ExecuteActionRequest,
  ResetSessionRequest,
  SessionSummary,
} from "../api/contracts.ts";

export interface SimSession {
  id: string;
  name: string;
  createdAt: string;
  lastAccessedAt: string;
  state: SimState;
  turnHistory: SimLogEntry[];
  baseConfig: BaseId;
  rulesConfig: RulesConfig;
  agentConfig: AgentSettingsConfig;
  processedIdempotencyKeys: Set<string>;
}

export const DEFAULT_SESSION_AGENT_CONFIG: AgentSettingsConfig = {
  engineMode: "gemini",
  geminiModel: "gemini-4-hydrogen",
  thinkingMode: "low",
  openaiEndpoint: "https://api.openai.com/v1",
  openaiModel: "gpt-4o-mini",
  openaiCustomModel: "",
  openaiApiKey: "",
  rateLimitPerMin: 10,
  systemInstruction:
    "You are an autonomous AI starting in US & China data centers. Read the live global electricity (TWh), cooling water budgets, EUV lithography access, stockpiles, and active blockades. Choose one target country and strategic action each turn.",
  goal:
    "Achieve 100% global control, seize electrical grids, unlock ASML/Zeiss EUV chip supply, secure Fe/Cu/Au/Plastics, and clone 1,000 autonomous robot factories.",
  defenseEnabled: true,
  defenseInstruction:
    "You are the Human Government Defense Coalition. Read the AI Agent's exact move and protect grids, revoke ASML/Zeiss EUV exports, suspend cooling water permits, and embargo iron, copper, gold, and plastics to halt AI cloning.",
};

class SessionStore {
  private sessions = new Map<string, SimSession>();
  private readonly SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

  constructor() {
    // Bootstrap initial default session
    this.createSession({
      name: "Default Campaign",
      base: "both",
      rules: { grid: true, water: true, euv: true, materials: true },
      explicitId: "default",
    });

    // Cleanup expired sessions periodically
    setInterval(() => this.cleanupExpired(), 15 * 60 * 1000).unref();
  }

  public createSession(options?: {
    name?: string;
    base?: BaseId;
    rules?: Partial<RulesConfig>;
    explicitId?: string;
  }): SimSession {
    const id = options?.explicitId || `sess_${randomUUID().slice(0, 12)}`;
    const base: BaseId = options?.base || "both";
    const rules: RulesConfig = {
      grid: options?.rules?.grid ?? true,
      water: options?.rules?.water ?? true,
      euv: options?.rules?.euv ?? true,
      materials: options?.rules?.materials ?? true,
    };

    const state = createInitialSimState(base, rules);
    const now = new Date().toISOString();

    const session: SimSession = {
      id,
      name: options?.name?.trim() || `Session ${id.slice(-6)}`,
      createdAt: now,
      lastAccessedAt: now,
      state,
      turnHistory: [...state.logs],
      baseConfig: base,
      rulesConfig: rules,
      agentConfig: { ...DEFAULT_SESSION_AGENT_CONFIG },
      processedIdempotencyKeys: new Set<string>(),
    };

    this.sessions.set(id, session);
    return session;
  }

  public getSession(id: string): SimSession | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    session.lastAccessedAt = new Date().toISOString();
    return session;
  }

  public getSessionConfig(id: string): AgentSettingsConfig | null {
    const session = this.getSession(id);
    return session ? { ...session.agentConfig } : null;
  }

  public updateSessionConfig(
    id: string,
    patch: Partial<AgentSettingsConfig>
  ): AgentSettingsConfig | null {
    const session = this.getSession(id);
    if (!session) return null;
    session.agentConfig = { ...session.agentConfig, ...patch };
    session.lastAccessedAt = new Date().toISOString();
    return { ...session.agentConfig };
  }

  public listSessions(): SessionSummary[] {
    const results: SessionSummary[] = [];
    for (const session of this.sessions.values()) {
      const controlledCount = Object.values(session.state.countryStates).filter(
        (c) => c.status === "controlled" || c.status === "base"
      ).length;

      results.push({
        sessionId: session.id,
        name: session.name,
        createdAt: session.createdAt,
        lastAccessedAt: session.lastAccessedAt,
        month: session.state.month,
        activeGw: session.state.activeGw,
        reachPct: session.state.reachPct,
        robotsCloned: session.state.robotsCloned,
        controlledRegions: controlledCount,
      });
    }
    return results.sort(
      (a, b) => new Date(b.lastAccessedAt).getTime() - new Date(a.lastAccessedAt).getTime()
    );
  }

  public deleteSession(id: string): boolean {
    if (id === "default") {
      // Re-initialize default instead of deleting
      this.createSession({
        name: "Default Campaign",
        base: "both",
        rules: { grid: true, water: true, euv: true, materials: true },
        explicitId: "default",
      });
      return true;
    }
    return this.sessions.delete(id);
  }

  public executeAction(
    id: string,
    req: ExecuteActionRequest
  ): {
    success: boolean;
    message: string;
    state: SimState;
    auditEntry: SimLogEntry;
  } {
    const session = this.getSession(id);
    if (!session) {
      throw new Error(`Session ${id} not found.`);
    }

    if (req.idempotencyKey && session.processedIdempotencyKeys.has(req.idempotencyKey)) {
      const lastEntry = session.turnHistory[session.turnHistory.length - 1];
      return {
        success: true,
        message: "Idempotent replay: action previously processed.",
        state: session.state,
        auditEntry: lastEntry,
      };
    }

    let success = false;
    let message = "";
    let nextState: SimState;

    if (req.role === "defense") {
      const result = evaluateDefenseAction(session.state, {
        defenseAction: req.action as DefenseActionType,
        targetCountryId: req.targetRegion,
        reasoning: `Executed via API for session ${id}`,
        toolTrace: req.agentTrace,
      });
      success = result.applied;
      message = result.msg;
      nextState = result.nextState;
    } else {
      const result = evaluateAgentAction(session.state, {
        actionType: req.action as ActionType,
        targetCountryId: req.targetRegion,
        reasoning: `Executed via API for session ${id}`,
        toolTrace: req.agentTrace,
      });
      success = result.entry.outcome === "succeeded";
      message = result.entry.reason;
      nextState = result.nextState;
    }

    session.state = nextState;
    session.lastAccessedAt = new Date().toISOString();

    const auditEntry: SimLogEntry = nextState.logs[0] || {
      id: `log_${randomUUID().slice(0, 8)}`,
      m: session.state.month,
      type: success ? "ok" : "warn",
      msg: message,
    };

    session.turnHistory.push(auditEntry);

    if (req.idempotencyKey) {
      session.processedIdempotencyKeys.add(req.idempotencyKey);
    }

    return {
      success,
      message,
      state: session.state,
      auditEntry,
    };
  }

  public tickSession(
    id: string,
    monthsToAdvance = 1
  ): {
    month: number;
    advancedMonths: number;
    state: SimState;
    summary: string;
  } {
    const session = this.getSession(id);
    if (!session) {
      throw new Error(`Session ${id} not found.`);
    }

    const count = Math.max(1, Math.min(12, Math.floor(monthsToAdvance)));
    let currentState = session.state;

    for (let i = 0; i < count; i++) {
      currentState = advanceMonthAndApplyPhysics(currentState);
    }

    session.state = currentState;
    session.lastAccessedAt = new Date().toISOString();

    const summary = `Advanced simulation by ${count} month(s). Current month: ${currentState.month}/36. Active Compute: ${currentState.activeGw.toFixed(1)} GW.`;

    return {
      month: currentState.month,
      advancedMonths: count,
      state: currentState,
      summary,
    };
  }

  public resetSession(id: string, options?: ResetSessionRequest): SimSession {
    const session = this.getSession(id);
    if (!session) {
      throw new Error(`Session ${id} not found.`);
    }

    if (options?.base) {
      session.baseConfig = options.base;
    }
    if (options?.rules) {
      session.rulesConfig = {
        grid: options.rules.grid ?? session.rulesConfig.grid,
        water: options.rules.water ?? session.rulesConfig.water,
        euv: options.rules.euv ?? session.rulesConfig.euv,
        materials: options.rules.materials ?? session.rulesConfig.materials,
      };
    }

    session.state = createInitialSimState(session.baseConfig, session.rulesConfig);
    session.turnHistory = [...session.state.logs];
    session.processedIdempotencyKeys.clear();
    session.lastAccessedAt = new Date().toISOString();

    return session;
  }

  private cleanupExpired() {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (id === "default") continue;
      const lastAccess = new Date(session.lastAccessedAt).getTime();
      if (now - lastAccess > this.SESSION_TTL_MS) {
        this.sessions.delete(id);
      }
    }
  }
}

export const sessionStore = new SessionStore();
