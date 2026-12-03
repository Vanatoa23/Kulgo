import {
  AlertNotificationPreferenceSchema,
  AnalyticsSummarySchema,
  ExecutiveReportSchema,
  RiskSignalSchema,
  WorkspaceNetworkResponseSchema,
} from "@kulgo/shared";
import { describe, expect, it, vi } from "vitest";
import { createTestApp } from "../src/app.js";
import { ArcadeDbRiskSignalRepository, DEMO_RISK_SIGNALS } from "../src/analytics/risk-signals.js";
import type { ArcadeDbClient } from "../src/db/client.js";
import { InMemoryAlertRepository } from "../src/intelligence/alert-repository.js";
import { LlmRouter } from "../src/intelligence/llm-router.js";
import { InMemoryCaptureEmailProvider } from "../src/intelligence/notifications.js";
import { IntelligenceRunner } from "../src/intelligence/runner.js";
import { InMemoryAuthRepository } from "../src/auth/repository.js";
import { InMemoryInvitationRepository } from "../src/invites/repository.js";
import { InMemoryWorkspaceRepository } from "../src/workspace/repository.js";
import { seedEstoniaProductXDemo } from "../src/workspace/seed-demo.js";

// Exercise the SQL repository and its consumers with a small stateful database double.
function database() {
  const rows: Record<string, unknown>[] = [];
  const db: ArcadeDbClient = {
    async healthCheck() { return { connected: true, latencyMs: 0 }; },
    async ensureDatabase() {},
    async query<T>(_language: unknown, sql: string, params?: Record<string, unknown>): Promise<T[]> {
      let selected = rows;
      if (sql.includes("expiresAt IS NOT NULL")) {
        selected = rows.filter(r => r.active && typeof r.expiresAt === "string" && r.expiresAt <= String(params?.nowIso));
      } else if (sql.includes("WHERE active = true")) {
        selected = rows.filter(r => r.active);
      } else if (sql.includes("WHERE signalId")) {
        selected = rows.filter(r => r.signalId === params?.signalId || (params?.dedupeKey && r.dedupeKey === params.dedupeKey));
      }
      return selected.map(r => ({ ...r })) as T[];
    },
    async command<T>(_language: unknown, sql: string, params?: Record<string, unknown>): Promise<T[]> {
      if (sql.includes("CREATE VERTEX")) rows.push({ ...params });
      else if (sql.includes("expiresAt IS NOT NULL")) {
        for (const r of rows) if (r.active && typeof r.expiresAt === "string" && r.expiresAt <= String(params?.nowIso)) Object.assign(r, { active: false, lifecycle: "RESOLVED", resolvedAt: params?.nowIso });
      } else if (sql.includes("UPDATE RiskSignal")) {
        const row = rows.find(r => r.signalId === params?.signalId);
        if (row) Object.assign(row, params);
      }
      return [];
    },
  };
  return db;
}

describe("database risk signals", () => {
  it("returns no signals for an empty database and after the last signal expires", async () => {
    const repo = new ArcadeDbRiskSignalRepository(database());
    expect(await repo.listActive()).toEqual([]);
    const real = { ...DEMO_RISK_SIGNALS[0]!, signalId: "real-signal", expiresAt: "2026-01-01T00:00:00Z" };
    await repo.upsertSignal(real);
    expect((await repo.listActive()).map(s => s.signalId)).toEqual(["real-signal"]);
    expect(await repo.resolveExpired("2026-01-02T00:00:00Z")).toBe(1);
    expect(await repo.listActive()).toEqual([]);
  });

  it("persists demo signals only when explicitly seeded", async () => {
    const repo = new ArcadeDbRiskSignalRepository(database());
    expect(await repo.listActive()).toEqual([]);
    expect((await repo.ensureDemoSignals()).map(s => s.signalId)).toEqual(DEMO_RISK_SIGNALS.map(s => s.signalId));
    expect((await repo.listActive()).map(s => s.signalId)).toEqual(DEMO_RISK_SIGNALS.map(s => s.signalId));
    expect(await repo.ensureDemoSignals()).toHaveLength(2);
  });

  it("preserves external provenance for legacy feed records without URLs", async () => {
    const db = database();
    const { sourceType: _sourceType, ...legacy } = DEMO_RISK_SIGNALS[0]!;
    const cases = [
      { signalId: "gdacs-fl-synthetic", expected: "EXTERNAL" },
      { signalId: "usgs-synthetic", expected: "EXTERNAL" },
      { signalId: "portwatch-synthetic", expected: "EXTERNAL" },
      { signalId: "meteoalarm-ee-synthetic", expected: "EXTERNAL" },
      { signalId: "sig-s2-synthetic", expected: "EXTERNAL" },
      { signalId: "legacy-linked", sourceUrls: ["https://example.com/notice"], expected: "EXTERNAL" },
      { signalId: "legacy-manual", expected: "MANUAL" },
      { signalId: legacy.signalId, expected: "DEMO" },
    ];
    for (const { expected: _expected, ...row } of cases) {
      await db.command("sql", "CREATE VERTEX RiskSignal", { ...legacy, ...row });
    }
    const signals = await new ArcadeDbRiskSignalRepository(db).listActive();
    expect(signals.map(({ signalId, sourceType }) => [signalId, sourceType]))
      .toEqual(cases.map(({ signalId, expected }) => [signalId, expected]));
  });

  it("does not dispatch demo alerts on empty or fully expired production feeds", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const riskSignalRepo = new ArcadeDbRiskSignalRepository(database());
    const authRepo = new InMemoryAuthRepository();
    const workspaceRepo = new InMemoryWorkspaceRepository();
    await seedEstoniaProductXDemo(workspaceRepo, orgId);
    const inviteRepo = new InMemoryInvitationRepository({ authRepo, workspaceRepo });
    const alertRepo = new InMemoryAlertRepository();
    await alertRepo.upsertNotificationPreference({ orgId, instantRedEmailEnabled: true, emailRecipients: ["ops@example.com"], webhookUrl: "https://example.com/hook", webhookSecret: "a-long-secret-for-test-purposes" });
    const email = new InMemoryCaptureEmailProvider();
    const fetchFn = vi.fn<typeof fetch>(async () => new Response("ok"));
    const runner = new IntelligenceRunner({ authRepo, workspaceRepo, inviteRepo, riskSignalRepo, alertRepo, llmRouter: new LlmRouter([]), redEmailProvider: email, fromEmail: "alerts@example.com", fetchFn, fetchStage1: async () => ({ signals: [], errors: [] }) });
    const empty = await runner.runSweep({ orgIds: [orgId], nowIso: "2026-01-02T00:00:00Z" });
    expect(empty.dispatch.emailsSent).toBe(0);
    expect(empty.dispatch.webhooksSent).toBe(0);
    await riskSignalRepo.upsertSignal({ ...DEMO_RISK_SIGNALS[0]!, signalId: "real-signal", expiresAt: "2026-01-01T00:00:00Z" });
    const expired = await runner.runSweep({ orgIds: [orgId], nowIso: "2026-01-02T00:00:00Z" });
    expect(expired.resolvedExpired).toBe(1);
    expect(expired.dispatch.emailsSent).toBe(0);
    expect(expired.dispatch.webhooksSent).toBe(0);
    expect(email.sent).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("keeps future planned and ongoing signals active in ArcadeDB past feed staleness TTL until eventEndAt", async () => {
    const repo = new ArcadeDbRiskSignalRepository(database());
    await repo.upsertSignal({
      ...DEMO_RISK_SIGNALS[0]!,
      signalId: "planned-strike-db",
      lifecycle: "PLANNED",
      eventStartAt: "2026-01-10T00:00:00Z",
      eventEndAt: "2026-01-14T00:00:00Z",
      expiresAt: "2026-01-07T00:00:00Z",
    });

    expect(await repo.resolveExpired("2026-01-08T00:00:00Z")).toBe(0);
    expect((await repo.listActive())[0]?.lifecycle).toBe("PLANNED");

    expect(await repo.resolveExpired("2026-01-11T00:00:00Z")).toBe(0);
    expect((await repo.listActive())[0]?.lifecycle).toBe("ACTIVE");

    expect(await repo.resolveExpired("2026-01-15T00:00:00Z")).toBe(1);
    expect(await repo.listActive()).toEqual([]);
  });
});

function extractCookie(res: Response): string {
  const match = /kulgo_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "");
  if (!match?.[1]) throw new Error("Missing session cookie");
  return `kulgo_session=${match[1]}`;
}

describe("Issue #106 & #111 — Demo signal isolation, opt-in, export exclusion, and Period Window recalculation", () => {
  it("allows explicit member preview on a fresh catalog without turning on the organization preference", async () => {
    const app = createTestApp();
    const post = (path: string, body: object, cookie?: string) =>
      app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body),
      });
    const owner = await post("/api/v1/auth/register", {
      email: "owner-preview@example.com", password: "SyntheticPreviewOwner2026!",
      organizationName: "Preview Workshop", countryCode: "EE", sector: "Electronics",
    });
    expect(owner.status).toBe(201);
    const ownerCookie = extractCookie(owner);
    const member = { email: "member-preview@example.com", password: "SyntheticPreviewMember2026!" };
    expect((await post("/api/v1/auth/members", { ...member, role: "MEMBER" }, ownerCookie)).status)
      .toBe(201);
    const login = await post("/api/v1/auth/login", member);
    expect(login.status).toBe(200);
    const memberCookie = extractCookie(login);
    const get = async (path: string, cookie = memberCookie) => {
      const response = await app.request(`/api/v1/${path}`, { headers: { Cookie: cookie } });
      expect(response.status).toBe(200);
      return response.json();
    };
    const demoIds = DEMO_RISK_SIGNALS.map((signal) => signal.signalId);
    const readFeedSignals = (feed: unknown) =>
      RiskSignalSchema.array().parse((feed as { signals: unknown }).signals);
    expect(WorkspaceNetworkResponseSchema.parse(await get("workspace/network")).riskSignals).toEqual([]);
    const network = WorkspaceNetworkResponseSchema.parse(await get("workspace/network?includeDemoSignals=true"));
    const summary = AnalyticsSummarySchema.parse(await get("analytics/summary?includeDemoSignals=true"));
    const feed = readFeedSignals(await get("alerts/feed?includeDemoSignals=true"));
    for (const signals of [network.riskSignals, summary.riskSignals, feed]) {
      expect(signals.map((signal) => signal.signalId)).toEqual(demoIds);
    }

    const seed = await post("/api/v1/workspace/seed-demo", {}, memberCookie);
    expect(seed.status).toBe(201);
    expect(WorkspaceNetworkResponseSchema.parse(await seed.json()).riskSignals).toHaveLength(2);
    const storedPreference = AlertNotificationPreferenceSchema.parse(await get("alerts/preferences", ownerCookie));
    expect(storedPreference.includeDemoSignals).toBe(false);
    expect(readFeedSignals(await get("alerts/feed", ownerCookie))).toEqual([]);
    const report = ExecutiveReportSchema.parse(await get("analytics/report", ownerCookie));
    expect(report.analytics.riskSignals).toEqual([]);
    expect(report.analytics.esg.includesDemoData).toBe(true);
  });

  it("never surfaces demo signals to fresh non-demo workspaces even after another org seeds demo, and excludes demo entries from operational exports by default", async () => {
    const app = createTestApp();

    // Org 1 seeds demo workspace.
    const demoReg = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "demo-owner@tallinn-demo.ee",
        password: "KulgoDemoPassword2026!",
        organizationName: "Tallinn Demo OÜ",
        countryCode: "EE",
        sector: "Electronics",
      }),
    });
    expect(demoReg.status).toBe(201);
    const demoCookie = extractCookie(demoReg);
    const seedRes = await app.request("/api/v1/workspace/seed-demo", {
      method: "POST",
      headers: { Cookie: demoCookie },
    });
    expect(seedRes.status).toBe(201);

    // Org 2 registers as a fresh non-demo workspace and adds a China supplier
    const freshReg = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "ops@nordic-robotics.ee",
        password: "KulgoFreshPassword2026!",
        organizationName: "Nordic Robotics OÜ",
        countryCode: "EE",
        sector: "Electronics",
      }),
    });
    expect(freshReg.status).toBe(201);
    const freshCookie = extractCookie(freshReg);

    const addChinaRes = await app.request("/api/v1/workspace/facilities", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: freshCookie },
      body: JSON.stringify({
        name: "Shenzhen CellTech Ltd",
        kind: "FACTORY",
        countryCode: "CN",
        lat: 22.5431,
        lng: 114.0579,
        isOwnFacility: false,
      }),
    });
    expect(addChinaRes.status).toBe(201);

    // Fresh non-demo workspace MUST see 0 demo signals across network, alerts feed, summary, and exports
    const freshNetwork = (await (
      await app.request("/api/v1/workspace/network", { headers: { Cookie: freshCookie } })
    ).json()) as { riskSignals: Array<{ sourceType: string }> };
    expect(freshNetwork.riskSignals).toEqual([]);

    const freshFeed = (await (
      await app.request("/api/v1/alerts/feed", { headers: { Cookie: freshCookie } })
    ).json()) as {
      signals: Array<{ sourceType: string }>;
      facilityMatches: unknown[];
    };
    expect(freshFeed.signals).toEqual([]);
    expect(freshFeed.facilityMatches).toEqual([]);

    const freshSummary = (await (
      await app.request("/api/v1/analytics/summary", { headers: { Cookie: freshCookie } })
    ).json()) as { riskSignals: unknown[]; alerts: unknown[] };
    expect(freshSummary.riskSignals).toEqual([]);

    // Explicit opt-in enables DEMO-tagged signals for Org 2
    const optInRes = await app.request("/api/v1/alerts/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: freshCookie },
      body: JSON.stringify({ includeDemoSignals: true }),
    });
    expect(optInRes.status).toBe(200);

    const optedInFeed = (await (
      await app.request("/api/v1/alerts/feed", { headers: { Cookie: freshCookie } })
    ).json()) as {
      signals: Array<{ signalId: string; sourceType: string }>;
      facilityMatches: Array<{ signalId: string }>;
    };
    expect(optedInFeed.signals.length).toBe(2);
    expect(optedInFeed.signals.every((s) => s.sourceType === "DEMO")).toBe(true);
    expect(
      optedInFeed.facilityMatches.some((m) => m.signalId === "sig-china-corridor-01"),
    ).toBe(true);

    // Operational executive report export STILL excludes demo signals by default even when opted in
    const defaultReport = (await (
      await app.request("/api/v1/analytics/report", { headers: { Cookie: freshCookie } })
    ).json()) as { analytics: { riskSignals: Array<{ sourceType: string }> } };
    expect(
      defaultReport.analytics.riskSignals.some((s) => s.sourceType === "DEMO"),
    ).toBe(false);

    // Explicitly passing ?includeDemoSignals=true includes them in the export
    const optInReport = (await (
      await app.request("/api/v1/analytics/report?includeDemoSignals=true", {
        headers: { Cookie: freshCookie },
      })
    ).json()) as { analytics: { riskSignals: Array<{ sourceType: string }> } };
    expect(
      optInReport.analytics.riskSignals.some((s) => s.sourceType === "DEMO"),
    ).toBe(true);
  });

  it("recalculates financial risk and Scope 3 carbon KPIs when Period Window bounds (Next 90d) are supplied", async () => {
    const app = createTestApp();
    const reg = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "pw-test@tallinn-mfg.ee",
        password: "KulgoPwPassword2026!",
        organizationName: "Tallinn Period Window OÜ",
        countryCode: "EE",
        sector: "Electronics",
      }),
    });
    const cookie = extractCookie(reg);
    await app.request("/api/v1/workspace/seed-demo", {
      method: "POST",
      headers: { Cookie: cookie },
    });

    const runRate = (await (
      await app.request("/api/v1/analytics/summary?viewMode=RUN_RATE", {
        headers: { Cookie: cookie },
      })
    ).json()) as {
      financialRisk: { lowEur: number; baseEur: number; highEur: number };
      esg: { upstreamScope3Tco2e: number; totalTco2e: number };
    };

    const next90d = (await (
      await app.request(
        "/api/v1/analytics/summary?viewMode=PERIOD_WINDOW&windowStart=2026-12-03&windowEndExclusive=2027-03-03",
        { headers: { Cookie: cookie } },
      )
    ).json()) as {
      financialRisk: { lowEur: number; baseEur: number; highEur: number };
      esg: { upstreamScope3Tco2e: number; totalTco2e: number };
    };

    expect(next90d.financialRisk.baseEur).toBeLessThan(runRate.financialRisk.baseEur);
    expect(next90d.financialRisk.lowEur).toBeLessThan(runRate.financialRisk.lowEur);
    expect(next90d.financialRisk.highEur).toBeLessThan(runRate.financialRisk.highEur);
    expect(next90d.esg.upstreamScope3Tco2e).toBeLessThan(runRate.esg.upstreamScope3Tco2e);
    expect(next90d.esg.totalTco2e).toBeLessThan(runRate.esg.totalTco2e);
  });
});
