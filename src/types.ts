export type StationId =
  | "you"
  | "model"
  | "files"
  | "shell"
  | "network"
  | "browser"
  | "agents"
  | "skills"
  | "memory"
  | "hooks";

export type ContextScale = "auto" | "200k" | "1m";
export type Lang = "ru" | "en";
export type PulseDirection = "to_station" | "to_hub";

export interface StationMeta {
  id: StationId;
  labelEn: string;
  labelRu: string;
  color: string;
  angleDeg: number;
}

export interface StationEvent {
  seq: number;
  stepIndex: number;
  station: StationId;
  direction: PulseDirection;
  toolName: string;
  target: string;
  timestamp: string;
  timestampMs: number;
  tokensDelta: number;
}

export interface SessionSummaryInfo {
  conversationId: string;
  shortId: string;
  label: string;
  model: string;
  modelDisplay: string;
  isActive: boolean;
  updatedAtMs: number;
  totalEvents: number;
  contextPercent?: number;
}

export interface SessionSnapshot {
  mode: "live" | "demo";
  lang?: Lang;
  sessionId: string;
  sessionLabel: string;
  isActive: boolean;
  modelRaw: string;
  modelDisplay: string;
  contextTokens: number;
  contextLimit: number;
  contextPercent: number;
  contextScale: ContextScale;
  totalInputTokens: number;
  totalCacheTokens: number;
  totalOutputTokens: number;
  latestSeq: number;
  stationCounts: Record<StationId, number>;
  lastActiveStation: StationId | null;
  recentRoute: StationId[];
  recentEvents: StationEvent[];
  newEvents: StationEvent[];
  sessions: SessionSummaryInfo[];
  updatedAtMs: number;
  demoTick?: number;
}

export interface TranscriptToolCall {
  name: string;
  args?: Record<string, unknown>;
}

export interface TranscriptStep {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  thinking?: string;
  content?: string;
  tool_calls?: TranscriptToolCall[];
}

export const STATION_IDS: readonly StationId[] = [
  "you",
  "files",
  "shell",
  "memory",
  "skills",
  "model",
  "agents",
  "browser",
  "network",
  "hooks",
] as const;

export function createEmptyStationCounts(): Record<StationId, number> {
  return {
    you: 0,
    model: 0,
    files: 0,
    shell: 0,
    network: 0,
    browser: 0,
    agents: 0,
    skills: 0,
    memory: 0,
    hooks: 0,
  };
}

const EFFORT_LABELS: Record<string, string> = {
  xhigh: "XHigh",
  high: "High",
  medium: "Medium",
  low: "Low",
  minimal: "Minimal",
};

export function humanizeModelName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Unknown Model";

  const withoutPrefix = trimmed.replace(/^models\//i, "");
  let effort = "";
  let base = withoutPrefix;

  const effortMatch = base.match(/-(xhigh|high|medium|low|minimal)$/i);
  if (effortMatch) {
    effort = EFFORT_LABELS[effortMatch[1]!.toLowerCase()] ?? "";
    base = base.slice(0, -effortMatch[0].length);
  }

  const parts = base
    .split(/[-_]+/)
    .filter((part) => Boolean(part) && !/^(?:tiered|thinking|preview|latest)$/i.test(part));
  if (parts.length === 0) return trimmed;

  const formatted = parts
    .map((part) => {
      if (/^\d+(?:\.\d+)*$/.test(part)) return part;
      if (/^gpt$/i.test(part)) return "GPT";
      if (/^o\d+$/i.test(part)) return part.toLowerCase();
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(" ");

  return effort ? `${formatted} (${effort})` : formatted;
}

export function detectContextLimit(modelRaw: string, contextScale: ContextScale = "auto"): number {
  if (contextScale === "200k") return 200_000;
  if (contextScale === "1m") return 1_000_000;
  if (/gemini/i.test(modelRaw)) return 1_000_000;
  if (/claude/i.test(modelRaw)) return 200_000;
  return 200_000;
}
