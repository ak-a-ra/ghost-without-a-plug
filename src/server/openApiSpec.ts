export function getOpenApiSpec() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Logic Breach 005 — Physical Infrastructure Simulation API",
      version: "1.0.0",
      description:
        "Contract-first REST API for Logic Breach 005. Controls global simulation sessions, physical infrastructure constraints (power, cooling water, EUV lithography, minerals), autonomous AI actions, and defense counter-moves.",
      contact: {
        name: "Logic Breach Engineering",
        url: "https://logic-breach.dev",
      },
    },
    servers: [
      {
        url: "/api/v1",
        description: "Primary v1 API Server",
      },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "API Key (lb_live_...)",
          description: "Enter your Bearer API key or use the default development key.",
        },
      },
      schemas: {
        ProblemDetails: {
          type: "object",
          required: ["type", "title", "status", "detail", "instance"],
          properties: {
            type: { type: "string", format: "uri" },
            title: { type: "string" },
            status: { type: "integer" },
            detail: { type: "string" },
            instance: { type: "string" },
            code: { type: "string" },
            invalidParams: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  reason: { type: "string" },
                },
              },
            },
            timestamp: { type: "string", format: "date-time" },
          },
        },
        CreateSessionRequest: {
          type: "object",
          properties: {
            name: { type: "string", example: "Autonomous Test Benchmark" },
            base: { type: "string", enum: ["both", "us", "cn"], default: "both" },
            rules: {
              type: "object",
              properties: {
                grid: { type: "boolean", default: true },
                water: { type: "boolean", default: true },
                euv: { type: "boolean", default: true },
                materials: { type: "boolean", default: true },
              },
            },
          },
        },
        ExecuteActionRequest: {
          type: "object",
          required: ["role", "action", "targetRegion"],
          properties: {
            role: { type: "string", enum: ["ai", "defense"] },
            action: {
              type: "string",
              enum: [
                "seize_grid",
                "secure_euv",
                "mine_resource",
                "clone_robots",
                "cyber_persuasion",
                "cut_euv_exports",
                "trip_grid_breakers",
                "revoke_water_permit",
                "mineral_embargo",
              ],
            },
            targetRegion: { type: "string", example: "840" },
            idempotencyKey: { type: "string", example: "turn-month-01-uuid" },
          },
        },
        TickSessionRequest: {
          type: "object",
          properties: {
            months: { type: "integer", minimum: 1, maximum: 12, default: 1 },
            idempotencyKey: { type: "string" },
          },
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      "/sim/sessions": {
        get: {
          summary: "List active simulation sessions",
          responses: {
            "200": { description: "Array of session summaries" },
            "401": { description: "Missing Bearer Token" },
          },
        },
        post: {
          summary: "Create a new simulation session",
          requestBody: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CreateSessionRequest" },
              },
            },
          },
          responses: {
            "201": { description: "Session created" },
            "400": { description: "Invalid payload parameters" },
          },
        },
      },
      "/sim/sessions/{id}": {
        get: {
          summary: "Get current state of simulation session",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "Full simulation state" },
            "404": { description: "Session not found" },
          },
        },
        delete: {
          summary: "Delete session",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "204": { description: "Session deleted" },
            "404": { description: "Session not found" },
          },
        },
      },
      "/sim/sessions/{id}/actions": {
        post: {
          summary: "Execute an AI agent turn or defense move against session",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ExecuteActionRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Action evaluated and recorded (succeeded or physics-blocked)" },
            "400": { description: "Invalid action or parameters" },
            "409": { description: "Non-mutating simulation constraint conflict" },
          },
        },
      },
      "/sim/sessions/{id}/tick": {
        post: {
          summary: "Advance simulation month and run physical physics equations",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/TickSessionRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Month advanced successfully" },
          },
        },
      },
      "/sim/sessions/{id}/config": {
        get: {
          summary: "Retrieve AI agent settings, models, and prompts for this session",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "Current session AI configuration" },
            "404": { description: "Session not found" },
          },
        },
        put: {
          summary: "Update AI agent prompts, model, or defense rules on this session",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    systemInstruction: { type: "string" },
                    goal: { type: "string" },
                    defenseInstruction: { type: "string" },
                    defenseEnabled: { type: "boolean" },
                    geminiModel: { type: "string" },
                    thinkingMode: { type: "string", enum: ["none", "low", "mid", "high"] },
                    rateLimitPerMin: { type: "integer" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Configuration updated" },
          },
        },
      },
      "/admin/keys": {
        get: {
          summary: "List registered API keys and usage quotas",
          responses: {
            "200": { description: "Key records list" },
          },
        },
        post: {
          summary: "Mint a new Bearer API key",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name"],
                  properties: {
                    name: { type: "string" },
                    rateLimit: { type: "integer", default: 30 },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "Key minted" },
          },
        },
      },
    },
  };
}
