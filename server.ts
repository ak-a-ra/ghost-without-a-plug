import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  isGeminiConfigured,
  runGeminiAgentTurn,
  runGeminiDefenseTurn,
} from "./src/server/geminiService.ts";
import {
  parseOpenAiResponsePayload,
  runOpenAiReActTurn,
  validateOpenAiEndpointUrl,
} from "./src/server/openaiService.ts";

import { v1Router } from "./src/server/v1Router.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.use(express.json({ limit: "2mb" }));

// Mount contract-first REST API routes
app.use("/api/v1", v1Router);

app.get("/api/agent/status", (_req, res) => {
  res.json({ geminiConfigured: isGeminiConfigured() });
});

app.post("/api/agent/gemini/turn", async (req, res) => {
  try {
    const { model, thinkingMode, systemInstruction, goal, simulationJson, simState } = req.body ?? {};
    if (typeof systemInstruction !== "string" || typeof simulationJson !== "string") {
      return res.status(400).json({ error: "Invalid request payload." });
    }
    const decision = await runGeminiAgentTurn({
      model: typeof model === "string" ? model : undefined,
      thinkingMode:
        thinkingMode === "none" || thinkingMode === "low" || thinkingMode === "mid" || thinkingMode === "high"
          ? thinkingMode
          : undefined,
      systemInstruction,
      goal: typeof goal === "string" ? goal : "",
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    const status = (err as { statusCode?: number; status?: number })?.statusCode ||
      (err as { status?: number })?.status ||
      500;
    const message = err instanceof Error ? err.message : "Gemini API call failed.";
    return res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  }
});

app.post("/api/agent/gemini/defense", async (req, res) => {
  try {
    const { model, thinkingMode, defenseInstruction, aiMoveJson, simulationJson, simState } = req.body ?? {};
    if (typeof defenseInstruction !== "string" || typeof aiMoveJson !== "string" || typeof simulationJson !== "string") {
      return res.status(400).json({ error: "Invalid defense request payload." });
    }
    const decision = await runGeminiDefenseTurn({
      model: typeof model === "string" ? model : undefined,
      thinkingMode:
        thinkingMode === "none" || thinkingMode === "low" || thinkingMode === "mid" || thinkingMode === "high"
          ? thinkingMode
          : undefined,
      defenseInstruction,
      aiMoveJson,
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    const status = (err as { statusCode?: number; status?: number })?.statusCode ||
      (err as { status?: number })?.status ||
      500;
    const message = err instanceof Error ? err.message : "Gemini Defense API call failed.";
    return res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
  }
});

app.post("/api/agent/openai/turn", async (req, res) => {
  try {
    const { endpoint, model, apiKey, systemInstruction, goal, simulationJson, simState } = req.body ?? {};
    if (
      typeof endpoint !== "string" ||
      typeof model !== "string" ||
      typeof systemInstruction !== "string" ||
      typeof simulationJson !== "string"
    ) {
      return res.status(400).json({ error: "Missing endpoint, model, systemInstruction, or simulationJson." });
    }

    const decision = await runOpenAiReActTurn({
      endpoint,
      model,
      apiKey: typeof apiKey === "string" ? apiKey : undefined,
      role: "ai",
      systemInstruction,
      goal: typeof goal === "string" ? goal : "",
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    const status = (err as { statusCode?: number })?.statusCode || 502;
    const message = err instanceof Error ? err.message : "OpenAI ReAct turn failed.";
    return res.status(status >= 400 && status < 600 ? status : 502).json({ error: message });
  }
});

app.post("/api/agent/openai/defense", async (req, res) => {
  try {
    const { endpoint, model, apiKey, defenseInstruction, aiMoveJson, simulationJson, simState } = req.body ?? {};
    if (
      typeof endpoint !== "string" ||
      typeof model !== "string" ||
      typeof defenseInstruction !== "string" ||
      typeof aiMoveJson !== "string" ||
      typeof simulationJson !== "string"
    ) {
      return res.status(400).json({ error: "Missing defense request parameters." });
    }

    const decision = await runOpenAiReActTurn({
      endpoint,
      model,
      apiKey: typeof apiKey === "string" ? apiKey : undefined,
      role: "defense",
      systemInstruction: defenseInstruction,
      aiMoveJson,
      simulationJson,
      simState: simState && typeof simState === "object" ? simState : undefined,
    });
    return res.json({ decision });
  } catch (err: unknown) {
    const status = (err as { statusCode?: number })?.statusCode || 502;
    const message = err instanceof Error ? err.message : "OpenAI Defense ReAct turn failed.";
    return res.status(status >= 400 && status < 600 ? status : 502).json({ error: message });
  }
});

app.post("/api/agent/openai", async (req, res) => {
  try {
    const { endpoint, model, apiKey, systemPrompt, userPrompt } = req.body ?? {};
    if (typeof endpoint !== "string" || typeof model !== "string" || typeof userPrompt !== "string") {
      return res.status(400).json({ error: "Missing endpoint, model, or prompt." });
    }

    const targetUrl = validateOpenAiEndpointUrl(endpoint);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (typeof apiKey === "string" && apiKey.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);

    try {
      const upstream = await fetch(targetUrl, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: 1200,
          stream: false,
          messages: [
            { role: "system", content: typeof systemPrompt === "string" ? systemPrompt : "" },
            { role: "user", content: userPrompt },
          ],
        }),
      });

      const rawText = await upstream.text();
      if (!upstream.ok) {
        let detail = rawText;
        try {
          const parsedErr = JSON.parse(rawText);
          detail = parsedErr?.error?.message || rawText;
        } catch {
          // keep rawText
        }
        return res.status(upstream.status).json({
          error: `Upstream endpoint returned HTTP ${upstream.status}: ${String(detail).slice(0, 180)}`,
        });
      }

      const data = parseOpenAiResponsePayload(rawText);
      const content = data?.choices?.[0]?.message?.content;
      if (!content || typeof content !== "string") {
        return res.status(502).json({ error: "Upstream endpoint returned empty message content." });
      }
      return res.json({ content: content.trim() });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: unknown) {
    const status = (err as { statusCode?: number })?.statusCode;
    const isAbort = err instanceof Error && err.name === "AbortError";
    const msg = isAbort
      ? "Custom endpoint request timed out after 90s."
      : err instanceof Error
        ? err.message
        : "Failed to reach custom OpenAI-compatible endpoint.";
    return res.status(status && status >= 400 && status < 600 ? status : 502).json({ error: msg });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === "production";
  const distPath = path.resolve(__dirname, "dist");

  if (!isProd || !fs.existsSync(path.join(distPath, "index.html"))) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });
}

startServer();
