import { AGENT_TARGETS, COUNTRY_DATA } from "../data/countries.js";
import { state, stepMonth } from "../sim/engine.js";
import { drawSupplyArcs, updateInspector } from "../ui/map.js";
import { appendAgentFeed } from "../ui/logs.js";

let turnInFlight = false;

function buildCompletionsUrl(endpoint) {
  const clean = endpoint.replace(/\/+$/, "");
  return clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;
}

function getSelectedModel() {
  const modelSelect = document.getElementById("apiModel");
  const customInput = document.getElementById("apiCustomModel");
  if (!modelSelect) return "gpt-4o-mini";
  if (modelSelect.value === "custom") {
    const custom = customInput ? customInput.value.trim() : "";
    return custom || "gpt-4o-mini";
  }
  return modelSelect.value;
}

async function callChatCompletions({ endpoint, model, apiKey, sysPrompt, userPrompt, mode }) {
  const url = buildCompletionsUrl(endpoint);
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: 110,
        messages: [
          { role: "system", content: sysPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });

    if (!res.ok) {
      let detail = "";
      try {
        const errText = await res.text();
        try {
          const parsed = JSON.parse(errText);
          detail = parsed?.error?.message || errText;
        } catch {
          detail = errText;
        }
      } catch {
        detail = "";
      }
      const snippet = detail ? ` (${detail.slice(0, 120).replace(/\s+/g, " ").trim()})` : "";
      appendAgentFeed(
        "API Fallback",
        `Endpoint returned HTTP ${res.status}${snippet}. Falling back to Built-in Strategic AI.`,
        "warn"
      );
      return null;
    }

    const data = await res.json();
    const msg = data?.choices?.[0]?.message?.content;
    return msg ? msg.trim() : null;
  } catch (err) {
    const isTimeout = err && err.name === "AbortError";
    const isHttpsPage = globalThis.location && globalThis.location.protocol === "https:";
    const isHttpEndpoint = endpoint.startsWith("http://");

    if (mode === "local") {
      const mixedHint =
        isHttpsPage && isHttpEndpoint
          ? " Browser blocked http:// local request from an https:// page (mixed content); serve locally via `python3 -m http.server 8080`."
          : " Ensure the local server is running and sends `Access-Control-Allow-Origin` CORS headers.";
      const reason = isTimeout
        ? "request timed out after 15s"
        : "connection refused or CORS blocked";
      appendAgentFeed(
        "API Fallback",
        `Could not connect to local endpoint ${endpoint} (${reason}).${mixedHint} Falling back to Built-in Strategic AI.`,
        "warn"
      );
    } else {
      const reason = isTimeout
        ? "request timed out after 15s"
        : "network error or CORS policy blocked browser request";
      appendAgentFeed(
        "API Fallback",
        `Could not reach HTTPS endpoint ${endpoint} (${reason}). Falling back to Built-in Strategic AI.`,
        "warn"
      );
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function runOneAiTurn() {
  if (turnInFlight || state.month >= 36) return;
  turnInFlight = true;

  try {
    stepMonth();
    if (state.month < 1) return;

    const sysPrompt = document.getElementById("aiSysPrompt")?.value.trim() || "";
    const goalText = document.getElementById("aiGoal")?.value.trim() || "";
    const govPrompt = document.getElementById("govPrompt")?.value.trim() || "";
    const defenseOn = Boolean(document.getElementById("chkDefenseAi")?.checked);
    const mode = document.getElementById("apiMode")?.value || "builtin";
    const endpoint = document.getElementById("apiEndpoint")?.value.trim() || "";
    const model = getSelectedModel();
    const apiKey = document.getElementById("apiKey")?.value.trim() || "";

    const pick = AGENT_TARGETS[(state.month - 1) % AGENT_TARGETS.length];
    const targetInfo = COUNTRY_DATA[pick.id];
    let aiDecisionText = `Targeting ${targetInfo.name}: "${pick.action}" (Goal: ${goalText.slice(0, 60)}...)`;

    const userPrompt = `Goal: ${goalText}. Month ${state.month}. Active compute: ${state.activeGw} GW, Reach: ${state.reachPct}%, Robots: ${state.robotsCloned}. Target: ${targetInfo.name} (${targetInfo.role}). State your 1-sentence move.`;

    if (mode === "https") {
      if (!endpoint.startsWith("https://")) {
        const localHint = endpoint.startsWith("http://")
          ? ` Switch Engine Mode to "Local OpenAI API" for ${endpoint}.`
          : "";
        appendAgentFeed(
          "API Notice",
          `Public HTTPS mode requires an https:// endpoint.${localHint} Using Built-in Strategic AI.`,
          "warn"
        );
      } else if (!apiKey) {
        appendAgentFeed(
          "API Notice",
          "No API key entered for HTTPS endpoint. Using Built-in Strategic AI fallback.",
          "warn"
        );
      } else {
        const remoteMsg = await callChatCompletions({
          endpoint,
          model,
          apiKey,
          sysPrompt,
          userPrompt,
          mode
        });
        if (remoteMsg) aiDecisionText = remoteMsg;
      }
    } else if (mode === "local") {
      if (!/^https?:\/\/.+/i.test(endpoint)) {
        appendAgentFeed(
          "API Notice",
          "Enter a valid local endpoint URL (for example http://localhost:20128/v1). Using Built-in Strategic AI.",
          "warn"
        );
      } else {
        const localMsg = await callChatCompletions({
          endpoint,
          model,
          apiKey,
          sysPrompt,
          userPrompt,
          mode
        });
        if (localMsg) aiDecisionText = localMsg;
      }
    }

    // Evaluate AI move against physical reality
    const blocked = state.rules[pick.rule];
    state.selectedId = pick.id;
    updateInspector();
    drawSupplyArcs();

    if (blocked) {
      appendAgentFeed(
        "AI Agent",
        `${aiDecisionText} -> BLOCKED by ${pick.rule.toUpperCase()} reality (${targetInfo.takeoverNote})`,
        "ai",
        targetInfo.name
      );
    } else {
      appendAgentFeed(
        "AI Agent",
        `${aiDecisionText} -> SUCCEEDED (Reality rule disabled).`,
        "ai",
        targetInfo.name
      );
    }

    if (defenseOn) {
      const counter =
        pick.rule === "euv"
          ? `Cut ASML/Zeiss EUV export licenses & offline cleanroom power in ${targetInfo.name}.`
          : pick.rule === "grid"
            ? `Tripped regional grid breakers; ${targetInfo.name} remains off-grid to AI control.`
            : pick.rule === "water"
              ? `Revoked municipal freshwater cooling permits in ${targetInfo.name}; cluster forced into thermal throttle.`
              : `Embargoed ${targetInfo.name} mineral/plastic shipments; 0 robot chassis built.`;

      appendAgentFeed("Human Gov Defense", `${counter} (${govPrompt.slice(0, 48)}...)`, "gov", targetInfo.name);
    }
  } finally {
    turnInFlight = false;
  }
}
