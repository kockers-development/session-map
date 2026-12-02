import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { getDemoSessionSnapshot } from "../src/demo.js";
import {
  clearTranscriptCache,
  detectContextLimit,
  getLiveSessionSnapshot,
  getTranscriptCacheSize,
  humanizeModelName,
  parseTranscriptContent,
} from "../src/transcript.js";

const tempDirs: string[] = [];

afterEach(() => {
  delete process.env.SESSION_MAP_BRAIN_DIRS;
  clearTranscriptCache();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("transcript parser & live discovery", () => {
  it("humanizes model names and detects context limits", () => {
    assert.equal(humanizeModelName("gemini-4-neon-high"), "Gemini 4 Neon (High)");
    assert.equal(humanizeModelName("gemini-4-neon-medium"), "Gemini 4 Neon (Medium)");
    assert.equal(humanizeModelName("gemini-4-hydrogen-tiered-high"), "Gemini 4 Hydrogen (High)");
    assert.equal(humanizeModelName("gemini-4-hydrogen-tiered-xhigh"), "Gemini 4 Hydrogen (XHigh)");
    assert.equal(humanizeModelName("gemini-4-hydrogen-medium"), "Gemini 4 Hydrogen (Medium)");
    assert.equal(humanizeModelName("gemini-3.5-flash-lite"), "Gemini 3.5 Flash Lite");
    assert.equal(humanizeModelName("claude-opus-5-5-medium"), "Claude Opus 5 5 (Medium)");
    assert.equal(humanizeModelName("claude-sonnet-4-5"), "Claude Sonnet 4 5");
    assert.equal(detectContextLimit("gemini-4-neon-high", "auto"), 1_000_000);
    assert.equal(detectContextLimit("claude-3-7-sonnet", "auto"), 200_000);
    assert.equal(detectContextLimit("gemini-4-neon-high", "200k"), 200_000);
    assert.equal(detectContextLimit("claude-3-7-sonnet", "1m"), 1_000_000);
  });

  it("parses JSONL, computes input+cache context tokens, and tolerates malformed trailing lines", () => {
    const jsonl = [
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-11-27T11:29:56Z",
        content: "<USER_REQUEST>\nBuild Session Map visualizer\n</USER_REQUEST>",
      }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-11-27T11:29:58Z",
        model: "gemini-4-neon-high",
        input_tokens: 15_000,
        cache_read_tokens: 5_000,
        output_tokens: 450,
        thinking: "Planning architecture",
        tool_calls: [
          { name: "read_file", args: { Path: '"C:\\\\Work\\\\app\\\\src\\\\index.ts"' } },
          { name: "run_command", args: { CommandLine: '"npm run build"' } },
        ],
      }),
      JSON.stringify({
        step_index: 2,
        type: "GENERIC",
        status: "DONE",
        content: "tool output echo",
      }),
      JSON.stringify({
        step_index: 3,
        type: "PLANNER_RESPONSE",
        status: "RUNNING",
        created_at: "2026-11-27T11:30:05Z",
        model: "gemini-4-neon-high",
        input_tokens: 12_000,
        cache_read_tokens: 24_000,
        output_tokens: 300,
        tool_calls: [
          { name: "search_web", args: { query: '"mcp ext-apps"' } },
        ],
      }),
      '{"step_index": 4, "type": "PLANNER_RESPONSE", "status": "PEND', // partial line mid-write
    ].join("\n");

    const parsed = parseTranscriptContent("abcd1234-5678-90ef", jsonl, Date.now());
    assert.equal(parsed.modelDisplay, "Gemini 4 Neon (High)");
    assert.equal(parsed.contextTokens, 36_000); // latest turn: 12_000 + 24_000
    assert.equal(parsed.totalInputTokens, 27_000);
    assert.equal(parsed.totalCacheTokens, 29_000);
    assert.equal(parsed.totalOutputTokens, 750);
    assert.equal(parsed.lastStepStatus, "RUNNING");
    assert.ok(parsed.sessionLabel.startsWith("Build Session Map visualizer"));
    assert.equal(parsed.stationCounts.you, 1);
    assert.equal(parsed.stationCounts.model, 1);
    assert.equal(parsed.stationCounts.files, 1);
    assert.equal(parsed.stationCounts.shell, 1);
    assert.equal(parsed.stationCounts.network, 1);
  });

  it("discovers sessions via SESSION_MAP_BRAIN_DIRS and returns incremental sinceSeq events", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "session-map-test-"));
    tempDirs.push(tmpRoot);

    const logDir = path.join(tmpRoot, "conv-test-001", ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const filePath = path.join(logDir, "transcript.jsonl");

    const initialLines = [
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-11-27T11:00:00Z",
        content: "Hello session",
      }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-11-27T11:00:02Z",
        model: "gemini-4-neon-high",
        input_tokens: 10_000,
        cache_read_tokens: 2_000,
        output_tokens: 100,
        tool_calls: [{ name: "read_file", args: { Path: "/repo/src/a.ts" } }],
      }),
    ].join("\n") + "\n";

    fs.writeFileSync(filePath, initialLines, "utf8");
    process.env.SESSION_MAP_BRAIN_DIRS = tmpRoot;

    const snap1 = getLiveSessionSnapshot();
    assert.equal(snap1.sessionId, "conv-test-001");
    assert.equal(snap1.latestSeq, 2);
    assert.equal(snap1.newEvents.length, 0);

    // Append a new event to simulate live session progress
    const nextLine = JSON.stringify({
      step_index: 2,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-11-27T11:00:05Z",
      model: "gemini-4-neon-high",
      input_tokens: 15_000,
      cache_read_tokens: 5_000,
      output_tokens: 150,
      tool_calls: [{ name: "run_command", args: { CommandLine: "git status" } }],
    }) + "\n";
    fs.appendFileSync(filePath, nextLine, "utf8");

    const snap2 = getLiveSessionSnapshot({ sinceSeq: snap1.latestSeq });
    assert.equal(snap2.latestSeq, 3);
    assert.equal(snap2.newEvents.length, 1);
    assert.equal(snap2.newEvents[0]?.station, "shell");
    assert.equal(snap2.newEvents[0]?.target, "git status");
    assert.equal(snap2.contextTokens, 20_000);
  });

  it("handles malformed JSONL field types (non-string type, primitive/array args, numeric created_at) without throwing", () => {
    const jsonl = [
      JSON.stringify({ step_index: 0, type: 123, status: "DONE", created_at: 999 }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: 42,
        tool_calls: [
          { name: "read_file", args: "raw" },
          { name: "run_command", args: ["ls"] },
        ],
      }),
    ].join("\n");

    const parsed = parseTranscriptContent("malformed-01", jsonl, Date.now());
    assert.equal(parsed.events.length, 2);
    assert.equal(parsed.events[0]?.station, "files");
    assert.equal(parsed.events[1]?.station, "shell");
  });

  it("caps stale RUNNING sessions after 120s and prunes deleted transcripts from cache", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "session-map-stale-"));
    tempDirs.push(tmpRoot);

    const logDir = path.join(tmpRoot, "conv-stale-001", ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const filePath = path.join(logDir, "transcript.jsonl");
    fs.writeFileSync(
      filePath,
      JSON.stringify({ step_index: 0, type: "PLANNER_RESPONSE", status: "RUNNING", content: "hi" }) + "\n",
      "utf8",
    );

    const stat = fs.statSync(filePath);
    process.env.SESSION_MAP_BRAIN_DIRS = tmpRoot;

    // Within 120s window -> still active because status is RUNNING
    const activeSnap = getLiveSessionSnapshot({ nowMs: stat.mtimeMs + 60_000 });
    assert.equal(activeSnap.isActive, true);
    assert.equal(getTranscriptCacheSize(), 1);

    // Beyond 120s recency cap -> abandoned RUNNING session becomes inactive
    const staleSnap = getLiveSessionSnapshot({ nowMs: stat.mtimeMs + 180_000 });
    assert.equal(staleSnap.isActive, false);

    // Delete transcript and verify cache gets pruned
    fs.rmSync(filePath, { force: true });
    getLiveSessionSnapshot();
    assert.equal(getTranscriptCacheSize(), 0);
  });

  it("keeps demo event arrays bounded on high demoTick while preserving monotonic latestSeq", () => {
    const snap = getDemoSessionSnapshot({ demoTick: 100_000, sinceSeq: 100_004 });
    assert.equal(snap.latestSeq, 100_006);
    assert.ok(snap.recentEvents.length <= 60);
    assert.equal(snap.newEvents.length, 2);
    assert.equal(snap.newEvents[0]?.seq, 100_005);
    assert.equal(snap.newEvents[1]?.seq, 100_006);
  });
});
