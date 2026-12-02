import {
  sanitizeCommand,
  sanitizePath,
  sanitizeText,
  sanitizeUrl,
  unwrapJsonString,
} from "./sanitizer.js";
import type {
  StationEvent,
  StationId,
  StationMeta,
  TranscriptStep,
  TranscriptToolCall,
} from "./types.js";

export const STATIONS: readonly StationMeta[] = [
  { id: "you", labelEn: "You", labelRu: "Вы", color: "#38bdf8", angleDeg: 90 },
  { id: "files", labelEn: "Files", labelRu: "Файлы", color: "#34d399", angleDeg: 126 },
  { id: "shell", labelEn: "Shell", labelRu: "Терминал", color: "#fb923c", angleDeg: 162 },
  { id: "memory", labelEn: "Memory", labelRu: "Память", color: "#c084fc", angleDeg: 198 },
  { id: "skills", labelEn: "Skills", labelRu: "Скиллы", color: "#f472b6", angleDeg: 234 },
  { id: "model", labelEn: "Model", labelRu: "Модель", color: "#60a5fa", angleDeg: 270 },
  { id: "agents", labelEn: "Agents", labelRu: "Агенты", color: "#a78bfa", angleDeg: 306 },
  { id: "browser", labelEn: "Browser", labelRu: "Браузер", color: "#2dd4bf", angleDeg: 342 },
  { id: "network", labelEn: "Network", labelRu: "Сеть", color: "#facc15", angleDeg: 18 },
  { id: "hooks", labelEn: "Hooks", labelRu: "Хуки", color: "#f87171", angleDeg: 54 },
] as const;

const YOU_TOOLS = new Set(["ask_question", "request_user_input"]);

const FILE_TOOLS = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "view_file",
  "view_file_outline",
  "view_code_item",
  "replace_file_content",
  "multi_replace_file_content",
  "write_to_file",
  "find_by_name",
  "grep_search",
  "list_dir",
  "glob",
  "ripgrep",
]);

const SHELL_TOOLS = new Set([
  "run_command",
  "manage_task",
  "command_status",
  "send_command_input",
  "read_terminal",
  "bash",
  "exec",
]);

const NETWORK_TOOLS = new Set([
  "search_web",
  "read_url_content",
  "search_marketplace",
  "call_mcp_tool",
  "list_resources",
  "read_resource",
  "list_plugin_accounts",
]);

const BROWSER_TOOLS = new Set([
  "open_browser_url",
  "read_browser_page",
  "click_browser_pixel",
  "browser_subagent",
]);

const AGENT_TOOLS = new Set([
  "invoke_subagent",
  "define_subagent",
  "manage_subagents",
  "send_message",
  "swarm",
  "run_workflow",
]);

const SKILL_TOOLS = new Set(["update_focus", "update_steps", "schedule"]);

const PATH_ARG_KEYS = [
  "Path",
  "path",
  "TargetFile",
  "AbsolutePath",
  "FilePath",
  "DirectoryPath",
  "SearchPath",
  "file",
  "uri",
];

const URL_ARG_KEYS = ["Url", "url", "Uri", "uri", "domain"];
const CMD_ARG_KEYS = ["CommandLine", "command", "cmd", "Action"];

function getArgString(args: Record<string, unknown> | undefined, keys: readonly string[]): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  for (const key of keys) {
    if (key in args && args[key] !== undefined && args[key] !== null) {
      const val = unwrapJsonString(args[key]);
      if (val) return val;
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(args)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = lowerMap.get(key.toLowerCase());
    if (val !== undefined && val !== null) {
      const unwrapped = unwrapJsonString(val);
      if (unwrapped) return unwrapped;
    }
  }
  return "";
}

export function isSelfPollingToolCall(toolName: string, args?: Record<string, unknown>): boolean {
  const lower = toolName.toLowerCase();
  if (lower === "get_session_snapshot" || lower.endsWith("session-map_get_session_snapshot") || lower.endsWith("session_map_get_session_snapshot")) {
    return true;
  }
  if (lower === "call_mcp_tool") {
    const serverName = getArgString(args, ["ServerName", "serverName"]).toLowerCase();
    const mcpToolName = getArgString(args, ["ToolName", "toolName"]).toLowerCase();
    if (serverName.includes("session-map") && mcpToolName === "get_session_snapshot") {
      return true;
    }
  }
  return false;
}

function classifyPathOverride(rawPath: string): StationId | null {
  if (!rawPath) return null;
  const normalized = rawPath.replace(/\\/g, "/");

  if (/(?:^|\/)hooks\.json$/i.test(normalized)) {
    return "hooks";
  }
  if (/(?:^|\/)SKILL\.md$/i.test(normalized) || /(?:^|\/)skills\//i.test(normalized)) {
    return "skills";
  }
  if (
    /(?:^|\/)(?:GEMINI|AGENTS|CLAUDE)\.md$/i.test(normalized) ||
    /(?:^|\/)\.?echo-memory(?:\/|$)/i.test(normalized) ||
    /(?:^|\/)brain\//i.test(normalized)
  ) {
    return "memory";
  }
  return null;
}

export function mapToolCallToStation(
  toolName: string,
  args?: Record<string, unknown>,
): { station: StationId; target: string } {
  const lower = toolName.toLowerCase();
  const rawPath = getArgString(args, PATH_ARG_KEYS);

  // 1. Check path-based overrides BEFORE falling back to `files`
  if (rawPath) {
    const override = classifyPathOverride(rawPath);
    if (override) {
      return { station: override, target: sanitizePath(rawPath) };
    }
  }

  // 2. Check invoke_subagent browser override BEFORE falling back to `agents`
  if (lower === "invoke_subagent") {
    const typeName = getArgString(args, ["TypeName", "typeName", "Role", "role"]);
    if (typeName.toLowerCase() === "browser") {
      const urlArg = getArgString(args, URL_ARG_KEYS);
      return {
        station: "browser",
        target: urlArg ? sanitizeUrl(urlArg) : "browser subagent",
      };
    }
    return {
      station: "agents",
      target: sanitizeText(typeName || "subagent", 32),
    };
  }

  // 3. Check MCP memory server calls BEFORE falling back to `network`
  if (lower === "call_mcp_tool" || lower === "list_resources" || lower === "read_resource") {
    const serverName = getArgString(args, ["ServerName", "serverName"]);
    const mcpTool = getArgString(args, ["ToolName", "toolName"]);
    const serverLower = serverName.toLowerCase();
    if (serverLower.includes("codebase-memory") || serverLower.includes("echo-memory")) {
      return {
        station: "memory",
        target: sanitizeText(mcpTool ? `${serverName}/${mcpTool}` : serverName, 36),
      };
    }
    return {
      station: "network",
      target: sanitizeText(mcpTool ? `${serverName}/${mcpTool}` : serverName || lower, 36),
    };
  }

  // 4. Explicit station tool sets
  if (YOU_TOOLS.has(lower)) {
    const prompt = getArgString(args, ["question", "Prompt", "message"]);
    return { station: "you", target: sanitizeText(prompt || "prompt", 36) };
  }

  if (BROWSER_TOOLS.has(lower) || lower.startsWith("browser_")) {
    const urlArg = getArgString(args, URL_ARG_KEYS);
    return {
      station: "browser",
      target: urlArg ? sanitizeUrl(urlArg) : sanitizeText(toolName, 32),
    };
  }

  if (AGENT_TOOLS.has(lower)) {
    const label = getArgString(args, ["Name", "Role", "TypeName", "Recipient", "workflow"]);
    return { station: "agents", target: sanitizeText(label || toolName, 32) };
  }

  if (SKILL_TOOLS.has(lower)) {
    const label = getArgString(args, ["focus", "Prompt", "CronExpression"]);
    return { station: "skills", target: sanitizeText(label || toolName, 32) };
  }

  if (FILE_TOOLS.has(lower)) {
    const target = rawPath
      ? sanitizePath(rawPath)
      : sanitizeText(getArgString(args, ["Query", "Pattern", "query", "pattern"]) || toolName, 32);
    return { station: "files", target };
  }

  if (SHELL_TOOLS.has(lower)) {
    const cmd = getArgString(args, CMD_ARG_KEYS);
    return {
      station: "shell",
      target: cmd ? sanitizeCommand(cmd) : sanitizeText(toolName, 24),
    };
  }

  if (NETWORK_TOOLS.has(lower) || lower.startsWith("mcp_")) {
    if (lower === "search_web") {
      const q = getArgString(args, ["query", "Query"]);
      return { station: "network", target: sanitizeText(q || "web search", 36) };
    }
    const urlArg = getArgString(args, URL_ARG_KEYS);
    if (urlArg) {
      return { station: "network", target: sanitizeUrl(urlArg) };
    }
    return { station: "network", target: sanitizeText(toolName, 32) };
  }

  if (lower.includes("hook") || lower.includes("policy") || lower.includes("checkpoint")) {
    return { station: "hooks", target: sanitizeText(toolName, 32) };
  }

  // Generic fallbacks
  if (rawPath) {
    return { station: "files", target: sanitizePath(rawPath) };
  }
  const urlArg = getArgString(args, URL_ARG_KEYS);
  if (urlArg) {
    return { station: "network", target: sanitizeUrl(urlArg) };
  }

  return { station: "model", target: sanitizeText(toolName, 32) };
}

export function mapStepToEvents(
  step: TranscriptStep,
  startSeq: number,
  tokensDelta: number,
): StationEvent[] {
  const stepType = typeof step.type === "string" ? step.type.toUpperCase() : "";
  const stepIndex = typeof step.step_index === "number" ? step.step_index : 0;
  const timestamp =
    typeof step.created_at === "string" && step.created_at.trim()
      ? step.created_at
      : new Date().toISOString();
  const parsedTs = Date.parse(timestamp);
  const timestampMs = Number.isFinite(parsedTs) ? parsedTs : Date.now();

  let seq = startSeq;

  // Ignore raw tool output echoes so we don't duplicate tool calls
  if (stepType === "GENERIC") {
    return [];
  }

  if (stepType === "USER_INPUT") {
    seq += 1;
    return [
      {
        seq,
        stepIndex,
        station: "you",
        direction: "to_hub",
        toolName: "user_input",
        target: sanitizeText(step.content ?? "user prompt", 38) || "user prompt",
        timestamp,
        timestampMs,
        tokensDelta: 0,
      },
    ];
  }

  if (
    stepType === "SYSTEM_MESSAGE" ||
    stepType === "CHECKPOINT" ||
    stepType.includes("HOOK") ||
    stepType.includes("POLICY") ||
    stepType.includes("LIFECYCLE")
  ) {
    seq += 1;
    const label =
      stepType === "SYSTEM_MESSAGE"
        ? "system hook"
        : stepType === "CHECKPOINT"
          ? "checkpoint"
          : stepType.toLowerCase();
    return [
      {
        seq,
        stepIndex,
        station: "hooks",
        direction: "to_station",
        toolName: stepType.toLowerCase(),
        target: label,
        timestamp,
        timestampMs,
        tokensDelta: 0,
      },
    ];
  }

  if (stepType === "PLANNER_RESPONSE") {
    const events: StationEvent[] = [];
    const calls: TranscriptToolCall[] = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    const validCalls = calls.filter((tc) => tc && typeof tc.name === "string" && !isSelfPollingToolCall(tc.name, tc.args));

    const hasThinking = typeof step.thinking === "string" && step.thinking.trim().length > 0;
    const hasContent = typeof step.content === "string" && step.content.trim().length > 0;

    if (validCalls.length === 0) {
      if (hasThinking || hasContent || tokensDelta > 0) {
        seq += 1;
        events.push({
          seq,
          stepIndex,
          station: "model",
          direction: "to_station",
          toolName: hasContent ? "response" : "thinking",
          target: hasContent ? "model reply" : "reasoning",
          timestamp,
          timestampMs,
          tokensDelta,
        });
      }
      return events;
    }

    if (hasThinking) {
      seq += 1;
      events.push({
        seq,
        stepIndex,
        station: "model",
        direction: "to_station",
        toolName: "thinking",
        target: "reasoning",
        timestamp,
        timestampMs,
        tokensDelta: 0,
      });
    }

    for (const tc of validCalls) {
      const mapped = mapToolCallToStation(tc.name, tc.args);
      seq += 1;
      events.push({
        seq,
        stepIndex,
        station: mapped.station,
        direction: mapped.station === "you" ? "to_hub" : "to_station",
        toolName: tc.name,
        target: mapped.target,
        timestamp,
        timestampMs,
        tokensDelta: 0,
      });
    }

    // Distribute tokensDelta cleanly across the turn's events without double-counting
    if (tokensDelta > 0 && events.length > 0) {
      const base = Math.floor(tokensDelta / events.length);
      let rem = tokensDelta % events.length;
      for (const ev of events) {
        ev.tokensDelta = base + (rem > 0 ? 1 : 0);
        if (rem > 0) rem -= 1;
      }
    }

    return events;
  }

  return [];
}
