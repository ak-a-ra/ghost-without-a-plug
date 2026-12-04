import { state } from "../sim/engine.js";

export const agentLogEntries = [];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderFullLogPage() {
  const badge = document.getElementById("logCountBadge");
  if (badge) badge.textContent = String(agentLogEntries.length);

  const filterEl = document.getElementById("logFilter");
  const tbody = document.getElementById("fullLogTable");
  if (!filterEl || !tbody) return;

  const filter = filterEl.value;
  const filtered = agentLogEntries.filter((e) => filter === "all" || e.style === filter);

  if (filtered.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="py-6 text-center text-slate-500">No matching AI log entries yet.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((e) => {
      const badgeCls =
        e.style === "ai"
          ? "bg-cyan-500/20 text-cyan-300"
          : e.style === "gov"
            ? "bg-rose-500/20 text-rose-300"
            : "bg-amber-500/20 text-amber-300";

      return `<tr class="hover:bg-slate-800/40">
        <td class="py-2 px-2 font-semibold whitespace-nowrap">Mo ${escapeHtml(e.month)}</td>
        <td class="py-2 px-2 whitespace-nowrap"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${badgeCls}">${escapeHtml(e.actor)}</span></td>
        <td class="py-2 px-2 whitespace-nowrap text-slate-300">${escapeHtml(e.target)}</td>
        <td class="py-2 px-2 whitespace-nowrap text-slate-400">${escapeHtml(e.compute)} GW · ${escapeHtml(e.reach)}%</td>
        <td class="py-2 px-2 text-slate-200">${escapeHtml(e.text)}</td>
      </tr>`;
    })
    .join("");
}

export function appendAgentFeed(actor, text, style, targetName = "-") {
  const feed = document.getElementById("agentFeed");
  if (feed) {
    if (feed.querySelector('[data-placeholder="true"]')) {
      feed.innerHTML = "";
    }
    const cls =
      style === "ai"
        ? "border-cyan-500/40 bg-cyan-950/30 text-cyan-200"
        : style === "gov"
          ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
          : "border-amber-500/40 bg-amber-950/30 text-amber-200";

    const row = document.createElement("div");
    row.className = `border ${cls} rounded px-2.5 py-1.5`;
    row.innerHTML = `<span class="font-bold">[Mo ${escapeHtml(state.month)} · ${escapeHtml(actor)}]</span> ${escapeHtml(text)}`;
    feed.prepend(row);
  }

  agentLogEntries.unshift({
    month: state.month,
    actor,
    style,
    target: targetName,
    compute: state.activeGw.toFixed(1),
    reach: state.reachPct.toFixed(1),
    text
  });
  renderFullLogPage();
}

export function buildMarkdownLogs() {
  return [
    "| Month | Actor | Target | Compute / Reach | Decision & Outcome |",
    "|---|---|---|---|---|"
  ]
    .concat(
      agentLogEntries
        .slice()
        .reverse()
        .map(
          (e) =>
            `| Mo ${e.month} | ${String(e.actor).replace(/\|/g, "/")} | ${String(e.target).replace(/\|/g, "/")} | ${e.compute} GW / ${e.reach}% | ${String(e.text).replace(/\|/g, "/")} |`
        )
    )
    .join("\n");
}

export function copyMarkdownLogs() {
  const md = buildMarkdownLogs();
  const showToast = () => {
    const toast = document.getElementById("copyToast");
    if (!toast) return;
    toast.classList.remove("hidden");
    setTimeout(() => toast.classList.add("hidden"), 2500);
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(md)
      .then(showToast)
      .catch(() => {
        fallbackCopy(md);
        showToast();
      });
  } else {
    fallbackCopy(md);
    showToast();
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "absolute";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(ta);
  }
}

export function clearLogs() {
  agentLogEntries.length = 0;
  const feed = document.getElementById("agentFeed");
  if (feed) {
    feed.innerHTML =
      '<div data-placeholder="true" class="border border-slate-800 bg-slate-950 rounded px-2.5 py-1.5 text-slate-400">Logs cleared. Run an AI turn to record new entries.</div>';
  }
  renderFullLogPage();
}

export function initLogControls() {
  const filterEl = document.getElementById("logFilter");
  const clearBtn = document.getElementById("btnClearLogs");
  const copyBtn = document.getElementById("btnCopyLogs");

  if (filterEl) filterEl.addEventListener("change", renderFullLogPage);
  if (clearBtn) clearBtn.addEventListener("click", clearLogs);
  if (copyBtn) copyBtn.addEventListener("click", copyMarkdownLogs);
}
