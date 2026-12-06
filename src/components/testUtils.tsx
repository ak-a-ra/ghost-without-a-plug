// Shared fixtures for component tests.
// @vitest-environment jsdom
import { createInitialSimState } from "../sim/engine.ts";
import type { AgentSettingsConfig, SimState } from "../types/sim.ts";

export const DEFAULT_CONFIG: AgentSettingsConfig = {
  engineMode: "gemini",
  geminiModel: "gemini-4-hydrogen",
  thinkingMode: "low",
  openaiEndpoint: "https://api.openai.com/v1",
  openaiModel: "gpt-4o-mini",
  openaiCustomModel: "",
  openaiApiKey: "",
  rateLimitPerMin: 10,
  systemInstruction: "sys",
  goal: "win",
  defenseEnabled: true,
  defenseInstruction: "defend",
};

export function makeSim(over: Partial<SimState> = {}): SimState {
  return { ...createInitialSimState(), ...over };
}

export const noop = () => {};
