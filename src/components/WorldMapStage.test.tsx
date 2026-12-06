// @vitest-environment jsdom
import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { WorldMapStage } from "./WorldMapStage.tsx";
import { DEFAULT_CONFIG, makeSim } from "./testUtils.tsx";

afterEach(cleanup);

beforeAll(() => {
  // jsdom lacks ResizeObserver; the component only reads rect dimensions.
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
    ResizeObserverStub;
});

const BASE_PROPS = () => ({
  sim: makeSim(),
  theme: "dark" as const,
  config: DEFAULT_CONFIG,
  isRunning: false,
  turnInFlight: false,
  callsLastMin: 0,
  rateLimitWaitSec: 0,
  onSelectCountry: vi.fn(),
  onBaseChange: vi.fn(),
  onRuleChange: vi.fn(),
  onToggleFantasy: vi.fn(),
  onLayerChange: vi.fn(),
  onStartStop: vi.fn(),
  onStepTurn: vi.fn(),
  onToggleSpeed: vi.fn(),
});

describe("WorldMapStage", () => {
  it("renders HUD with phase label, Start AI button, and 1 Turn step button", () => {
    const props = BASE_PROPS();
    render(<WorldMapStage {...props} />);
    expect(screen.getByText("Start AI")).toBeTruthy();
    expect(screen.getByText("1 Turn")).toBeTruthy();
    // Speed control shows the sim speed.
    expect(screen.getByText("1x")).toBeTruthy();
  });

  it("shows Stop while running and Restart when the game is over", () => {
    const props = BASE_PROPS();
    const { rerender } = render(<WorldMapStage {...props} isRunning />);
    expect(screen.getByText("Stop")).toBeTruthy();

    rerender(
      <WorldMapStage
        {...props}
        sim={makeSim({ gameStatus: { ...makeSim().gameStatus, outcome: "game_over" } })}
      />
    );
    expect(screen.getByText("Restart")).toBeTruthy();
  });

  it("renders base toggle buttons and fires onBaseChange", () => {
    const onBaseChange = vi.fn();
    render(<WorldMapStage {...BASE_PROPS()} onBaseChange={onBaseChange} />);
    // The same labels appear in both the HUD grid and the rules drawer;
    // scope to buttons and take the first HUD instance.
    fireEvent.click(screen.getAllByRole("button", { name: "China Only" })[0]);
    expect(onBaseChange).toHaveBeenCalledWith("cn");
    // All three base options render as buttons.
    expect(screen.getAllByRole("button", { name: "US + CN" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "US Only" }).length).toBeGreaterThan(0);
  });

  it("renders layer toggle buttons and fires onLayerChange", () => {
    const onLayerChange = vi.fn();
    render(<WorldMapStage {...BASE_PROPS()} onLayerChange={onLayerChange} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Water" })[0]);
    expect(onLayerChange).toHaveBeenCalledWith("water");
  });

  it("renders an SVG map surface", () => {
    const { container } = render(<WorldMapStage {...BASE_PROPS()} />);
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("shows rate-limit wait when rateLimitWaitSec > 0", () => {
    render(<WorldMapStage {...BASE_PROPS()} rateLimitWaitSec={7} />);
    expect(screen.getByText(/Wait 7s/)).toBeTruthy();
  });
});
