const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  // Multi-word Authorization headers (Bearer, Basic, Token, ApiKey, Digest)
  {
    pattern: /\bAuthorization\s*:\s*(?:Bearer|Basic|Token|ApiKey|Digest)\s+[^\s"',;]+/gi,
    replacement: "Authorization: [REDACTED]",
  },
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: "Bearer [REDACTED]" },
  { pattern: /\bBasic\s+[A-Za-z0-9+/=]{6,}/gi, replacement: "Basic [REDACTED]" },
  { pattern: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}/g, replacement: "[REDACTED]" },
  { pattern: /\bgh[pousr]_[A-Za-z0-9_]{16,}/g, replacement: "[REDACTED]" },
  { pattern: /\bAIza[0-9A-Za-z\-_]{20,}/g, replacement: "[REDACTED]" },
  { pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}/g, replacement: "[REDACTED]" },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED]" },
  {
    pattern: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g,
    replacement: "$1[REDACTED]@",
  },
  // Prefixed env/query/camelCase sensitive keys (e.g. GITHUB_TOKEN=, DB_PASSWORD=, OPENAI_API_KEY=, access_token=)
  {
    pattern:
      /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|csrf[_-]?token))\s*([:=])\s*("[^"]*"|'[^']*'|[^\s,&;]+)/gi,
    replacement: "$1$2[REDACTED]",
  },
  // Bare key= / auth= pairs
  {
    pattern: /\b(key|auth)\s*([:=])\s*("[^"]*"|'[^']*'|[^\s,&;]+)/gi,
    replacement: "$1$2[REDACTED]",
  },
];

const EMBEDDED_WINDOWS_PATH_RE = /[A-Za-z]:\\[^\s"'<>|]+/g;
const EMBEDDED_UNIX_PATH_RE =
  /(?:^|(?<=[\s(\["'=,]))\/(?:Users|home|root|etc|var|opt|tmp|mnt)\/[^\s"'<>|),;]+/g;

const MULTI_WORD_SAFE_COMMANDS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "npx",
  "bun",
  "git",
  "docker",
  "kubectl",
  "cargo",
  "go",
  "dotnet",
  "pip",
  "uv",
  "gh",
  "make",
  "pytest",
  "vitest",
  "jest",
  "tsx",
]);

const THREE_WORD_SUBCOMMANDS = new Set(["run", "compose", "exec", "config", "remote", "stash", "worktree"]);

const SENSITIVE_SUBCOMMAND_PATTERN =
  /^(?:sk-|gh[pousr]_|AIza|xox[baprs]-|AKIA|Bearer$)/i;

export function unwrapJsonString(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  let value = typeof raw === "string" ? raw : String(raw);

  for (let i = 0; i < 3; i += 1) {
    const trimmed = value.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (typeof parsed === "string") {
          value = parsed;
          continue;
        }
      } catch {
        // Handle truncated or partially escaped quoted values safely
        value = trimmed.slice(1, -1).replace(/\\\\/g, "\\").replace(/\\"/g, '"');
        continue;
      }
    }
    break;
  }

  return value.trim();
}

export function redactSecrets(input: string): string {
  let result = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

export function sanitizePath(rawPath: unknown): string {
  let str = unwrapJsonString(rawPath);
  if (!str) return "";

  str = redactSecrets(str);
  str = str.replace(/^file:\/\/\/?/i, "");
  // Strip query or fragment if a URI was passed
  const qIdx = str.search(/[?#]/);
  if (qIdx !== -1) {
    str = str.slice(0, qIdx);
  }

  const normalized = str.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "");
  if (!normalized) return "";

  const segments = normalized
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== "." && !/^[a-zA-Z]:$/.test(seg));

  if (segments.length === 0) return "";
  const tail = segments.slice(-2).join("/");
  return tail.length > 64 ? `…${tail.slice(-63)}` : tail;
}

export function sanitizeUrl(rawUrl: unknown): string {
  const str = unwrapJsonString(rawUrl);
  if (!str) return "";

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(str) ? str : `https://${str}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.hostname) {
      return parsed.hostname.toLowerCase();
    }
  } catch {
    // Fallback below
  }

  const redacted = redactSecrets(str);
  const hostMatch = redacted.match(/(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)?(?:[^/\s@]+@)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (hostMatch?.[1]) {
    return hostMatch[1].toLowerCase();
  }

  return "[url]";
}

function stripWrappingQuotes(token: string): string {
  if (
    token.length >= 2 &&
    ((token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'")))
  ) {
    return token.slice(1, -1);
  }
  return token;
}

function isSafeSubcommandToken(token: string, allowColon: boolean): boolean {
  if (!token || token.startsWith("-")) return false;
  if (token.includes("=") || token.includes("/") || token.includes("\\") || token.includes("@") || token.includes("?")) {
    return false;
  }
  if (!allowColon && token.includes(":")) return false;
  if (SENSITIVE_SUBCOMMAND_PATTERN.test(token)) return false;
  const pattern = allowColon ? /^[a-zA-Z0-9:._-]{1,32}$/ : /^[a-zA-Z0-9._-]{1,32}$/;
  return pattern.test(token);
}

export function sanitizeCommand(rawCmd: unknown): string {
  const raw = unwrapJsonString(rawCmd);
  if (!raw) return "";

  // Take only the first command segment before shell chaining or newline
  const firstSegment = raw.split(/\r?\n|&&|\|\||[;|]/)[0]?.trim() ?? "";
  if (!firstSegment) return "";

  const rawTokens = firstSegment.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  const tokens = rawTokens.map(stripWrappingQuotes).filter(Boolean);

  // Skip leading env assignments (FOO=bar, $env:FOO=..., env, sudo)
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx]!;
    if (
      /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok) ||
      /^\$env:/i.test(tok) ||
      tok === "env" ||
      tok === "sudo" ||
      tok === "&"
    ) {
      idx += 1;
      continue;
    }
    break;
  }

  const execRaw = tokens[idx];
  if (!execRaw) return "shell";

  // Extract executable basename without .exe/.cmd/.bat/.ps1
  const execBase = execRaw
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/\.(exe|cmd|bat|ps1)$/i, "")
    .trim();

  if (!execBase) return "shell";
  const execLower = execBase.toLowerCase();

  if (execLower.includes("=") || execLower.includes("://") || SENSITIVE_SUBCOMMAND_PATTERN.test(execBase)) {
    return "shell";
  }

  const resultParts = [execBase];

  if (MULTI_WORD_SAFE_COMMANDS.has(execLower)) {
    const sub1 = tokens[idx + 1];
    if (sub1 && isSafeSubcommandToken(sub1, false)) {
      resultParts.push(sub1);
      if (THREE_WORD_SUBCOMMANDS.has(sub1.toLowerCase())) {
        const sub2 = tokens[idx + 2];
        const allowColon = execLower === "npm" || execLower === "pnpm" || execLower === "yarn" || execLower === "bun";
        if (sub2 && isSafeSubcommandToken(sub2, allowColon)) {
          resultParts.push(sub2);
        }
      }
    }
  }

  return redactSecrets(resultParts.join(" "));
}

export function sanitizeText(rawText: unknown, maxLen = 48): string {
  let str = unwrapJsonString(rawText);
  if (!str) return "";

  // Strip common Antigravity wrapper tags
  str = str
    .replace(/<\/?(?:USER_REQUEST|SYSTEM_MESSAGE|RULE|INSTRUCTIONS)[^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Redact secrets first, then collapse embedded absolute Windows & Unix paths
  str = redactSecrets(str);
  str = str.replace(EMBEDDED_WINDOWS_PATH_RE, (match) => sanitizePath(match) || match);
  str = str.replace(EMBEDDED_UNIX_PATH_RE, (match) => sanitizePath(match) || match);
  str = redactSecrets(str);

  if (str.length <= maxLen) return str;
  return `${str.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}
