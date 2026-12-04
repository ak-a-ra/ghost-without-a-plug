import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  isGeminiConfigured,
  runGeminiAgentTurn,
  runGeminiDefenseTurn,
} from "./src/server/geminiService.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.use(express.json({ limit: "2mb" }));

app.get("/api/agent/status", (_req, res) => {
  res.json({ geminiConfigured: isGeminiConfigured() });
});

app.post("/api/agent/gemini/turn", async (req, res) => {
  try {
    const { model, thinkingMode, systemInstruction, goal, simulationJson } = req.body ?? {};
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
    const { model, thinkingMode, defenseInstruction, aiMoveJson, simulationJson } = req.body ?? {};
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

app.post("/api/agent/openai", async (req, res) => {
  try {
    const { endpoint, model, apiKey, systemPrompt, userPrompt } = req.body ?? {};
    if (typeof endpoint !== "string" || typeof model !== "string" || typeof userPrompt !== "string") {
      return res.status(400).json({ error: "Missing endpoint, model, or prompt." });
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(endpoint.trim());
    } catch {
      return res.status(400).json({ error: "Invalid endpoint URL." });
    }

    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      return res.status(400).json({ error: "Endpoint must use http:// or https://." });
    }

    if (parsedUrl.hostname === "169.254.169.254" || parsedUrl.hostname === "metadata.google.internal") {
      return res.status(403).json({ error: "Disallowed endpoint host." });
    }

    const clean = endpoint.trim().replace(/\/+$/, "");
    const targetUrl = clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (typeof apiKey === "string" && apiKey.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const upstream = await fetch(targetUrl, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: 300,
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

      const data = JSON.parse(rawText);
      const content = data?.choices?.[0]?.message?.content;
      if (!content || typeof content !== "string") {
        return res.status(502).json({ error: "Upstream endpoint returned empty message content." });
      }
      return res.json({ content: content.trim() });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const msg = isAbort
      ? "Custom endpoint request timed out after 15s."
      : err instanceof Error
        ? err.message
        : "Failed to reach custom OpenAI-compatible endpoint.";
    return res.status(502).json({ error: msg });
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
