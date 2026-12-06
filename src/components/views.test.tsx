// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AuditLogsView } from "./AuditLogsView.tsx";
import { RoadmapView } from "./RoadmapView.tsx";
import { ApiExplorerView } from "./ApiExplorerView.tsx";
import type { AuditLogEntry } from "../types/sim.ts";

const AI_ENTRY: AuditLogEntry = {
  id: "evt-ai",
  month: 2,
  actor: "AI Agent",
  style: "ai",
  target: "China",
  compute: "96.2",
  reach: "8.1",
  actionTag: "seize_grid",
  text: "Seized grid of China.",
  promptSummary: "grid saturation",
  toolTrace: [
    { step: 1, tool: "inspect_country", argsSummary: "countryId=156", resultSummary: "China online" },
    { step: 2, tool: "commit_decision", argsSummary: "seize_grid", resultSummary: "applied" },
  ],
};

const GOV_ENTRY: AuditLogEntry = {
  id: "evt-gov",
  month: 2,
  actor: "Gov Defense",
  style: "gov",
  target: "Netherlands",
  compute: "102.0",
  reach: "7.4",
  actionTag: "mineral_embargo",
  text: "Embargoed EUV exports from Netherlands.",
};

describe("AuditLogsView", () => {
  it("shows an empty-state row and disabled toolbar when there are no entries", () => {
    render(<AuditLogsView entries={[]} onClearLogs={() => {}} />);
    expect(screen.getByText(/No matching AI audit log entries yet/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Copy Markdown Logs/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Clear Logs/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText("Filter audit log actor")).toBeTruthy();
  });

  it("renders table rows for entries with prompt focus and ReAct trace", () => {
    render(<AuditLogsView entries={[AI_ENTRY, GOV_ENTRY]} onClearLogs={() => {}} />);
    expect(screen.getByText("Seized grid of China.")).toBeTruthy();
    expect(screen.getByText("Embargoed EUV exports from Netherlands.")).toBeTruthy();
    expect(screen.getByText(/Prompt focus: grid saturation/)).toBeTruthy();
    expect(screen.getByText(/ReAct Tool Trace \(2 steps\)/)).toBeTruthy();
    // Month column is "Mo {month}" (both entries are month 2 → two cells).
    expect(screen.getAllByText("Mo 2")).toHaveLength(2);
  });

  it("filters entries by actor style via the select", () => {
    render(<AuditLogsView entries={[AI_ENTRY, GOV_ENTRY]} onClearLogs={() => {}} />);
    const select = screen.getByLabelText("Filter audit log actor") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "gov" } });
    expect(screen.queryByText("Seized grid of China.")).toBeNull();
    expect(screen.getByText("Embargoed EUV exports from Netherlands.")).toBeTruthy();
  });

  it("clears via onClearLogs and copies markdown with a toast", async () => {
    const onClearLogs = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<AuditLogsView entries={[AI_ENTRY, GOV_ENTRY]} onClearLogs={onClearLogs} />);

    fireEvent.click(screen.getByRole("button", { name: /Clear Logs/ }));
    expect(onClearLogs).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Copy Markdown Logs/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const md = writeText.mock.calls[0][0] as string;
    expect(md).toContain("| Month | Actor | Target");
    expect(md).toContain("| Mo 2 | AI Agent | China | 96.2 GW / 8.1% | seize_grid |");
    // ReAct trace is inlined as a [Tools: ...] suffix on the entry row.
    expect(md).toContain("[Tools: inspect_country(countryId=156)");
    expect(await screen.findByText(/Copied AI Audit Logs to clipboard/)).toBeTruthy();
  });
});

describe("RoadmapView", () => {
  it("renders all 8 milestones under the all filter with counts", () => {
    render(<RoadmapView onViewMap={() => {}} />);
    expect(screen.getByRole("button", { name: /All Milestones \(8\)/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Live Now \(1\)/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Next · Neutral Events \(3\)/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Later \(4\)/ })).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(8);
  });

  it("filters to only the live milestone and shows its status label", () => {
    render(<RoadmapView onViewMap={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Live Now \(1\)/ }));
    const articles = screen.getAllByRole("article");
    expect(articles).toHaveLength(1);
    expect(screen.getByText("Two-Actor Adversarial Engine & 4-Gate Physics")).toBeTruthy();
    expect(screen.getByText("LIVE NOW")).toBeTruthy();
  });

  it("returns to the map simulator via the header button", () => {
    const onViewMap = vi.fn();
    render(<RoadmapView onViewMap={onViewMap} />);
    fireEvent.click(screen.getByRole("button", { name: /Back to 2D Map Simulator/ }));
    expect(onViewMap).toHaveBeenCalledTimes(1);
  });
});

describe("ApiExplorerView", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(opts: { keys?: unknown[]; sessions?: unknown[] } = {}) {
    const fetchMock = vi.fn(async (url: string) => {
      const json = url.includes("/admin/keys")
        ? { keys: opts.keys ?? [] }
        : { sessions: opts.sessions ?? [] };
      return new Response(JSON.stringify(json), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("renders the contract banner, endpoint list, and key management form", async () => {
    const fetchMock = stubFetch();
    render(<ApiExplorerView />);
    expect(screen.getByText("Simulation REST API Explorer")).toBeTruthy();
    expect(screen.getByText("12 operations")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Mint Token/ })).toBeTruthy();
    // refreshData fires on mount: one fetch for keys + one for sessions.
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(fetchMock.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual(
      expect.arrayContaining(["/api/v1/admin/keys", "/api/v1/sim/sessions"])
    );
  });

  it("lists registered keys from the fetch response with a revoke action", async () => {
    stubFetch({
      keys: [
        { id: "key_abc", name: "Benchmark Agent", key: "lb_live_abc••••", rateLimit: 30, totalCalls: 12 },
      ],
    });
    render(<ApiExplorerView />);
    await waitFor(() => expect(screen.getByText("Benchmark Agent")).toBeTruthy());
    expect(screen.getByText(/lb_live_abc•••• · 30 req\/min · 12 calls/)).toBeTruthy();
    expect(screen.getByTitle("Revoke key")).toBeTruthy();
  });

  it("selects the Execute Action endpoint, prefilling its default body, and sends the request", async () => {
    const fetchMock = stubFetch();
    render(<ApiExplorerView />);
    fireEvent.click(screen.getByRole("button", { name: /Execute Action/ }));
    const ta = document.querySelector("textarea") as HTMLTextAreaElement;
    expect(ta.value).toContain("seize_grid");
    fireEvent.click(screen.getByRole("button", { name: /Send Request/ }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c: unknown[]) => String(c[0]).includes("/actions"))).toBe(true)
    );
  });

  it("resolves {sessionId} paths against currentSessionId in the target bar", () => {
    stubFetch();
    render(<ApiExplorerView currentSessionId="sess_custom_1" />);
    // Default active endpoint is /meta (no session path). Switch to Get Session State.
    fireEvent.click(screen.getByRole("button", { name: /Get Session State/ }));
    // The URL bar resolves {sessionId} to the currentSessionId prop.
    expect(screen.getByText("/sim/sessions/sess_custom_1")).toBeTruthy();
    // The Target Session select renders (options: default + any fetched sessions).
    expect(document.querySelector("select")).toBeTruthy();
  });
});
