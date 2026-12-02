import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSelfPollingToolCall, mapStepToEvents, mapToolCallToStation } from "../src/stations.js";

describe("stations mapping", () => {
  it("maps special path overrides BEFORE falling back to files", () => {
    assert.equal(
      mapToolCallToStation("read_file", { Path: '"C:\\\\Users\\\\demoex1\\\\.gemini\\\\config\\\\skills\\\\material\\\\SKILL.md"' }).station,
      "skills",
    );
    assert.equal(
      mapToolCallToStation("read_file", { Path: "/home/dev/.gemini/config/GEMINI.md" }).station,
      "memory",
    );
    assert.equal(
      mapToolCallToStation("edit_file", { Path: "/project/AGENTS.md" }).station,
      "memory",
    );
    assert.equal(
      mapToolCallToStation("write_file", { Path: "/home/dev/.echo-memory/project/note.md" }).station,
      "memory",
    );
    assert.equal(
      mapToolCallToStation("read_file", { Path: "C:\\Users\\demoex1\\.gemini\\antigravity\\brain\\abc\\plan.md" }).station,
      "memory",
    );
    assert.equal(
      mapToolCallToStation("edit_file", { Path: "/project/.gemini/hooks.json" }).station,
      "hooks",
    );
  });

  it("maps all 10 stations accurately", () => {
    // you
    assert.equal(mapToolCallToStation("ask_question", { question: "Proceed?" }).station, "you");
    // files
    assert.equal(mapToolCallToStation("read_file", { Path: "/repo/src/index.ts" }).station, "files");
    // shell
    assert.equal(mapToolCallToStation("run_command", { CommandLine: "npm test" }).station, "shell");
    // network
    assert.equal(mapToolCallToStation("search_web", { query: "mcp apps" }).station, "network");
    assert.equal(
      mapToolCallToStation("call_mcp_tool", { ServerName: "github", ToolName: "list_prs" }).station,
      "network",
    );
    // memory via codebase-memory-mcp (direct and plugin-prefixed)
    assert.equal(
      mapToolCallToStation("call_mcp_tool", { ServerName: "codebase-memory-mcp", ToolName: "search_graph" }).station,
      "memory",
    );
    assert.equal(
      mapToolCallToStation("call_mcp_tool", {
        ServerName: "migrated-settings_codebase-memory-mcp",
        ToolName: "index_repository",
      }).station,
      "memory",
    );
    // browser (including invoke_subagent browser override BEFORE agents)
    assert.equal(mapToolCallToStation("open_browser_url", { url: "https://habr.com/ru/articles/1110470/" }).station, "browser");
    assert.equal(
      mapToolCallToStation("invoke_subagent", { TypeName: '"browser"', Prompt: "Open page" }).station,
      "browser",
    );
    // agents
    assert.equal(
      mapToolCallToStation("invoke_subagent", { TypeName: '"developer"', Role: "Developer" }).station,
      "agents",
    );
    assert.equal(mapToolCallToStation("send_message", { Recipient: "parent" }).station, "agents");
    // skills
    assert.equal(mapToolCallToStation("update_steps", { steps: "[]" }).station, "skills");
  });

  it("maps USER_INPUT, PLANNER_RESPONSE, SYSTEM_MESSAGE, CHECKPOINT steps and ignores GENERIC", () => {
    const userEvs = mapStepToEvents({ type: "USER_INPUT", content: "<USER_REQUEST>Hi</USER_REQUEST>" }, 0, 0);
    assert.equal(userEvs.length, 1);
    assert.equal(userEvs[0]?.station, "you");
    assert.equal(userEvs[0]?.direction, "to_hub");

    const modelEvs = mapStepToEvents({ type: "PLANNER_RESPONSE", content: "Done!" }, 1, 1500);
    assert.equal(modelEvs.length, 1);
    assert.equal(modelEvs[0]?.station, "model");
    assert.equal(modelEvs[0]?.tokensDelta, 1500);

    const hookEvs = mapStepToEvents({ type: "SYSTEM_MESSAGE", content: "hook" }, 2, 0);
    assert.equal(hookEvs.length, 1);
    assert.equal(hookEvs[0]?.station, "hooks");

    const ckptEvs = mapStepToEvents({ type: "CHECKPOINT" }, 3, 0);
    assert.equal(ckptEvs.length, 1);
    assert.equal(ckptEvs[0]?.station, "hooks");

    const genericEvs = mapStepToEvents({ type: "GENERIC", content: "raw output" }, 4, 0);
    assert.equal(genericEvs.length, 0);
  });

  it("ignores self-polling get_session_snapshot calls", () => {
    assert.equal(isSelfPollingToolCall("get_session_snapshot"), true);
    assert.equal(isSelfPollingToolCall("session-map_get_session_snapshot"), true);
    assert.equal(
      isSelfPollingToolCall("call_mcp_tool", {
        ServerName: '"session-map"',
        ToolName: '"get_session_snapshot"',
      }),
      true,
    );
    assert.equal(isSelfPollingToolCall("open_session_map"), false);
  });
});
