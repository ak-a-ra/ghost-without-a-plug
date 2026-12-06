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
});
