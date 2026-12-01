import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sanitizeText } from "./sanitizer.js";
import { mapStepToEvents } from "./stations.js";
import {
  createEmptyStationCounts,
  detectContextLimit,
  humanizeModelName,
  type ContextScale,
  type SessionSnapshot,
  type SessionSummaryInfo,
  type StationEvent,
  type StationId,
  type TranscriptStep,
} from "./types.js";

export { detectContextLimit, humanizeModelName };

export interface DiscoveredTranscript {
  conversationId: string;
  filePath: string;
  mtimeMs: number;
  size: number;
}

export interface ParsedTranscript {
  conversationId: string;
  shortId: string;
  sessionLabel: string;
  modelRaw: string;
  modelDisplay: string;
  contextTokens: number;
  totalInputTokens: number;
  totalCacheTokens: number;
  totalOutputTokens: number;
  lastStepStatus: string;
  mtimeMs: number;
  events: StationEvent[];
  stationCounts: Record<StationId, number>;
  recentRoute: StationId[];
  lastActiveStation: StationId | null;
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  parsed: ParsedTranscript;
}

const MAX_CACHED_TRANSCRIPTS = 30;
const ACTIVE_MTIME_WINDOW_MS = 12_000;
const ACTIVE_STATUS_RECENCY_CAP_MS = 120_000;

const transcriptCache = new Map<string, CacheEntry>();

export function clearTranscriptCache(): void {
  transcriptCache.clear();
}

export function getTranscriptCacheSize(): number {
  return transcriptCache.size;
}

export function getBrainDirs(): string[] {
  const override = process.env.SESSION_MAP_BRAIN_DIRS;
  if (override && override.trim().length > 0) {
    return override
      .split(path.delimiter)
      .map((dir) => dir.trim())
      .filter(Boolean);
  }
  const home = os.homedir();
  return [
    path.join(home, ".gemini", "antigravity", "brain"),
    path.join(home, ".gemini", "antigravity-cli", "brain"),
    path.join(home, ".gemini", "antigravity-ide", "brain"),
  ];
}

export function discoverTranscripts(): DiscoveredTranscript[] {
  const byId = new Map<string, DiscoveredTranscript>();
  const dirs = getBrainDirs();

  for (const brainDir of dirs) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const conversationId = entry.name;
      const transcriptPath = path.join(
        brainDir,
        conversationId,
        ".system_generated",
        "logs",
        "transcript.jsonl",
      );

      let stat: fs.Stats;
      try {
        stat = fs.statSync(transcriptPath);
      } catch {
        continue;
      }

      if (!stat.isFile()) continue;

      const existing = byId.get(conversationId);
      if (!existing || stat.mtimeMs > existing.mtimeMs) {
        byId.set(conversationId, {
          conversationId,
          filePath: transcriptPath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        });
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function parseTranscriptContent(
  conversationId: string,
  rawContent: string,
  mtimeMs: number,
): ParsedTranscript {
  const shortId = conversationId.slice(0, 8);
  const lines = rawContent.split(/\r?\n/);

  let firstUserLabel = "";
  let modelRaw = "";
  let contextTokens = 0;
  let prevContextTokens = 0;
  let totalInputTokens = 0;
  let totalCacheTokens = 0;
  let totalOutputTokens = 0;
  let lastStepStatus = "";

  const events: StationEvent[] = [];
  const stationCounts = createEmptyStationCounts();
  const routeHistory: StationId[] = [];
  let seq = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let step: TranscriptStep;
    try {
      step = JSON.parse(trimmed) as TranscriptStep;
    } catch {
      // Skip malformed or partial trailing line gracefully while Antigravity is mid-write
      continue;
    }

    if (!step || typeof step !== "object") continue;

    if (typeof step.status === "string" && step.status.trim()) {
      lastStepStatus = step.status.trim().toUpperCase();
    }

    const stepType = typeof step.type === "string" ? step.type.toUpperCase() : "";

    if (stepType === "USER_INPUT" && !firstUserLabel && typeof step.content === "string") {
      const cleaned = sanitizeText(step.content, 42);
      if (cleaned) {
        firstUserLabel = cleaned;
      }
    }

    if (typeof step.model === "string" && step.model.trim()) {
      modelRaw = step.model.trim();
    }

    let tokensDelta = 0;
    if (stepType === "PLANNER_RESPONSE") {
      const hasInput = typeof step.input_tokens === "number" && Number.isFinite(step.input_tokens);
      const hasCache =
        typeof step.cache_read_tokens === "number" && Number.isFinite(step.cache_read_tokens);
      const hasOutput =
        typeof step.output_tokens === "number" && Number.isFinite(step.output_tokens);

      if (hasInput || hasCache || hasOutput) {
        const inputVal = hasInput ? Math.max(0, step.input_tokens!) : 0;
        const cacheVal = hasCache ? Math.max(0, step.cache_read_tokens!) : 0;
        const outputVal = hasOutput ? Math.max(0, step.output_tokens!) : 0;

        totalInputTokens += inputVal;
        totalCacheTokens += cacheVal;
        totalOutputTokens += outputVal;

        const turnContext = inputVal + cacheVal;
        if (turnContext > 0) {
          tokensDelta =
            prevContextTokens > 0 ? Math.max(0, turnContext - prevContextTokens) : turnContext;
          contextTokens = turnContext;
          prevContextTokens = turnContext;
        }
      }
    }

    const stepEvents = mapStepToEvents(step, seq, tokensDelta);
    for (const ev of stepEvents) {
      seq = ev.seq;
      events.push(ev);
      stationCounts[ev.station] += 1;
      if (routeHistory.length === 0 || routeHistory[routeHistory.length - 1] !== ev.station) {
        routeHistory.push(ev.station);
      }
    }
  }

  const sessionLabel = firstUserLabel ? `${firstUserLabel} · ${shortId}` : `Session ${shortId}`;
  const lastActiveStation = events.length > 0 ? events[events.length - 1]!.station : null;

  return {
    conversationId,
    shortId,
    sessionLabel,
    modelRaw,
    modelDisplay: humanizeModelName(modelRaw),
    contextTokens,
    totalInputTokens,
    totalCacheTokens,
    totalOutputTokens,
    lastStepStatus,
    mtimeMs,
    events,
    stationCounts,
    recentRoute: routeHistory.slice(-6),
    lastActiveStation,
  };
}

function loadParsedTranscript(item: DiscoveredTranscript): ParsedTranscript {
  const cached = transcriptCache.get(item.filePath);
  if (cached && cached.mtimeMs === item.mtimeMs && cached.size === item.size) {
    return cached.parsed;
  }

  let content = "";
  try {
    content = fs.readFileSync(item.filePath, "utf8");
  } catch {
    content = "";
  }

  const parsed = parseTranscriptContent(item.conversationId, content, item.mtimeMs);
  transcriptCache.delete(item.filePath);
  transcriptCache.set(item.filePath, {
    mtimeMs: item.mtimeMs,
    size: item.size,
    parsed,
  });

  // Enforce bounded LRU-style cache cap
  while (transcriptCache.size > MAX_CACHED_TRANSCRIPTS) {
    const oldestKey = transcriptCache.keys().next().value;
    if (oldestKey === undefined) break;
    transcriptCache.delete(oldestKey);
  }

  return parsed;
}

function pruneTranscriptCache(discovered: readonly DiscoveredTranscript[]): void {
  const activePaths = new Set(discovered.slice(0, MAX_CACHED_TRANSCRIPTS).map((d) => d.filePath));
  for (const cachedPath of transcriptCache.keys()) {
    if (!activePaths.has(cachedPath)) {
      transcriptCache.delete(cachedPath);
    }
  }
}

function computeIsActive(parsed: ParsedTranscript, nowMs: number): boolean {
  const ageMs = nowMs - parsed.mtimeMs;
  if (ageMs <= ACTIVE_MTIME_WINDOW_MS) return true;
  if (
    ageMs <= ACTIVE_STATUS_RECENCY_CAP_MS &&
    parsed.lastStepStatus &&
    parsed.lastStepStatus !== "DONE" &&
    parsed.lastStepStatus !== "COMPLETED" &&
    parsed.lastStepStatus !== "ERROR" &&
    parsed.lastStepStatus !== "CANCELLED"
  ) {
    return true;
  }
  return false;
}

export interface LiveSnapshotOptions {
  conversationId?: string;
  sinceSeq?: number;
  contextScale?: ContextScale;
  nowMs?: number;
}

export function getLiveSessionSnapshot(options: LiveSnapshotOptions = {}): SessionSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const contextScale: ContextScale = options.contextScale ?? "auto";
  const discovered = discoverTranscripts();
  pruneTranscriptCache(discovered);

  if (discovered.length === 0) {
    return {
      mode: "live",
      sessionId: "",
      sessionLabel: "No active session",
      isActive: false,
      modelRaw: "",
      modelDisplay: "Waiting for session",
      contextTokens: 0,
      contextLimit: detectContextLimit("", contextScale),
      contextPercent: 0,
      contextScale,
      totalInputTokens: 0,
      totalCacheTokens: 0,
      totalOutputTokens: 0,
      latestSeq: 0,
      stationCounts: createEmptyStationCounts(),
      lastActiveStation: null,
      recentRoute: [],
      recentEvents: [],
      newEvents: [],
      sessions: [],
      updatedAtMs: nowMs,
    };
  }

  const topDiscovered = discovered.slice(0, 15);
  const parsedById = new Map<string, ParsedTranscript>();

  const sessions: SessionSummaryInfo[] = topDiscovered.map((item) => {
    const parsed = loadParsedTranscript(item);
    parsedById.set(item.conversationId, parsed);
    const limit = detectContextLimit(parsed.modelRaw, contextScale);
    const pct =
      limit > 0 ? Math.min(100, Math.round((parsed.contextTokens / limit) * 1000) / 10) : 0;
    return {
      conversationId: parsed.conversationId,
      shortId: parsed.shortId,
      label: parsed.sessionLabel,
      model: parsed.modelRaw,
      modelDisplay: parsed.modelDisplay,
      isActive: computeIsActive(parsed, nowMs),
      updatedAtMs: parsed.mtimeMs,
      totalEvents: parsed.events.length,
      contextPercent: pct,
    };
  });

  let selectedParsed: ParsedTranscript | undefined;
  if (options.conversationId) {
    selectedParsed = parsedById.get(options.conversationId);
    if (!selectedParsed) {
      const found = discovered.find((d) => d.conversationId === options.conversationId);
      if (found) {
        selectedParsed = loadParsedTranscript(found);
      }
    }
  }
  if (!selectedParsed) {
    selectedParsed = parsedById.get(topDiscovered[0]!.conversationId)!;
  }

  const contextLimit = detectContextLimit(selectedParsed.modelRaw, contextScale);
  const contextPercent =
    contextLimit > 0
      ? Math.min(100, Math.round((selectedParsed.contextTokens / contextLimit) * 1000) / 10)
      : 0;

  const latestSeq =
    selectedParsed.events.length > 0
      ? selectedParsed.events[selectedParsed.events.length - 1]!.seq
      : 0;

  const sinceSeq = options.sinceSeq;
  const newEvents =
    typeof sinceSeq === "number" && Number.isFinite(sinceSeq)
      ? selectedParsed.events.filter((ev) => ev.seq > sinceSeq)
      : [];

  const recentEvents = selectedParsed.events.slice(-60).reverse();

  return {
    mode: "live",
    sessionId: selectedParsed.conversationId,
    sessionLabel: selectedParsed.sessionLabel,
    isActive: computeIsActive(selectedParsed, nowMs),
    modelRaw: selectedParsed.modelRaw,
    modelDisplay: selectedParsed.modelDisplay,
    contextTokens: selectedParsed.contextTokens,
    contextLimit,
    contextPercent,
    contextScale,
    totalInputTokens: selectedParsed.totalInputTokens,
    totalCacheTokens: selectedParsed.totalCacheTokens,
    totalOutputTokens: selectedParsed.totalOutputTokens,
    latestSeq,
    stationCounts: { ...selectedParsed.stationCounts },
    lastActiveStation: selectedParsed.lastActiveStation,
    recentRoute: [...selectedParsed.recentRoute],
    recentEvents,
    newEvents,
    sessions,
    updatedAtMs: selectedParsed.mtimeMs,
  };
}
