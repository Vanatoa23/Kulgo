#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_API_PORT,
  DEFAULT_WEB_PORT,
  ensureLocalEnvFile,
  parseDevArgs,
  resolvePnpmCommand,
  seedDemoWorkspace,
} from "./dev-helpers.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const API_PORT = DEFAULT_API_PORT;
const WEB_PORT = DEFAULT_WEB_PORT;
const API_BASE_URL = `http://127.0.0.1:${API_PORT}`;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const ARCADEDB_READY_URL = "http://127.0.0.1:2480/api/v1/ready";
const SHUTDOWN_GRACE_MS = 2500;
const WIN_CTRL_C_EXIT_CODE = 3221225786; // 0xC000013A (STATUS_CONTROL_C_EXIT)

const IS_WINDOWS = process.platform === "win32";
const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

const COLORS = {
  reset: USE_COLOR ? "\x1b[0m" : "",
  bold: USE_COLOR ? "\x1b[1m" : "",
  dim: USE_COLOR ? "\x1b[2m" : "",
  cyan: USE_COLOR ? "\x1b[36m" : "",
  green: USE_COLOR ? "\x1b[32m" : "",
  yellow: USE_COLOR ? "\x1b[33m" : "",
  red: USE_COLOR ? "\x1b[31m" : "",
};

function logInfo(message) {
  console.log(`${COLORS.cyan}[kulgo]${COLORS.reset} ${message}`);
}

function logError(message) {
  console.error(`${COLORS.red}[kulgo]${COLORS.reset} ${message}`);
}

function printHelp() {
  console.log(`
Kulgo one-line local launcher

Usage:
  pnpm dev                  Start API (in-memory, no Docker) + Web UI and open browser
  pnpm dev:demo             Same as "pnpm dev" + pre-seed demo account & Estonia Product X data
  pnpm dev:db               Start ArcadeDB (Docker) + bootstrap schema + API + Web UI

Options:
  --demo                    Create/use local demo account and seed Estonia Product X test data
  --db                      Use persistent ArcadeDB via Docker Compose (auto-creates .env if missing)
  --no-open                 Do not automatically open the browser
  -h, --help                Show this help message

Examples (PowerShell / macOS / Linux):
  pnpm dev:demo
  pnpm dev -- --no-open
  pnpm dev:db -- --demo
`.trim());
}

/**
 * Checks whether any local process is already accepting connections on `port`.
 *
 * @param {number} port
 * @returns {Promise<boolean>}
 */
function isPortListening(port) {
  const probe = (host) =>
    new Promise((resolve) => {
      const socket = net.createConnection({ port, host });
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };
      socket.setTimeout(300);
      socket.once("connect", () => done(true));
      socket.once("timeout", () => done(false));
      socket.once("error", () => done(false));
    });

  return Promise.all([probe("127.0.0.1"), probe("::1")]).then(
    ([v4, v6]) => v4 || v6,
  );
}

/**
 * Runs a command synchronously without `shell: true`, returning status & error.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string; env?: NodeJS.ProcessEnv; silent?: boolean }} [options]
 * @returns {{ status: number | null; error: NodeJS.ErrnoException | undefined }}
 */
function execCommandSync(command, args, options = {}) {
  const resolved =
    command === "pnpm" ? resolvePnpmCommand(args) : { command, args };
  const result = spawnSync(resolved.command, resolved.args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    stdio: options.silent ? "ignore" : "inherit",
    shell: false,
  });

  return {
    status: result.status,
    error: result.error,
  };
}

/**
 * Attaches line-buffered prefixed logging to a child stream.
 *
 * @param {NodeJS.ReadableStream | null} stream
 * @param {string} prefix
 * @param {NodeJS.WriteStream} target
 */
function pipePrefixed(stream, prefix, target) {
  if (!stream) return;
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
      buffer = "";
    }
  });
}

/**
 * Spawns a long-running workspace service with prefixed output and no `shell: true`.
 *
 * @param {string} label
 * @param {string} color
 * @param {string[]} pnpmArgs
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
function spawnPnpmService(label, color, pnpmArgs, options = {}) {
  const resolved = resolvePnpmCommand(pnpmArgs);
  const child = spawn(resolved.command, resolved.args, {
    cwd: REPO_ROOT,
    env: options.env ?? process.env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    detached: !IS_WINDOWS,
  });

  const prefix = `${color}[${label}]${COLORS.reset}`;
  pipePrefixed(child.stdout, prefix, process.stdout);
  pipePrefixed(child.stderr, prefix, process.stderr);

  return child;
}

/**
 * Sends a termination signal to a child process and its entire process tree.
 *
 * @param {import("node:child_process").ChildProcess | null} child
 * @param {"SIGTERM" | "SIGKILL"} [signal]
 */
function signalProcessTree(child, signal = "SIGTERM") {
  if (!child || typeof child.pid !== "number") {
    return;
  }

  if (IS_WINDOWS) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }

  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Process already exited
    }
  }
}

/**
 * Waits for a child process to finish exiting, up to `timeoutMs`.
 *
 * @param {import("node:child_process").ChildProcess | null} child
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      resolve();
    }, timeoutMs);
    timer.unref();
    const onExit = () => {
      clearTimeout(timer);
      resolve();
    };
    child.once("exit", onExit);
  });
}

/**
 * Polls an HTTP endpoint until it returns a 2xx response or times out.
 *
 * @param {string} url
 * @param {{ timeoutMs: number; label: string; shouldAbort?: () => boolean }} options
 */
async function waitForHttpOk(url, { timeoutMs, label, shouldAbort }) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (shouldAbort?.()) {
      throw new Error(`${label} exited before becoming ready.`);
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        const res = await fetch(url, { signal: controller.signal });
        await res.body?.cancel().catch(() => {});
        if (res.ok) {
          return;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Keep polling until deadline
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(`Timed out waiting for ${label} at ${url}.`);
}

/**
 * Opens the URL in the user's default browser without blocking or crashing on
 * headless systems.
 *
 * @param {string} url
 */
function openBrowser(url) {
  let command;
  let args;
  if (IS_WINDOWS) {
    command = "cmd";
    args = ["/c", "start", "", url];
  } else if (process.platform === "darwin") {
    command = "open";
    args = [url];
  } else {
    command = "xdg-open";
    args = [url];
  }

  try {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
    child.on("error", () => {
      // Ignore on headless machines where xdg-open/open is unavailable
    });
    child.unref();
  } catch {
    // Non-fatal: URL is already printed in the banner
  }
}

function ensureDependenciesInstalled() {
  const requiredDirs = [
    path.join(REPO_ROOT, "node_modules"),
    path.join(REPO_ROOT, "apps", "api", "node_modules"),
    path.join(REPO_ROOT, "apps", "web", "node_modules"),
  ];
  const missing = requiredDirs.some((dir) => !existsSync(dir));
  if (!missing) {
    return;
  }

  logInfo("Dependencies not installed yet — running pnpm install...");
  const { status, error } = execCommandSync("pnpm", ["install"]);
  if (error) {
    throw new Error(`Failed to run pnpm install: ${error.message}`);
  }
  if (status !== 0) {
    throw new Error(`pnpm install failed with exit code ${status}.`);
  }
}

async function prepareArcadeDb() {
  const dockerCheck = execCommandSync("docker", ["info"], { silent: true });
  if (dockerCheck.error) {
    if (dockerCheck.error.code === "ENOENT") {
      throw new Error(
        'Docker is not installed or not on PATH. Install Docker Desktop/Engine, or run "pnpm dev:demo" for zero-Docker in-memory mode.',
      );
    }
    throw new Error(
      `Failed to check Docker availability (${dockerCheck.error.message}). Or run "pnpm dev:demo" for zero-Docker in-memory mode.`,
    );
  }
  if (dockerCheck.status !== 0) {
    throw new Error(
      'Docker daemon is not running. Start Docker Desktop/Engine, or run "pnpm dev:demo" for zero-Docker in-memory mode.',
    );
  }

  const envResult = ensureLocalEnvFile(REPO_ROOT, { webOrigin: WEB_URL });
  if (envResult.created) {
    logInfo(
      "Created .env from .env.example with local development defaults and generated secrets.",
    );
  }

  logInfo("Starting ArcadeDB container via Docker Compose...");
  const composeResult = execCommandSync("docker", [
    "compose",
    "--env-file",
    ".env",
    "-f",
    "infra/docker-compose.yml",
    "up",
    "-d",
    "arcadedb",
  ]);
  if (composeResult.error || composeResult.status !== 0) {
    throw new Error(
      "Failed to start ArcadeDB. Check your .env values (especially ARCADEDB_PASSWORD) or delete .env and re-run to auto-generate one.",
    );
  }

  logInfo("Waiting for ArcadeDB to become ready...");
  await waitForHttpOk(ARCADEDB_READY_URL, {
    timeoutMs: 60_000,
    label: "ArcadeDB",
  });

  logInfo("Bootstrapping ArcadeDB schema (idempotent)...");
  const bootstrapResult = execCommandSync("pnpm", ["db:bootstrap"], {
    env: {
      ...process.env,
      NODE_ENV: "development",
    },
  });
  if (bootstrapResult.error || bootstrapResult.status !== 0) {
    throw new Error(
      `pnpm db:bootstrap failed with exit code ${bootstrapResult.status ?? "unknown"}.`,
    );
  }
}

function isCtrlCExit(code, signal) {
  return (
    signal === "SIGINT" ||
    (IS_WINDOWS && code === WIN_CTRL_C_EXIT_CODE)
  );
}

function printReadyBanner({ options, demoResult }) {
  const modeLabel = options.db
    ? "ArcadeDB (persistent Docker)"
    : "In-memory (zero-Docker)";

  console.log("");
  console.log(`${COLORS.bold}${COLORS.green}====================================================${COLORS.reset}`);
  console.log(`${COLORS.bold}  Kulgo is ready!${COLORS.reset}`);
  console.log(`${COLORS.bold}${COLORS.green}====================================================${COLORS.reset}`);
  console.log(`  App:   ${COLORS.bold}${WEB_URL}${COLORS.reset}`);
  console.log(`  API:   ${API_BASE_URL}`);
  console.log(`  Mode:  ${modeLabel}`);

  if (demoResult?.seeded) {
    const { products, facilities, lanes } = demoResult.summary ?? {};
    console.log("");
    console.log(`  ${COLORS.bold}Demo account (Estonia Product X pre-loaded):${COLORS.reset}`);
    console.log(`    Email:    ${COLORS.cyan}${demoResult.email}${COLORS.reset}`);
    console.log(`    Password: ${COLORS.cyan}${demoResult.password}${COLORS.reset}`);
    if (products || facilities || lanes) {
      console.log(
        `    Data:     ${products} product(s), ${facilities} facilities, ${lanes} supply lanes`,
      );
    }
    console.log(
      `  ${COLORS.dim}(You can also click Register to test fresh onboarding.)${COLORS.reset}`,
    );
  } else if (demoResult?.reason === "existing-account-different-password") {
    console.log("");
    console.log(
      `  ${COLORS.yellow}Note:${COLORS.reset} ${demoResult.email} already exists with a different password; skipped demo seeding.`,
    );
  }

  console.log("");
  console.log(`  ${COLORS.dim}Press Ctrl+C to stop API and Web.${COLORS.reset}`);
  if (options.db) {
    console.log(
      `  ${COLORS.dim}ArcadeDB stays running in Docker (stop with: docker compose -f infra/docker-compose.yml stop arcadedb).${COLORS.reset}`,
    );
  }
  console.log(`${COLORS.bold}${COLORS.green}====================================================${COLORS.reset}`);
  console.log("");
}

async function main() {
  let options;
  try {
    options = parseDevArgs(process.argv.slice(2));
  } catch (err) {
    logError(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  if (options.help) {
    printHelp();
    process.exit(0);
  }

  ensureDependenciesInstalled();

  const [apiBusy, webBusy] = await Promise.all([
    isPortListening(API_PORT),
    isPortListening(WEB_PORT),
  ]);
  if (apiBusy) {
    logError(
      `Port ${API_PORT} is already in use. Stop the existing process on port ${API_PORT} and try again.`,
    );
    process.exit(1);
  }
  if (webBusy) {
    logError(
      `Port ${WEB_PORT} is already in use. Stop the existing process on port ${WEB_PORT} and try again.`,
    );
    process.exit(1);
  }

  if (options.db) {
    await prepareArcadeDb();
  }

  let apiChild = null;
  let webChild = null;
  let shuttingDown = false;
  let forceKilled = false;
  let apiExited = false;
  let webExited = false;

  const shutdown = (exitCode) => {
    if (shuttingDown) {
      if (!forceKilled) {
        forceKilled = true;
        signalProcessTree(webChild, "SIGKILL");
        signalProcessTree(apiChild, "SIGKILL");
        process.exit(exitCode);
      }
      return;
    }
    shuttingDown = true;
    logInfo("Shutting down Kulgo servers...");
    signalProcessTree(webChild, "SIGTERM");
    signalProcessTree(apiChild, "SIGTERM");

    void Promise.all([
      waitForChildExit(webChild, SHUTDOWN_GRACE_MS),
      waitForChildExit(apiChild, SHUTDOWN_GRACE_MS),
    ]).then(() => {
      if (!IS_WINDOWS) {
        signalProcessTree(webChild, "SIGKILL");
        signalProcessTree(apiChild, "SIGKILL");
      }
      process.exit(exitCode);
    });
  };

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
  if (!IS_WINDOWS) {
    process.on("SIGHUP", () => shutdown(0));
  }

  try {
    logInfo(
      options.db
        ? "Starting Kulgo API (ArcadeDB mode)..."
        : "Starting Kulgo API (in-memory zero-Docker mode)...",
    );

    apiChild = spawnPnpmService(
      "api",
      COLORS.cyan,
      options.db
        ? ["--filter", "@kulgo/api", "dev"]
        : ["--filter", "@kulgo/api", "start:memory"],
      {
        env: {
          ...process.env,
          NODE_ENV: "development",
          PORT: String(API_PORT),
          WEB_ORIGIN: WEB_URL,
        },
      },
    );

    apiChild.on("error", (err) => {
      apiExited = true;
      if (!shuttingDown) {
        logError(`Failed to start API server: ${err.message}`);
        shutdown(1);
      }
    });

    apiChild.on("exit", (code, signal) => {
      apiExited = true;
      if (!shuttingDown) {
        if (isCtrlCExit(code, signal)) {
          shutdown(0);
          return;
        }
        logError(
          `API server exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}).`,
        );
        shutdown(code && code !== 0 ? code : 1);
      }
    });

    await waitForHttpOk(`${API_BASE_URL}/api/v1/health`, {
      timeoutMs: 30_000,
      label: "Kulgo API",
      shouldAbort: () => apiExited || shuttingDown,
    });
    if (shuttingDown) return;

    let demoResult = null;
    if (options.demo) {
      logInfo("Seeding local demo account and Estonia Product X test data...");
      demoResult = await seedDemoWorkspace(API_BASE_URL);
      if (shuttingDown) return;
    }

    logInfo("Starting Kulgo Web UI (Vite)...");
    webChild = spawnPnpmService("web", COLORS.green, ["--filter", "@kulgo/web", "dev"]);

    webChild.on("error", (err) => {
      webExited = true;
      if (!shuttingDown) {
        logError(`Failed to start Web server: ${err.message}`);
        shutdown(1);
      }
    });

    webChild.on("exit", (code, signal) => {
      webExited = true;
      if (!shuttingDown) {
        if (isCtrlCExit(code, signal)) {
          shutdown(0);
          return;
        }
        logError(
          `Web server exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}).`,
        );
        shutdown(code && code !== 0 ? code : 1);
      }
    });

    await waitForHttpOk(WEB_URL, {
      timeoutMs: 30_000,
      label: "Kulgo Web UI",
      shouldAbort: () => webExited || shuttingDown,
    });
    if (shuttingDown) return;

    printReadyBanner({ options, demoResult });

    const shouldOpen =
      options.open &&
      process.env.CI !== "true" &&
      process.env.KULGO_NO_OPEN !== "1";
    if (shouldOpen) {
      openBrowser(WEB_URL);
    }
  } catch (err) {
    if (shuttingDown) {
      return;
    }
    logError(err instanceof Error ? err.message : String(err));
    shutdown(1);
  }
}

main().catch((err) => {
  logError(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
