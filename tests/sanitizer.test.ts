import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  redactSecrets,
  sanitizeCommand,
  sanitizePath,
  sanitizeText,
  sanitizeUrl,
  unwrapJsonString,
} from "../src/sanitizer.js";

describe("sanitizer", () => {
  it("unwraps JSON-escaped quoted transcript argument strings", () => {
    const raw = '"C:\\\\Users\\\\demoex1\\\\project\\\\src\\\\server.ts"';
    assert.equal(unwrapJsonString(raw), "C:\\Users\\demoex1\\project\\src\\server.ts");
  });

  it("redacts Bearer tokens, API keys, and credential pairs", () => {
    const input =
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def sk-proj-1234567890abcdef ghp_1234567890abcdefghij AIzaSyD1234567890abcdefghij xoxb-1234567890-abcdef password=supersecret api_key=MYSECRETKEY123 https://alice:s3cr3t@api.example.com/v1";
    const redacted = redactSecrets(input);

    assert.ok(!redacted.includes("eyJhbGciOiJIUzI1NiJ9"));
    assert.ok(!redacted.includes("sk-proj-1234567890abcdef"));
    assert.ok(!redacted.includes("ghp_1234567890abcdefghij"));
    assert.ok(!redacted.includes("AIzaSyD1234567890abcdefghij"));
    assert.ok(!redacted.includes("xoxb-1234567890-abcdef"));
    assert.ok(!redacted.includes("supersecret"));
    assert.ok(!redacted.includes("MYSECRETKEY123"));
    assert.ok(!redacted.includes("alice:s3cr3t"));
    assert.ok(redacted.includes("[REDACTED]"));
  });

  it("sanitizes Windows, Unix, and JSON-quoted paths to last 2 segments", () => {
    assert.equal(
      sanitizePath("C:\\Users\\demoex1\\Code\\app\\src\\server.ts"),
      "src/server.ts",
    );
    assert.equal(
      sanitizePath("/home/user/workspace/project/ui/main.ts"),
      "ui/main.ts",
    );
    assert.equal(
      sanitizePath('"C:\\\\Users\\\\demoex1\\\\.gemini\\\\config\\\\GEMINI.md"'),
      "config/GEMINI.md",
    );
    assert.equal(sanitizePath("file:///C:/Work/project/README.md"), "project/README.md");
  });

  it("extracts ONLY hostname from URLs and strips credentials, path, and query", () => {
    assert.equal(
      sanitizeUrl("https://admin:hunter2@habr.com/ru/articles/1110470/?token=secret#top"),
      "habr.com",
    );
    assert.equal(
      sanitizeUrl('"https://api.github.com/repos/foo/bar?api_key=12345"'),
      "api.github.com",
    );
  });

  it("sanitizes shell commands to safe executable/subcommand verbs only", () => {
    assert.equal(sanitizeCommand("npm run build:ui -- --verbose"), "npm run build:ui");
    assert.equal(sanitizeCommand("git status --short"), "git status");
    assert.equal(
      sanitizeCommand('curl -H "Authorization: Bearer sk-1234567890abcdef" https://secret.internal/api?token=xyz'),
      "curl",
    );
    assert.equal(
      sanitizeCommand('TOKEN=secret123 node -e "console.log(process.env.TOKEN)"'),
      "node",
    );
    assert.equal(sanitizeCommand('"pytest -k auth --password=123"'), "pytest");
  });

  it("strips USER_REQUEST wrapper tags and redacts secrets in sanitizeText", () => {
    const out = sanitizeText("<USER_REQUEST>\nCheck key=supersecret123 please\n</USER_REQUEST>", 42);
    assert.ok(!out.includes("USER_REQUEST"));
    assert.ok(!out.includes("supersecret123"));
    assert.ok(out.includes("[REDACTED]"));
  });

  it("redacts prefixed env/query keys and multi-word Authorization headers", () => {
    const cases = [
      { input: "GITHUB_TOKEN=abc12345", forbidden: "abc12345" },
      { input: "DB_PASSWORD=hunter2", forbidden: "hunter2" },
      { input: "OPENAI_API_KEY=mykey", forbidden: "mykey" },
      { input: "https://api.example.com/v1?access_token=xyz987&page=1", forbidden: "xyz987" },
      { input: "Authorization: Token mysecret123", forbidden: "mysecret123" },
      { input: "Authorization: ApiKey topsecret456", forbidden: "topsecret456" },
    ];

    for (const c of cases) {
      const out = redactSecrets(c.input);
      assert.ok(!out.includes(c.forbidden), `Expected ${c.forbidden} to be redacted in: ${out}`);
      assert.ok(out.includes("[REDACTED]"), `Expected [REDACTED] marker in: ${out}`);
    }
  });

  it("collapses embedded Windows and Unix absolute paths inside sanitizeText", () => {
    const winOut = sanitizeText(
      "Edit C:\\Users\\demoex1\\secret-proj\\src\\app.ts now",
      80,
    );
    assert.ok(!winOut.includes("demoex1"), `Unexpected username leak: ${winOut}`);
    assert.ok(!winOut.includes("secret-proj"), `Unexpected parent dir leak: ${winOut}`);
    assert.ok(winOut.includes("src/app.ts"), `Expected sanitized tail in: ${winOut}`);

    const unixOut = sanitizeText(
      "Inspect /home/alice/private/config/db.yml please",
      80,
    );
    assert.ok(!unixOut.includes("alice"), `Unexpected username leak: ${unixOut}`);
    assert.ok(!unixOut.includes("private"), `Unexpected parent dir leak: ${unixOut}`);
    assert.ok(unixOut.includes("config/db.yml"), `Expected sanitized tail in: ${unixOut}`);
  });
});
