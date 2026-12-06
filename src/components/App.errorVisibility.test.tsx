// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "../App.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
});

function problemResponse(status: number, code: string, detail: string) {
  return new Response(
    JSON.stringify({
      type: `https://logic-breach.dev/errors/${code.toLowerCase()}`,
      title: code,
      status,
      code,
      detail,
      instance: "/api/v1/sim/sessions/default/tick",
    }),
    { status, headers: { "Content-Type": "application/problem+json" } }
  );
}

describe("App — e03s03 error visibility", () => {
  it("surfaces ProblemDetails from REST sync failures in BottomDock and AuditLogsView (throttled)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/api/v1/ai/status")) {
        return new Response(JSON.stringify({ geminiConfigured: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/tick")) {
        return problemResponse(503, "SERVICE_UNAVAILABLE", "session store unavailable");
      }
      if (target.includes("/actions")) {
        return new Response(JSON.stringify({ success: true, message: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/config")) {
        return new Response(JSON.stringify({ config: undefined }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    // Trigger 1 Turn twice to verify ProblemDetails surfacing and deduplication/throttling
    fireEvent.click(screen.getByText("1 Turn"));
    await waitFor(() => {
      expect(screen.getByText(/session store unavailable/)).toBeTruthy();
    });

    fireEvent.click(screen.getByText("1 Turn"));
    // Wait for second tick call to complete
    await waitFor(() => {
      const tickCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/tick"));
      expect(tickCalls.length).toBeGreaterThanOrEqual(2);
    });

    // Open AI Audit Logs view and verify the surfaced error appears only once (throttled)
    fireEvent.click(screen.getByRole("button", { name: /2D Map Simulator/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /AI Audit Logs/i }));
    const matches = screen.getAllByText(/session store unavailable/);
    expect(matches).toHaveLength(1);
  }, 15_000);

  // story: e05s02
  it("does not surface an API Sync warning when an AI turn is blocked (HTTP 200 outcome: 'blocked')", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/api/v1/ai/status")) {
        return new Response(JSON.stringify({ geminiConfigured: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/actions")) {
        return new Response(
          JSON.stringify({
            success: false,
            outcome: "blocked",
            message: "EUV restriction blocked move",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    fireEvent.click(screen.getByText("1 Turn"));

    await waitFor(() => {
      const actionCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/actions"));
      expect(actionCalls.length).toBeGreaterThanOrEqual(1);
    });

    expect(screen.queryByText(/API Sync/)).toBeNull();
    expect(screen.queryByText(/AI action sync failed/)).toBeNull();
  }, 15_000);

  // story: e05s02
  it("serializes session sync mutations so tick/action wait for an in-flight reset", async () => {
    let resolveReset!: () => void;
    const resetGate = new Promise<void>((resolve) => {
      resolveReset = resolve;
    });
    const order: string[] = [];

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/api/v1/ai/status")) {
        return new Response(JSON.stringify({ geminiConfigured: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/reset")) {
        order.push("reset:start");
        await resetGate;
        order.push("reset:end");
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target.includes("/tick")) {
        order.push("tick");
      }
      if (target.includes("/actions")) {
        order.push("action");
      }
      return new Response(JSON.stringify({ success: true, message: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    fireEvent.click(screen.getByText("Reset"));
    fireEvent.click(screen.getByText("1 Turn"));

    await waitFor(() => {
      expect(order).toContain("reset:start");
    });
    // While reset is in-flight, neither tick nor action should start
    expect(order).not.toContain("tick");
    expect(order).not.toContain("action");

    resolveReset();

    await waitFor(() => {
      expect(order).toContain("tick");
    });
    expect(order.indexOf("reset:end")).toBeLessThan(order.indexOf("tick"));
  }, 15_000);
});
