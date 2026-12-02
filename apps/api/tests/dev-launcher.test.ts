import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLocalDevEnvContent,
  DEMO_CREDENTIALS,
  ensureLocalEnvFile,
  extractSessionCookie,
  generateStrongSecret,
  parseDevArgs,
  resolvePnpmCommand,
  seedDemoWorkspace,
} from "../../../scripts/dev-helpers.mjs";
import { createTestApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "kulgo-dev-launcher-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("dev launcher helpers", () => {
  it("parses supported CLI flags and ignores pnpm '--' separator", () => {
    expect(parseDevArgs([])).toEqual({
      demo: false,
      db: false,
      open: true,
      help: false,
    });
    expect(parseDevArgs(["--", "--demo", "--db", "--no-open"])).toEqual({
      demo: true,
      db: true,
      open: false,
      help: false,
    });
    expect(parseDevArgs(["-h"])).toEqual({
      demo: false,
      db: false,
      open: true,
      help: true,
    });
  });

  it("rejects unknown CLI flags with a clear error", () => {
    expect(() => parseDevArgs(["--unknown-flag"])).toThrow(/Unknown option/);
  });

  it("generates strong secrets that pass strict production config validation", () => {
    const sessionSecret = generateStrongSecret("hex", 32);
    const arcadeDbPassword = generateStrongSecret("base64url", 24);

    expect(sessionSecret.length).toBeGreaterThanOrEqual(64);
    expect(arcadeDbPassword.length).toBeGreaterThanOrEqual(32);

    const parsed = loadConfig({
      NODE_ENV: "production",
      WEB_ORIGIN: "https://app.kulgo.example",
      SESSION_SECRET: sessionSecret,
      ARCADEDB_PASSWORD: arcadeDbPassword,
    });
    expect(parsed.SESSION_SECRET).toBe(sessionSecret);
    expect(parsed.ARCADEDB_PASSWORD).toBe(arcadeDbPassword);
  });

  it("updates template keys while preserving CRLF line endings and comments", () => {
    const template = [
      "# Header comment",
      "NODE_ENV=production",
      "WEB_ORIGIN=",
      "SESSION_SECRET=",
      "",
    ].join("\r\n");

    const output = buildLocalDevEnvContent(template, {
      NODE_ENV: "development",
      WEB_ORIGIN: "http://localhost:5173",
      SESSION_SECRET: "abc123",
      ARCADEDB_PASSWORD: "xyz",
    });

    expect(output).toContain("# Header comment\r\n");
    expect(output).toContain("NODE_ENV=development\r\n");
    expect(output).toContain("WEB_ORIGIN=http://localhost:5173\r\n");
    expect(output).toContain("SESSION_SECRET=abc123\r\n");
    expect(output).toContain("ARCADEDB_PASSWORD=xyz");
  });

  it("resolves pnpm execution without shell: true across platforms", () => {
    expect(
      resolvePnpmCommand(["--filter", "@kulgo/api", "dev"], {
        platform: "win32",
        execPath: "C:\\Program Files\\nodejs\\node.exe",
        env: { npm_execpath: "C:\\pnpm\\pnpm.cjs" },
      }),
    ).toEqual({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: ["C:\\pnpm\\pnpm.cjs", "--filter", "@kulgo/api", "dev"],
    });

    expect(
      resolvePnpmCommand(["install"], {
        platform: "win32",
        execPath: "C:\\Program Files\\nodejs\\node.exe",
        env: { ComSpec: "C:\\Windows\\System32\\cmd.exe" },
      }),
    ).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      args: ["/d", "/s", "/c", "pnpm", "install"],
    });

    expect(
      resolvePnpmCommand(["install"], {
        platform: "linux",
        execPath: "/usr/bin/node",
        env: {},
      }),
    ).toEqual({
      command: "pnpm",
      args: ["install"],
    });
  });

  it("creates .env from .env.example once and never overwrites an existing .env", () => {
    const dir = createTempDir();
    const examplePath = fileURLToPath(
      new URL("../../../.env.example", import.meta.url),
    );
    const exampleContent = readFileSync(examplePath, "utf8");
    writeFileSync(path.join(dir, ".env.example"), exampleContent, "utf8");

    const first = ensureLocalEnvFile(dir);
    expect(first.created).toBe(true);
    const createdEnv = readFileSync(first.envPath, "utf8");
    expect(createdEnv).toContain("NODE_ENV=development");
    expect(createdEnv).toContain("WEB_ORIGIN=http://localhost:5173");
    expect(createdEnv).toMatch(/^SESSION_SECRET=.{32,}$/m);
    expect(createdEnv).toMatch(/^ARCADEDB_PASSWORD=.{16,}$/m);

    writeFileSync(first.envPath, "CUSTOM=preserved\n", "utf8");
    const second = ensureLocalEnvFile(dir);
    expect(second.created).toBe(false);
    expect(readFileSync(first.envPath, "utf8")).toBe("CUSTOM=preserved\n");
  });

  it("extracts kulgo_session cookie from Set-Cookie headers", () => {
    const headers = new Headers();
    headers.append("set-cookie", "other=1; Path=/");
    headers.append(
      "set-cookie",
      "kulgo_session=token-abc-123; Path=/; HttpOnly; SameSite=Lax",
    );

    expect(extractSessionCookie(headers)).toBe("kulgo_session=token-abc-123");
    expect(extractSessionCookie(new Headers())).toBeNull();
  });

  it("seeds the demo account and Estonia Product X network idempotently against the real API", async () => {
    const app = createTestApp({
      WEB_ORIGIN: "http://localhost:5173",
    });

    const appFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url);
      return app.request(`${parsed.pathname}${parsed.search}`, init);
    };

    const first = await seedDemoWorkspace("http://127.0.0.1:4000", appFetch);
    expect(first.seeded).toBe(true);
    expect(first.alreadyExisted).toBe(false);
    expect(first.email).toBe(DEMO_CREDENTIALS.email);
    expect(first.summary?.products).toBeGreaterThanOrEqual(1);
    expect(first.summary?.facilities).toBeGreaterThanOrEqual(6);
    expect(first.summary?.lanes).toBeGreaterThanOrEqual(7);

    // Calling again (e.g. restarting in persistent --db mode) logs in and re-seeds idempotently
    const second = await seedDemoWorkspace("http://127.0.0.1:4000", appFetch);
    expect(second.seeded).toBe(true);
    expect(second.alreadyExisted).toBe(true);
    expect(second.summary).toEqual(first.summary);
  });

  it("handles an existing demo email with a different password gracefully", async () => {
    const app = createTestApp({
      WEB_ORIGIN: "http://localhost:5173",
    });

    // Pre-register the demo email with a different password
    const preRegister = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...DEMO_CREDENTIALS,
        password: "DifferentPassword999!",
      }),
    });
    expect(preRegister.status).toBe(201);

    const appFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url);
      return app.request(`${parsed.pathname}${parsed.search}`, init);
    };

    const result = await seedDemoWorkspace("http://127.0.0.1:4000", appFetch);
    expect(result.seeded).toBe(false);
    expect(result.alreadyExisted).toBe(true);
    expect(result.reason).toBe("existing-account-different-password");
  });
});
