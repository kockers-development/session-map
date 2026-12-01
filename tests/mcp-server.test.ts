import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const SERVER_BUNDLE = path.join(ROOT, "dist", "server.mjs");

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

class StdioMcpClient {
  private proc: ReturnType<typeof spawn>;
  private buffer = "";
  private pending = new Map<number, { resolve: (v: JsonRpcResponse) => void; reject: (e: Error) => void }>();
  private nextId = 1;

  constructor(scriptPath: string) {
    this.proc = spawn(process.execPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });

    this.proc.stdout?.setEncoding("utf8");
    this.proc.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) {
          try {
            const msg = JSON.parse(line) as JsonRpcResponse;
            if (typeof msg.id === "number") {
              const waiter = this.pending.get(msg.id);
              if (waiter) {
                this.pending.delete(msg.id);
                waiter.resolve(msg);
              }
            }
          } catch {
            // ignore non-json lines
          }
        }
        idx = this.buffer.indexOf("\n");
      }
    });
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for MCP response to ${method}`));
      }, 5000);

      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.proc.stdin?.write(payload);
    });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
    this.proc.stdin?.write(payload);
  }

  close(): void {
    this.proc.kill();
  }
}

describe("MCP server integration (dist/server.mjs)", () => {
  it("handles initialize, tools/list, resources/list, resources/read, and tools/call", async () => {
    const client = new StdioMcpClient(SERVER_BUNDLE);
    try {
      // 1. initialize
      const initRes = await client.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      });
      assert.equal(initRes.error, undefined);
      const serverInfo = initRes.result?.serverInfo as { name: string; version: string };
      assert.equal(serverInfo.name, "session-map");

      client.notify("notifications/initialized");

      // 2. tools/list
      const toolsRes = await client.request("tools/list");
      assert.equal(toolsRes.error, undefined);
      const tools = toolsRes.result?.tools as Array<{
        name: string;
        _meta?: Record<string, unknown>;
      }>;

      const openTool = tools.find((t) => t.name === "open_session_map");
      assert.ok(openTool, "open_session_map tool must exist");
      const openMeta = openTool._meta as {
        ui?: { resourceUri?: string };
        "com.google.antigravity/ui"?: { entrypoints?: Array<{ type: string; title: string }> };
      };
      assert.equal(openMeta.ui?.resourceUri, "ui://session-map/app.html");
      const entryTypes = openMeta["com.google.antigravity/ui"]?.entrypoints?.map((e) => e.type) ?? [];
      assert.deepEqual(entryTypes.sort(), ["aux_pane", "global"]);

      const snapTool = tools.find((t) => t.name === "get_session_snapshot");
      assert.ok(snapTool, "get_session_snapshot tool must exist");
      const snapMeta = snapTool._meta as { ui?: { visibility?: string[] } };
      assert.deepEqual(snapMeta.ui?.visibility, ["app"]);

      const summaryTool = tools.find((t) => t.name === "get_session_summary");
      assert.ok(summaryTool, "get_session_summary tool must exist");

      // 3. resources/list & resources/read
      const listRes = await client.request("resources/list");
      const resources = listRes.result?.resources as Array<{ uri: string; mimeType: string }>;
      const appRes = resources.find((r) => r.uri === "ui://session-map/app.html");
      assert.ok(appRes, "ui://session-map/app.html resource must be listed");
      assert.equal(appRes.mimeType, "text/html;profile=mcp-app");

      const readRes = await client.request("resources/read", { uri: "ui://session-map/app.html" });
      const contents = readRes.result?.contents as Array<{ mimeType: string; text: string }>;
      const html = contents[0]?.text ?? "";
      assert.equal(contents[0]?.mimeType, "text/html;profile=mcp-app");
      assert.ok(html.length > 2000, "Bundled HTML must be non-empty");
      assert.ok(!html.includes("<!-- INLINE_"), "Bundled HTML must have zero unreplaced placeholders");
      assert.ok(html.includes("<svg"), "Bundled HTML must contain SVG map");
      assert.ok(html.includes("<script>"), "Bundled HTML must contain inline JS");
      assert.ok(!html.includes("<select"), "Native <select> must be replaced by custom M3 dropdown");
      assert.ok(html.includes('id="session-dropdown-btn"'), "Custom dropdown trigger must exist");
      assert.ok(html.includes('id="session-dropdown-menu"'), "Custom dropdown listbox must exist");
      assert.ok(!html.includes('data-lang='), "Language toggle must be removed (English-only)");
      assert.ok(!html.includes('data-mode='), "Live/Demo toggle must be removed (Live-only)");
      assert.ok(html.includes("#4F94FF") && html.includes("#0F131A"), "Material You 3 Dark Blue palette must be present");

      // Enforce /besit rule: NEVER use border-left or border-right on rounded cards
      const styleMatch = html.match(/<style>\n([\s\S]*?)\n<\/style>/);
      assert.ok(styleMatch?.[1], "Must extract inline style block");
      assert.ok(!/border-(?:left|right)\s*:/i.test(styleMatch[1]!), "CSS must not use one-sided border-left/border-right");

      // Extract inline <script> body and verify valid JavaScript syntax (catches String.replace $-expansion corruption)
      const scriptMatch = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
      assert.ok(scriptMatch?.[1], "Must extract inline script body");
      assert.doesNotThrow(() => {
        new vm.Script(scriptMatch[1]!, { filename: "dist/app.html#inline-script" });
      }, "Bundled inline JS must parse without SyntaxError");

      // 4. tools/call on open_session_map (empty args -> live mode)
      const openCall = await client.request("tools/call", {
        name: "open_session_map",
        arguments: {},
      });
      assert.equal(openCall.error, undefined);
      const openStructured = openCall.result?.structuredContent as {
        mode: string;
        stationCounts: Record<string, number>;
      };
      assert.equal(openStructured.mode, "live");
      assert.ok(typeof openStructured.stationCounts.files === "number");

      // 5. tools/call on get_session_snapshot (live mode)
      const snapCall = await client.request("tools/call", {
        name: "get_session_snapshot",
        arguments: { contextScale: "200k" },
      });
      assert.equal(snapCall.error, undefined);
      const snapStructured = snapCall.result?.structuredContent as {
        mode: string;
        contextLimit: number;
        recentEvents: unknown[];
      };
      assert.equal(snapStructured.mode, "live");
      assert.equal(snapStructured.contextLimit, 200_000);
      assert.ok(Array.isArray(snapStructured.recentEvents));
    } finally {
      client.close();
    }
  });
});
