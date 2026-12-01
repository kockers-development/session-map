import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

function ensureDist() {
  fs.mkdirSync(DIST, { recursive: true });
}

async function buildUi() {
  ensureDist();

  const bundled = await esbuild.build({
    entryPoints: [path.join(ROOT, "ui", "main.ts")],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    platform: "browser",
    minify: true,
    legalComments: "none",
  });

  const jsCode = bundled.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
  const cssCode = fs.readFileSync(path.join(ROOT, "ui", "styles.css"), "utf8");
  const templateHtml = fs.readFileSync(path.join(ROOT, "ui", "index.html"), "utf8");

  // Use replacer functions so `$&`, `` $` ``, `$'` inside bundled JS/CSS are NEVER expanded!
  const finalHtml = templateHtml
    .replace("<!-- INLINE_STYLES -->", () => `<style>\n${cssCode}\n</style>`)
    .replace("<!-- INLINE_SCRIPT -->", () => `<script>\n${jsCode}\n</script>`);

  if (finalHtml.includes("<!-- INLINE_")) {
    throw new Error("[build:ui] Unreplaced inline placeholder detected in dist/app.html");
  }

  const scriptMatch = finalHtml.match(/<script>\n([\s\S]*?)\n<\/script>/);
  if (!scriptMatch || !scriptMatch[1]) {
    throw new Error("[build:ui] Missing inline <script> block in dist/app.html");
  }
  // Verify bundled JS parses cleanly without SyntaxError
  new vm.Script(scriptMatch[1], { filename: "dist/app.html#inline-script" });

  const outPath = path.join(DIST, "app.html");
  fs.writeFileSync(outPath, finalHtml, "utf8");
  const kb = (Buffer.byteLength(finalHtml, "utf8") / 1024).toFixed(1);
  console.log(`[build:ui] wrote ${outPath} (${kb} KB)`);
}

async function buildServer() {
  ensureDist();

  const outPath = path.join(DIST, "server.mjs");
  await esbuild.build({
    entryPoints: [path.join(ROOT, "src", "server.ts")],
    bundle: true,
    outfile: outPath,
    platform: "node",
    format: "esm",
    target: "node20",
    minify: false,
    banner: {
      js: 'import { createRequire as __smCreateRequire } from "node:module"; const require = __smCreateRequire(import.meta.url);',
    },
  });

  const stat = fs.statSync(outPath);
  const kb = (stat.size / 1024).toFixed(1);
  console.log(`[build:server] wrote ${outPath} (${kb} KB)`);
}

const target = process.argv[2] ?? "all";

if (target === "ui") {
  await buildUi();
} else if (target === "server") {
  await buildServer();
} else if (target === "all") {
  await buildUi();
  await buildServer();
} else {
  console.error(`Unknown build target: ${target}`);
  process.exit(1);
}
