// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BottomDock } from "./BottomDock.tsx";
import type { AuditLogEntry } from "../types/sim.ts";
import { DEFAULT_CONFIG, makeSim } from "./testUtils.tsx";

const ENTRY: AuditLogEntry = {
  id: "evt-1",
  month: 3,
  actor: "AI Agent",
  style: "ai",
  target: "China",
  compute: "120.5",
  reach: "12.4",
  actionTag: "seize_grid",
  text: "Seized grid control of China.",
};

const GOV_ENTRY: AuditLogEntry = {
  ...ENTRY,
  id: "evt-2",
  actor: "Gov Defense",
  style: "gov",
  actionTag: "mineral_embargo",
  text: "Embargoed EUV exports from China.",
};

function renderDock(
  feedEntries: AuditLogEntry[] = [ENTRY, GOV_ENTRY],
  extra: { geminiConfigured?: boolean } = {}
) {
  const onOpenSettings = vi.fn();
  const utils = render(
    <BottomDock
      sim={makeSim()}
      config={DEFAULT_CONFIG}
      feedEntries={feedEntries}
      onOpenSettings={onOpenSettings}
      {...extra}
    />
  );
  return { ...utils, onOpenSettings };
}

describe("BottomDock", () => {
  it("defaults to the inspector tab with the selected region and verdict", () => {
    renderDock();
    expect(screen.getByText(/Country Inspector/)).toBeTruthy();
    // Verdict panel renders with month-0 breakout text.
    expect(screen.getByText(/Breakout Ready at Month 0/)).toBeTruthy();
    // The 4-gate tab button shows OPEN/LOCKED state (count lives in a nested
    // span, so assert via accessible name which includes nested text).
    expect(screen.getByRole("button", { name: /4-Gate Cloning & Decay \(LOCKED\)/ })).toBeTruthy();
  });

  it("switches to the feed tab and lists the given log entries", () => {
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: /Action Feed & Event Log \(2\)/ }));
    expect(screen.getByText(/AI & Human Defense Action Feed/)).toBeTruthy();
    expect(screen.getByText("Seized grid control of China.")).toBeTruthy();
    expect(screen.getByText("Embargoed EUV exports from China.")).toBeTruthy();
  });

  it("shows an empty-feed hint when no entries are given", () => {
    renderDock([]);
    fireEvent.click(screen.getByRole("button", { name: /Action Feed & Event Log \(0\)/ }));
    expect(screen.getByText(/execute turns/)).toBeTruthy();
  });

  it("switches to the 4-gate tab showing the gate items", () => {
    renderDock();
    fireEvent.click(screen.getByText(/4-Gate Cloning/));
    expect(screen.getByText(/\(a\) Grid Power/)).toBeTruthy();
    expect(screen.getByText(/\(b\) Cooling Water/)).toBeTruthy();
  });

  it("opens the settings panel via the Agent Settings button", () => {
    const { onOpenSettings } = renderDock();
    fireEvent.click(screen.getByText("Agent Settings"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("shows a Gemini no-key fallback badge when the engine is unconfigured", () => {
    renderDock([], { geminiConfigured: false });
    fireEvent.click(screen.getByText(/Action Feed/));
    expect(screen.getByText(/Gemini · low \(No key · Fallback active\)/)).toBeTruthy();
  });

  it("shows the configured Gemini badge when a key is present", () => {
    renderDock([], { geminiConfigured: true });
    fireEvent.click(screen.getByText(/Action Feed/));
    // "Gemini · low" exact, without the no-key suffix.
    const badges = screen.getAllByText(/Gemini · low/);
    expect(badges.length).toBe(1);
    expect(badges[0].textContent).toBe("Gemini · low");
  });

  it("surfaces warning/ProblemDetails notices visibly on the default inspector tab and feed tab", () => {
    const warnEntry: AuditLogEntry = {
      ...ENTRY,
      id: "evt-warn",
      actor: "API Sync",
      style: "warn",
      target: "-",
      actionTag: "sync_error",
      text: "Session tick failed (HTTP 503): circuit breaker open",
    };
    renderDock([warnEntry]);
    // Visible immediately on the default inspector tab without switching tabs:
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText(/Session tick failed \(HTTP 503\)/)).toBeTruthy();
  });
});
