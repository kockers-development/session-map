import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const PLUGIN_DEST = path.join(os.homedir(), ".gemini", "config", "plugins", "session-map");

const FILES_TO_COPY = [
  { src: path.join(ROOT, "plugin.json"), dest: path.join(PLUGIN_DEST, "plugin.json") },
  { src: path.join(ROOT, "mcp_config.json"), dest: path.join(PLUGIN_DEST, "mcp_config.json") },
  { src: path.join(ROOT, "README.md"), dest: path.join(PLUGIN_DEST, "README.md") },
  { src: path.join(ROOT, "LICENSE"), dest: path.join(PLUGIN_DEST, "LICENSE") },
  { src: path.join(ROOT, "SECURITY.md"), dest: path.join(PLUGIN_DEST, "SECURITY.md") },
  { src: path.join(ROOT, "assets", "logo.svg"), dest: path.join(PLUGIN_DEST, "assets", "logo.svg") },
  {
    src: path.join(ROOT, "skills", "session-map", "SKILL.md"),
    dest: path.join(PLUGIN_DEST, "skills", "session-map", "SKILL.md"),
  },
  { src: path.join(ROOT, "dist", "server.mjs"), dest: path.join(PLUGIN_DEST, "dist", "server.mjs") },
  { src: path.join(ROOT, "dist", "app.html"), dest: path.join(PLUGIN_DEST, "dist", "app.html") },
];

for (const { src } of FILES_TO_COPY) {
  if (!fs.existsSync(src)) {
    console.error(`[install:plugin] missing required file: ${src}. Run "npm run build" first.`);
    process.exit(1);
  }
}

for (const { src, dest } of FILES_TO_COPY) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

console.log(`[install:plugin] installed Session Map plugin to ${PLUGIN_DEST}`);
for (const { dest } of FILES_TO_COPY) {
  console.log(`  - ${path.relative(PLUGIN_DEST, dest)}`);
}
