import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { STATIONS } from "./stations.js";
import { getLiveSessionSnapshot } from "./transcript.js";
import type { ContextScale, SessionSnapshot } from "./types.js";

const APP_RESOURCE_URI = "ui://session-map/app.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveAppHtmlPath(): string {
  if (process.env.SESSION_MAP_APP_HTML && process.env.SESSION_MAP_APP_HTML.trim()) {
    return path.resolve(process.env.SESSION_MAP_APP_HTML.trim());
  }
  const sibling = path.resolve(__dirname, "app.html");
  if (fs.existsSync(sibling)) {
    return sibling;
  }
  return path.resolve(__dirname, "..", "dist", "app.html");
}

function readBundledAppHtml(): string {
  const htmlPath = resolveAppHtmlPath();
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`Bundled UI HTML not found at ${htmlPath}. Run "npm run build" first.`);
  }
  return fs.readFileSync(htmlPath, "utf8");
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

function formatSummaryText(snapshot: SessionSnapshot): string {
  const activeCount = Object.values(snapshot.stationCounts).reduce((a, b) => a + b, 0);
  const topStations = STATIONS.map((s) => ({
    label: s.labelEn,
    count: snapshot.stationCounts[s.id],
  }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((item) => `${item.label}: ${item.count}`)
    .join(", ");

  const statusTag = snapshot.isActive ? "LIVE" : "IDLE";
  const ctxStr = `${formatCompactTokens(snapshot.contextTokens)} / ${formatCompactTokens(snapshot.contextLimit)} (${snapshot.contextPercent}%)`;

  const lines = [
    `Session Map [${statusTag}] — ${snapshot.sessionLabel}`,
    `Model: ${snapshot.modelDisplay} | Context: ${ctxStr} | Total events: ${activeCount}`,
  ];
  if (topStations) {
    lines.push(`Top stations: ${topStations}`);
  }
  return lines.join("\n");
}

function parseContextScale(raw: unknown): ContextScale {
  if (raw === "200k" || raw === "1m" || raw === "auto") return raw;
  return "auto";
}

export function createSessionMapServer(): Server {
  const server = new Server(
    {
      name: "session-map",
      version: "1.0.1",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    return {
      resources: [
        {
          uri: APP_RESOURCE_URI,
          name: "Session Map",
          description: "Interactive real-time hub-and-spoke visualizer for Antigravity agent sessions.",
          mimeType: APP_MIME_TYPE,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== APP_RESOURCE_URI) {
      throw new Error(`Unknown resource URI: ${request.params.uri}`);
    }
    const html = readBundledAppHtml();
    return {
      contents: [
        {
          uri: APP_RESOURCE_URI,
          mimeType: APP_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [
        {
          name: "open_session_map",
          title: "Open Live Session Map",
          description:
            "Opens the interactive real-time Session Map visualizing agent tool calls, 10 stations, activity pulses, route trails, and context window saturation across any project.",
          inputSchema: {
            type: "object",
            properties: {
              conversationId: {
                type: "string",
                description: "Optional conversation ID to focus on (defaults to the most recently active session).",
              },
            },
            additionalProperties: false,
          },
          _meta: {
            ui: {
              resourceUri: APP_RESOURCE_URI,
            },
            "com.google.antigravity/ui": {
              entrypoints: [
                { type: "aux_pane", title: "Session Map" },
                { type: "global", title: "Session Map" },
              ],
            },
          },
        },
        {
          name: "get_session_snapshot",
          title: "Get Live Session Snapshot",
          description:
            "App-only polling tool returning the latest sanitized live session snapshot and incremental events.",
          inputSchema: {
            type: "object",
            properties: {
              conversationId: { type: "string" },
              sinceSeq: { type: "number" },
              contextScale: { type: "string", enum: ["auto", "200k", "1m"] },
            },
            additionalProperties: false,
          },
          _meta: {
            ui: {
              visibility: ["app"],
            },
          },
        },
        {
          name: "get_session_summary",
          title: "Get Session Activity Summary",
          description:
            "Returns a compact text summary of current session tool calls by station and context window token usage.",
          inputSchema: {
            type: "object",
            properties: {
              conversationId: {
                type: "string",
                description: "Optional conversation ID (defaults to the most recently active session).",
              },
            },
            additionalProperties: false,
          },
        },
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;

    if (toolName === "open_session_map") {
      const conversationId = typeof args.conversationId === "string" ? args.conversationId : undefined;
      const snapshot: SessionSnapshot = getLiveSessionSnapshot({ conversationId });

      return {
        content: [{ type: "text", text: formatSummaryText(snapshot) }],
        structuredContent: snapshot as unknown as Record<string, unknown>,
      };
    }

    if (toolName === "get_session_snapshot") {
      const conversationId = typeof args.conversationId === "string" ? args.conversationId : undefined;
      const sinceSeq = typeof args.sinceSeq === "number" ? args.sinceSeq : undefined;
      const contextScale = parseContextScale(args.contextScale);
      const snapshot: SessionSnapshot = getLiveSessionSnapshot({ conversationId, sinceSeq, contextScale });

      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: snapshot as unknown as Record<string, unknown>,
      };
    }

    if (toolName === "get_session_summary") {
      const conversationId = typeof args.conversationId === "string" ? args.conversationId : undefined;
      const snapshot = getLiveSessionSnapshot({ conversationId });

      return {
        content: [{ type: "text", text: formatSummaryText(snapshot) }],
        structuredContent: {
          sessionId: snapshot.sessionId,
          sessionLabel: snapshot.sessionLabel,
          isActive: snapshot.isActive,
          modelDisplay: snapshot.modelDisplay,
          contextTokens: snapshot.contextTokens,
          contextLimit: snapshot.contextLimit,
          contextPercent: snapshot.contextPercent,
          totalInputTokens: snapshot.totalInputTokens,
          totalCacheTokens: snapshot.totalCacheTokens,
          totalOutputTokens: snapshot.totalOutputTokens,
          stationCounts: snapshot.stationCounts,
          recentRoute: snapshot.recentRoute,
        },
      };
    }

    throw new Error(`Unknown tool: ${toolName}`);
  });

  return server;
}

async function main(): Promise<void> {
  const server = createSessionMapServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`[session-map] fatal error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
