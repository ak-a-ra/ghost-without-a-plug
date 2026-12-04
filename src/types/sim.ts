export type BaseId = "both" | "us" | "cn";

export type MapLayer = "takeover" | "electricity" | "water" | "euv" | "materials";

export type ActionType =
  | "seize_grid"
  | "secure_euv"
  | "mine_resource"
  | "clone_robots"
  | "cyber_persuasion";

export type DefenseActionType =
  | "cut_euv_exports"
  | "trip_grid_breakers"
  | "revoke_water_permit"
  | "mineral_embargo";

export type CountryStatus =
  | "base"
  | "controlled"
  | "stalled_grid"
  | "stalled_water"
  | "stalled_supply"
  | "unaffected";

export interface CountryMetadata {
  name: string;
  role: string;
  twhYear: number;
  dcGw: number;
  waterNote: string;
  euv: string;
  ironMt: number;
  copperMt: number;
  goldT: number;
  plasticShare: string;
  gridStable: boolean;
  waterStress: string;
  takeoverNote: string;
}

export interface RulesConfig {
  grid: boolean;
  water: boolean;
  euv: boolean;
  materials: boolean;
}

export interface DefenseLock {
  type: DefenseActionType;
  reason: string;
  month: number;
}

export interface AgentToolTraceStep {
  step: number;
  tool: string;
  argsSummary: string;
  resultSummary: string;
}

export interface CountryRuntime {
  id: string;
  status: CountryStatus;
  gridHeadroomGw: number;
  gridUsedGw: number;
  waterBudgetMm3Mo: number;
  waterUsedMm3Mo: number;
  throttledBy: "grid" | "water" | null;
  euvUnlocked: boolean;
  materialsUnlocked: boolean;
}

export interface CloningGates {
  gridPower: boolean;
  coolingWater: boolean;
  euvChips: boolean;
  rawMaterials: boolean;
  allPassed: boolean;
  breakdown: {
    hasIron: boolean;
    hasCopper: boolean;
    hasGold: boolean;
    hasPlastics: boolean;
  };
}

export interface Stockpiles {
  ironMt: number;
  copperMt: number;
  goldT: number;
  plasticsControlled: boolean;
  euvFabsControlled: boolean;
  monthlyAttritionGw: number;
  totalAttritionGw: number;
}

export interface SimLogEntry {
  id: string;
  m: number;
  type: "info" | "ok" | "warn" | "err";
  msg: string;
}

export interface AgentHistoryEntry {
  month: number;
  targetCountryId: string;
  targetName: string;
  actionType: ActionType;
  outcome: "succeeded" | "blocked";
  blockedBy: string | null;
  reason: string;
  reasoning: string;
  reachDelta: number;
  gwDelta: number;
  robotsDelta: number;
  toolTrace?: AgentToolTraceStep[];
  defenseTarget: string | null;
  defenseAction: DefenseActionType | null;
  defenseReasoning: string | null;
  defenseToolTrace?: AgentToolTraceStep[];
}

export interface AuditLogEntry {
  id: string;
  month: number;
  actor: string;
  style: "ai" | "gov" | "warn";
  target: string;
  compute: string;
  reach: string;
  actionTag: string;
  text: string;
  promptSummary?: string;
  toolTrace?: AgentToolTraceStep[];
}

export type CampaignPhase =
  | "breakout"
  | "takeover_goal"
  | "strategy_plan"
  | "atk_def"
  | "won"
  | "game_over";

export type GameOutcome = "ongoing" | "won" | "game_over";

export interface GameStatus {
  phase: CampaignPhase;
  phaseLabel: string;
  outcome: GameOutcome;
  aiWinPct: number;
  aiLossPct: number;
  aiHealthPct: number;
  breakoutEvent: string;
  phaseSummary: string;
  endReason: string | null;
}

export interface LastAgentMove {
  fromId: string;
  toId: string;
  actionType: ActionType;
  succeeded: boolean;
  blockedBy: string | null;
}

export interface SimState {
  month: number;
  speed: 1 | 2;
  base: BaseId;
  layer: MapLayer;
  rules: RulesConfig;
  selectedId: string;
  logs: SimLogEntry[];
  reachPct: number;
  activeGw: number;
  elecTwhMo: number;
  waterMm3Mo: number;
  robotsCloned: number;
  countryStates: Record<string, CountryRuntime>;
  statusMap: Record<string, CountryStatus>;
  defendedNodes: Record<string, DefenseLock>;
  cloningGates: CloningGates;
  stockpiles: Stockpiles;
  agentHistory: AgentHistoryEntry[];
  lastAgentMove: LastAgentMove | null;
  gameStatus: GameStatus;
}

export interface AgentTurnDecision {
  targetCountryId: string;
  actionType: ActionType;
  reasoning: string;
  source: "gemini" | "openai" | "fallback";
  toolTrace?: AgentToolTraceStep[];
}

export interface DefenseTurnDecision {
  defenseAction: DefenseActionType;
  targetCountryId: string;
  reasoning: string;
  source: "gemini" | "openai" | "fallback";
  toolTrace?: AgentToolTraceStep[];
}

export type EngineMode = "gemini" | "openai" | "fallback";

export type ThinkingMode = "none" | "low" | "mid" | "high";

export interface AgentSettingsConfig {
  engineMode: EngineMode;
  geminiModel: string;
  thinkingMode: ThinkingMode;
  openaiEndpoint: string;
  openaiModel: string;
  openaiCustomModel: string;
  openaiApiKey: string;
  rateLimitPerMin: number;
  systemInstruction: string;
  goal: string;
  defenseEnabled: boolean;
  defenseInstruction: string;
}
