// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AgentConfigPanel } from "./AgentConfigPanel.tsx";
import { DEFAULT_CONFIG, makeSim } from "./testUtils.tsx";

function renderPanel(
  config = DEFAULT_CONFIG,
  extra: Partial<Parameters<typeof AgentConfigPanel>[0]> = {}
) {
  const handlers = {
    onConfigChange: vi.fn(),
    onResetPrompts: vi.fn(),
    onStartStop: vi.fn(),
    onStepTurn: vi.fn(),
    onToggleSpeed: vi.fn(),
    onViewMap: vi.fn(),
    onOpenApiExplorer: vi.fn(),
  };
  const utils = render(
    <AgentConfigPanel
      config={config}
      sim={makeSim()}
      geminiConfigured
      isRunning={false}
      turnInFlight={false}
      callsLastMin={0}
      rateLimitWaitSec={0}
      {...handlers}
      {...extra}
    />
  );
  return { ...utils, handlers };
}

describe("AgentConfigPanel", () => {
  it("renders the form with the default Gemini engine selected", () => {
    renderPanel();
    expect(screen.getByText(/AI Takeover Agent vs\. Human Gov Defense/)).toBeTruthy();
    expect(screen.getByLabelText("AI Engine Mode")).toBeTruthy();
    expect((screen.getByLabelText("AI Engine Mode") as HTMLSelectElement).value).toBe("gemini");
    // The default system instruction, goal and defense prompts are prefilled.
    expect((screen.getByLabelText("AI System Instructions (Tools, Actions & API Contract)") as HTMLTextAreaElement).value).toBe("sys");
    expect((screen.getByLabelText("AI Goal / Objective") as HTMLTextAreaElement).value).toBe("win");
    expect((screen.getByLabelText(/Human Gov Defense Instructions/) as HTMLTextAreaElement).value).toBe("defend");
  });

  it("emits engineMode changes from the select (controlled: re-render reveals fields)", () => {
    const { handlers } = renderPanel();
    fireEvent.change(screen.getByLabelText("AI Engine Mode"), { target: { value: "openai" } });
    expect(handlers.onConfigChange).toHaveBeenCalledWith({ engineMode: "openai" });
    // Re-render with the parent's updated config: openai fieldset appears.
    renderPanel({ ...DEFAULT_CONFIG, engineMode: "openai" });
    expect(screen.getByLabelText("Custom Endpoint (/v1)")).toBeTruthy();
    expect(screen.getByLabelText("Model Picker")).toBeTruthy();
    expect(screen.getByLabelText(/Custom Endpoint Key/)).toBeTruthy();
  });

  it("switches to the deterministic fallback engine and shows its note", () => {
    const { handlers } = renderPanel();
    fireEvent.change(screen.getByLabelText("AI Engine Mode"), { target: { value: "fallback" } });
    expect(handlers.onConfigChange).toHaveBeenCalledWith({ engineMode: "fallback" });
    // Parent updates config on the next render; assert the fallback fieldset.
    renderPanel({ ...DEFAULT_CONFIG, engineMode: "fallback" });
    expect(screen.getByText(/Deterministic strategic evaluation runs locally/)).toBeTruthy();
  });

  it("clamps the rate limit input to the 1..240 range", () => {
    const { handlers } = renderPanel();
    const input = screen.getByLabelText("API Rate Limit (calls / min)") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    expect(handlers.onConfigChange).toHaveBeenCalledWith({ rateLimitPerMin: 1 });
    fireEvent.change(input, { target: { value: "9999" } });
    expect(handlers.onConfigChange).toHaveBeenLastCalledWith({ rateLimitPerMin: 240 });
    fireEvent.change(input, { target: { value: "abc" } });
    expect(handlers.onConfigChange).toHaveBeenLastCalledWith({ rateLimitPerMin: 1 });
  });

  it("fires start/stop and step handlers from the run controls", () => {
    const { handlers } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Start AI Agent/ }));
    expect(handlers.onStartStop).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Run 1 AI Turn/ }));
    expect(handlers.onStepTurn).toHaveBeenCalledTimes(1);
  });

  it("updates thinking mode and defense toggle via onConfigChange", () => {
    const { handlers } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "High" }));
    expect(handlers.onConfigChange).toHaveBeenLastCalledWith({ thinkingMode: "high" });
    fireEvent.click(screen.getByLabelText("Human Gov Defense AI"));
    expect(handlers.onConfigChange).toHaveBeenLastCalledWith({ defenseEnabled: false });
  });

  it("edits the system instruction via the textarea", () => {
    const { handlers } = renderPanel();
    fireEvent.change(screen.getByLabelText("AI System Instructions (Tools, Actions & API Contract)"), {
      target: { value: "behave badly" },
    });
    expect(handlers.onConfigChange).toHaveBeenLastCalledWith({ systemInstruction: "behave badly" });
  });

  it("resets prompts and opens the map/API explorer", () => {
    const { handlers } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Reset Defaults/ }));
    expect(handlers.onResetPrompts).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Open REST API Explorer/ }));
    expect(handlers.onOpenApiExplorer).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /View 2D Map Simulator/ }));
    expect(handlers.onViewMap).toHaveBeenCalledTimes(1);
  });
});
