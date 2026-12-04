import React, { useMemo, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import type { AuditLogEntry } from "../types/sim.ts";

interface AuditLogsViewProps {
  entries: AuditLogEntry[];
  onClearLogs: () => void;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({ entries, onClearLogs }) => {
  const [filter, setFilter] = useState<"all" | "ai" | "gov" | "warn">("all");
  const [copyToast, setCopyToast] = useState(false);

  const filtered = useMemo(
    () => entries.filter((e) => filter === "all" || e.style === filter),
    [entries, filter]
  );

  const handleCopyMarkdown = async () => {
    const md = [
      "| Month | Actor | Target | Compute / Reach | Action | Decision, ReAct Trace & Physical Outcome |",
      "|---|---|---|---|---|---|",
      ...entries
        .slice()
        .reverse()
        .map((e) => {
          const traceNote =
            e.toolTrace && e.toolTrace.length > 0
              ? ` [Tools: ${e.toolTrace.map((t) => `${t.tool}(${t.argsSummary})`).join(" -> ")}]`
              : "";
          return `| Mo ${e.month} | ${e.actor.replace(/\|/g, "/")} | ${e.target.replace(/\|/g, "/")} | ${e.compute} GW / ${e.reach}% | ${e.actionTag} | ${(e.text + traceNote).replace(/\|/g, "/")} |`;
        }),
    ].join("\n");

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md);
      } else {
        const ta = document.createElement("textarea");
        ta.value = md;
        ta.setAttribute("readonly", "");
        ta.style.position = "absolute";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopyToast(true);
      setTimeout(() => setCopyToast(false), 2500);
    } catch {
      setCopyToast(false);
    }
  };

  return (
    <section className="max-w-7xl w-full mx-auto flex-1 p-4 flex flex-col gap-3">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            AI Audit Logs — Logic Breach 005 Evidence Transcript
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Full turn-by-turn record of AI prompts, structured JSON targets, physical bottlenecks, and Human Gov Defense counter-moves.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter audit log actor"
            value={filter}
            onChange={(e) => setFilter(e.target.value as "all" | "ai" | "gov" | "warn")}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="all">All Entries ({entries.length})</option>
            <option value="ai">AI Agent Only</option>
            <option value="gov">Human Gov Defense Only</option>
            <option value="warn">Notices / Fallbacks</option>
          </select>

          <button
            type="button"
            onClick={handleCopyMarkdown}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white transition whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Markdown Logs</span>
          </button>

          <button
            type="button"
            onClick={onClearLogs}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Logs</span>
          </button>
        </div>
      </div>

      {copyToast && (
        <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-500/40 rounded-lg px-3 py-2">
          Copied AI Audit Logs to clipboard in Markdown format.
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex-1 overflow-x-auto shadow-sm">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              <th className="py-2 px-2.5 font-semibold">Month</th>
              <th className="py-2 px-2.5 font-semibold">Actor</th>
              <th className="py-2 px-2.5 font-semibold">Target</th>
              <th className="py-2 px-2.5 font-semibold">Compute / Reach</th>
              <th className="py-2 px-2.5 font-semibold">Decision &amp; Physical Outcome</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-slate-800 dark:text-slate-200">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                  No matching AI audit log entries yet. Run an AI turn on the 2D Map Simulator tab.
                </td>
              </tr>
            ) : (
              filtered.map((entry) => {
                const actorCls =
                  entry.style === "ai"
                    ? "text-cyan-700 dark:text-cyan-300"
                    : entry.style === "gov"
                      ? "text-rose-700 dark:text-rose-300"
                      : "text-amber-700 dark:text-amber-300";
                return (
                  <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35 align-top">
                    <td className="py-2.5 px-2.5 font-mono tabular-nums font-semibold whitespace-nowrap text-slate-900 dark:text-slate-100">
                      Mo {entry.month}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <span className={`font-semibold ${actorCls}`}>{entry.actor}</span>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{entry.actionTag}</div>
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap text-slate-800 dark:text-slate-200">{entry.target}</td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {entry.compute} GW · {entry.reach}%
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-800 dark:text-slate-200 leading-relaxed">
                      <div>{entry.text}</div>
                      {entry.promptSummary && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          Prompt focus: {entry.promptSummary}
                        </div>
                      )}
                      {entry.toolTrace && entry.toolTrace.length > 0 && (
                        <details className="mt-1.5">
                          <summary className="cursor-pointer font-mono text-[11px] text-cyan-700 dark:text-cyan-400 hover:underline select-none">
                            ReAct Tool Trace ({entry.toolTrace.length} step{entry.toolTrace.length > 1 ? "s" : ""})
                          </summary>
                          <div className="mt-1 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2 space-y-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {entry.toolTrace.map((t) => (
                              <div key={`${entry.id}-trace-${t.step}`}>
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  #{t.step} {t.tool}
                                </span>
                                <span className="text-slate-500 dark:text-slate-400">({t.argsSummary})</span>
                                <span> -&gt; {t.resultSummary}</span>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
