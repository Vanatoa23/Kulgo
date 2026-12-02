import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const DEFAULT_API_PORT = 4000;
export const DEFAULT_WEB_PORT = 5173;

export const DEMO_CREDENTIALS = Object.freeze({
  email: "demo@kulgo.local",
  password: "KulgoDemo2026!",
  organizationName: "Tallinn Precision Systems OÜ",
  countryCode: "EE",
  sector: "Industrial Electronics",
});

const WEAK_SECRET_SUBSTRINGS = [
  "change-in-prod",
  "change-me",
  "kulgo-dev",
  "ci-test-password",
  "default",
  "secret",
  "password",
  "123456",
  "qwerty",
];

/**
 * Parses CLI flags passed to `scripts/dev.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ demo: boolean; db: boolean; open: boolean; help: boolean }}
 */
export function parseDevArgs(argv) {
  const options = {
    demo: false,
    db: false,
    open: true,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "--") {
      continue;
    }
    if (arg === "--demo") {
      options.demo = true;
    } else if (arg === "--db") {
      options.db = true;
    } else if (arg === "--no-open") {
      options.open = false;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(
        `Unknown option "${arg}". Run "pnpm dev -- --help" to see supported options.`,
      );
    }
  }

  return options;
}

/**
 * Generates a high-entropy random secret that satisfies apps/api/src/config.ts
 * even under strict production rules.
 *
 * @param {"hex" | "base64url"} encoding
 * @param {number} numBytes
 * @returns {string}
 */
export function generateStrongSecret(encoding, numBytes) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = randomBytes(numBytes).toString(encoding);
    const lower = candidate.toLowerCase();
    const isWeak = WEAK_SECRET_SUBSTRINGS.some((pattern) =>
      lower.includes(pattern),
    );
    if (!isWeak && new Set(candidate).size >= 6) {
      return candidate;
    }
  }
  return randomBytes(numBytes).toString(encoding);
}

/**
 * Replaces or appends key=value entries in an `.env` template while preserving
 * existing comments and line-ending style.
 *
 * @param {string} template
 * @param {Record<string, string>} overrides
 * @returns {string}
 */
export function buildLocalDevEnvContent(template, overrides) {
  const eol = template.includes("\r\n") ? "\r\n" : "\n";
  const lines = template.split(/\r?\n/);
  const applied = new Set();

  const updatedLines = lines.map((line) => {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) {
      return line;
    }
    const key = match[1];
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      applied.add(key);
      return `${key}=${overrides[key]}`;
    }
    return line;
  });

  const missingKeys = Object.keys(overrides).filter((key) => !applied.has(key));
  if (missingKeys.length > 0) {
    if (updatedLines.length > 0 && updatedLines[updatedLines.length - 1] !== "") {
      updatedLines.push("");
    }
    for (const key of missingKeys) {
      updatedLines.push(`${key}=${overrides[key]}`);
    }
  }

  return updatedLines.join(eol);
}

/**
 * Resolves how to spawn `pnpm` without `shell: true` (avoiding Node DEP0190
 * and extra `cmd.exe` wrappers on Windows when invoked via `pnpm`).
 *
 * @param {string[]} pnpmArgs
 * @param {{ platform?: NodeJS.Platform; execPath?: string; env?: NodeJS.ProcessEnv }} [runtime]
 * @returns {{ command: string; args: string[] }}
 */
export function resolvePnpmCommand(pnpmArgs, runtime = {}) {
  const platform = runtime.platform ?? process.platform;
  const execPath = runtime.execPath ?? process.execPath;
  const env = runtime.env ?? process.env;
  const npmExecPath = env.npm_execpath;

  if (npmExecPath && /\.(?:c|m)?js$/i.test(npmExecPath)) {
    return {
      command: execPath,
      args: [npmExecPath, ...pnpmArgs],
    };
  }

  if (platform === "win32") {
    return {
      command: env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", "pnpm", ...pnpmArgs],
    };
  }

  return {
    command: "pnpm",
    args: [...pnpmArgs],
  };
}

/**
 * Ensures a local `.env` file exists for `--db` mode. Never overwrites an
 * existing `.env` (uses atomic `wx` create flag).
 *
 * @param {string} repoRoot
 * @param {{ webOrigin?: string }} [options]
 * @returns {{ created: boolean; envPath: string }}
 */
export function ensureLocalEnvFile(repoRoot, options = {}) {
  const envPath = path.join(repoRoot, ".env");
  if (existsSync(envPath)) {
    return { created: false, envPath };
  }

  const examplePath = path.join(repoRoot, ".env.example");
  const template = existsSync(examplePath)
    ? readFileSync(examplePath, "utf8")
    : "";

  const webOrigin = options.webOrigin ?? `http://localhost:${DEFAULT_WEB_PORT}`;
  const content = buildLocalDevEnvContent(template, {
    NODE_ENV: "development",
    WEB_ORIGIN: webOrigin,
    SESSION_SECRET: generateStrongSecret("hex", 32),
    ARCADEDB_PASSWORD: generateStrongSecret("base64url", 24),
  });

  try {
    writeFileSync(envPath, content, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    return { created: true, envPath };
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "EEXIST") {
      return { created: false, envPath };
    }
    throw err;
  }
}

/**
 * Extracts a specific cookie `name=value` pair from HTTP response headers.
 *
 * @param {Headers} headers
 * @param {string} cookieName
 * @returns {string | null}
 */
export function extractSessionCookie(headers, cookieName = "kulgo_session") {
  const setCookies =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (() => {
          const single = headers.get("set-cookie");
          return single ? [single] : [];
        })();

  const prefix = `${cookieName}=`;
  for (const raw of setCookies) {
    const firstPart = raw.split(";")[0]?.trim();
    if (firstPart && firstPart.startsWith(prefix) && firstPart.length > prefix.length) {
      return firstPart;
    }
  }
  return null;
}

/**
 * Registers (or logs into) the local demo account and idempotently seeds the
 * Estonia "Product X" supply network via the public HTTP API.
 *
 * @param {string} apiBaseUrl
 * @param {typeof fetch} [fetchFn]
 * @returns {Promise<{
 *   seeded: boolean;
 *   alreadyExisted: boolean;
 *   reason?: string;
 *   email: string;
 *   password: string;
 *   summary?: { products: number; facilities: number; lanes: number };
 * }>}
 */
export async function seedDemoWorkspace(apiBaseUrl, fetchFn = fetch) {
  const base = apiBaseUrl.replace(/\/+$/, "");
  let alreadyExisted = false;

  let authRes = await fetchFn(`${base}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(DEMO_CREDENTIALS),
  });

  if (authRes.status === 409) {
    alreadyExisted = true;
    authRes = await fetchFn(`${base}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: DEMO_CREDENTIALS.email,
        password: DEMO_CREDENTIALS.password,
      }),
    });

    if (authRes.status === 401) {
      return {
        seeded: false,
        alreadyExisted: true,
        reason: "existing-account-different-password",
        email: DEMO_CREDENTIALS.email,
        password: DEMO_CREDENTIALS.password,
      };
    }
  }

  if (!authRes.ok) {
    const bodyText = await authRes.text().catch(() => "");
    throw new Error(
      `Demo account setup failed (${authRes.status}): ${bodyText || authRes.statusText}`,
    );
  }

  const cookieHeader = extractSessionCookie(authRes.headers);
  if (!cookieHeader) {
    throw new Error("Demo account authenticated, but no kulgo_session cookie was returned.");
  }

  const seedRes = await fetchFn(`${base}/api/v1/workspace/seed-demo`, {
    method: "POST",
    headers: {
      Cookie: cookieHeader,
    },
  });

  if (!seedRes.ok) {
    const bodyText = await seedRes.text().catch(() => "");
    throw new Error(
      `Demo workspace seeding failed (${seedRes.status}): ${bodyText || seedRes.statusText}`,
    );
  }

  const network = await seedRes.json();
  return {
    seeded: true,
    alreadyExisted,
    email: DEMO_CREDENTIALS.email,
    password: DEMO_CREDENTIALS.password,
    summary: {
      products: Array.isArray(network?.products) ? network.products.length : 0,
      facilities: Array.isArray(network?.facilities) ? network.facilities.length : 0,
      lanes: Array.isArray(network?.lanes) ? network.lanes.length : 0,
    },
  };
}
