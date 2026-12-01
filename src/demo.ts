import {
  createEmptyStationCounts,
  detectContextLimit,
  humanizeModelName,
  type ContextScale,
  type PulseDirection,
  type SessionSnapshot,
  type StationEvent,
  type StationId,
} from "./types.js";

interface DemoTemplate {
  station: StationId;
  direction: PulseDirection;
  toolName: string;
  target: string;
  tokensDelta: number;
}

const DEMO_SCRIPT: readonly DemoTemplate[] = [
  { station: "you", direction: "to_hub", toolName: "user_input", target: "Build live Session Map MCP plugin", tokensDelta: 0 },
  { station: "skills", direction: "to_station", toolName: "read_file", target: "material/SKILL.md", tokensDelta: 14_200 },
  { station: "memory", direction: "to_station", toolName: "read_file", target: "config/GEMINI.md", tokensDelta: 18_600 },
  { station: "model", direction: "to_station", toolName: "thinking", target: "architecture & layout", tokensDelta: 12_400 },
  { station: "files", direction: "to_station", toolName: "write_file", target: "src/sanitizer.ts", tokensDelta: 24_800 },
  { station: "files", direction: "to_station", toolName: "write_file", target: "src/stations.ts", tokensDelta: 26_100 },
  { station: "shell", direction: "to_station", toolName: "run_command", target: "npm install", tokensDelta: 19_500 },
  { station: "network", direction: "to_station", toolName: "search_web", target: "mcp ext-apps sep-1865", tokensDelta: 28_400 },
  { station: "browser", direction: "to_station", toolName: "open_browser_url", target: "habr.com", tokensDelta: 31_200 },
  { station: "agents", direction: "to_station", toolName: "invoke_subagent", target: "developer", tokensDelta: 38_700 },
  { station: "hooks", direction: "to_station", toolName: "system_message", target: "echo-memory hook", tokensDelta: 11_300 },
  { station: "files", direction: "to_station", toolName: "edit_file", target: "ui/main.ts", tokensDelta: 42_500 },
  { station: "memory", direction: "to_station", toolName: "call_mcp_tool", target: "codebase-memory-mcp/search_graph", tokensDelta: 36_000 },
  { station: "shell", direction: "to_station", toolName: "run_command", target: "npm run build", tokensDelta: 45_800 },
  { station: "model", direction: "to_station", toolName: "thinking", target: "verify CSP & M3 grid", tokensDelta: 52_000 },
  { station: "skills", direction: "to_station", toolName: "update_steps", target: "update_steps", tokensDelta: 21_400 },
  { station: "shell", direction: "to_station", toolName: "run_command", target: "npm test", tokensDelta: 58_900 },
  { station: "agents", direction: "to_station", toolName: "invoke_subagent", target: "reviewer", tokensDelta: 69_200 },
  { station: "browser", direction: "to_station", toolName: "read_browser_page", target: "localhost", tokensDelta: 61_500 },
  { station: "network", direction: "to_station", toolName: "read_url_content", target: "modelcontextprotocol.io", tokensDelta: 74_800 },
  { station: "hooks", direction: "to_station", toolName: "checkpoint", target: "checkpoint", tokensDelta: 48_300 },
  { station: "files", direction: "to_station", toolName: "write_file", target: "plugin/plugin.json", tokensDelta: 82_600 },
  { station: "shell", direction: "to_station", toolName: "run_command", target: "npm run install:plugin", tokensDelta: 96_400 },
  { station: "you", direction: "to_hub", toolName: "user_input", target: "Looks awesome! Ship it", tokensDelta: 0 },
];

const DEMO_EVENT_WINDOW = 60;

export interface DemoSnapshotOptions {
  demoTick?: number;
  sinceSeq?: number;
  contextScale?: ContextScale;
  nowMs?: number;
}

export function getDemoSessionSnapshot(options: DemoSnapshotOptions = {}): SessionSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const contextScale: ContextScale = options.contextScale ?? "auto";
  const tick = Math.max(0, Math.floor(options.demoTick ?? 0));

  const modelRaw = "gemini-4-neon-high";
  const modelDisplay = humanizeModelName(modelRaw);
  const contextLimit = detectContextLimit(modelRaw, contextScale);
  const scaleFactor = contextLimit === 200_000 ? 0.2 : 1;

  // Start with 6 warm events on tick 0, then add 1 new event per tick (O(1) time & memory!)
  const totalCount = 6 + tick;
  const cycleLen = DEMO_SCRIPT.length;
  const fullCycles = Math.floor(totalCount / cycleLen);
  const remainder = totalCount % cycleLen;

  const stationCounts = createEmptyStationCounts();
  let totalInputTokens = 0;
  let totalCacheTokens = 0;
  let totalOutputTokens = 0;

  // Compute exact aggregate counts & cumulative tokens in O(cycleLen) regardless of demoTick
  for (let idx = 0; idx < cycleLen; idx += 1) {
    const tpl = DEMO_SCRIPT[idx]!;
    const occurrences = fullCycles + (idx < remainder ? 1 : 0);
    if (occurrences === 0) continue;

    const scaledDelta = Math.round(tpl.tokensDelta * scaleFactor);
    stationCounts[tpl.station] += occurrences;
    totalInputTokens += Math.round(scaledDelta * 0.35) * occurrences;
    totalCacheTokens += Math.round(scaledDelta * 0.65) * occurrences;
    totalOutputTokens += Math.max(120, Math.round(scaledDelta * 0.04)) * occurrences;
  }

  // Compute current context fill within the active cycle (resets smoothly each cycle)
  const currentCycleIndex = (totalCount - 1) % cycleLen;
  let contextTokens = fullCycles > 0 && remainder > 0 ? Math.round(28_000 * scaleFactor) : 0;
  const maxContext = Math.round(contextLimit * 0.94);
  for (let idx = 0; idx <= currentCycleIndex; idx += 1) {
    const tpl = DEMO_SCRIPT[idx]!;
    const scaledDelta = Math.round(tpl.tokensDelta * scaleFactor);
    contextTokens = Math.min(maxContext, contextTokens + scaledDelta);
  }

  // Generate only the bounded trailing window of events (at most DEMO_EVENT_WINDOW items)
  const windowStart = Math.max(0, totalCount - DEMO_EVENT_WINDOW);
  const windowEvents: StationEvent[] = [];
  const routeHistory: StationId[] = [];

  for (let i = windowStart; i < totalCount; i += 1) {
    const tpl = DEMO_SCRIPT[i % cycleLen]!;
    const scaledDelta = Math.round(tpl.tokensDelta * scaleFactor);
    const offsetMs = (totalCount - 1 - i) * 1_400;
    const eventTimeMs = nowMs - offsetMs;
    const seq = i + 1;

    const event: StationEvent = {
      seq,
      stepIndex: i,
      station: tpl.station,
      direction: tpl.direction,
      toolName: tpl.toolName,
      target: tpl.target,
      timestamp: new Date(eventTimeMs).toISOString(),
      timestampMs: eventTimeMs,
      tokensDelta: scaledDelta,
    };

    windowEvents.push(event);
    if (routeHistory.length === 0 || routeHistory[routeHistory.length - 1] !== event.station) {
      routeHistory.push(event.station);
    }
  }

  const sinceSeq = options.sinceSeq;
  const newEvents =
    typeof sinceSeq === "number" && Number.isFinite(sinceSeq)
      ? windowEvents.filter((ev) => ev.seq > sinceSeq)
      : windowEvents.slice(-1);

  const recentEvents = [...windowEvents].reverse();
  const lastActiveStation =
    windowEvents.length > 0 ? windowEvents[windowEvents.length - 1]!.station : null;
  const contextPercent =
    contextLimit > 0 ? Math.min(100, Math.round((contextTokens / contextLimit) * 1000) / 10) : 0;

  return {
    mode: "demo",
    sessionId: "demo-session",
    sessionLabel: "Demo Showcase · live-map",
    isActive: true,
    modelRaw,
    modelDisplay,
    contextTokens,
    contextLimit,
    contextPercent,
    contextScale,
    totalInputTokens,
    totalCacheTokens,
    totalOutputTokens,
    latestSeq: totalCount,
    stationCounts,
    lastActiveStation,
    recentRoute: routeHistory.slice(-6),
    recentEvents,
    newEvents,
    sessions: [
      {
        conversationId: "demo-session",
        shortId: "demo",
        label: "Demo Showcase · live-map",
        model: modelRaw,
        modelDisplay,
        isActive: true,
        updatedAtMs: nowMs,
        totalEvents: totalCount,
        contextPercent,
      },
    ],
    updatedAtMs: nowMs,
    demoTick: tick,
  };
}
