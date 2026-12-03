import type { Organization, User } from "@kulgo/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InfoTooltip } from "../components/InfoTooltip.js";
import { LiveAlertsPanel } from "../components/LiveAlertsPanel.js";
import { TopContextBar } from "../components/TopContextBar.js";
import type { LiveAlertFeedResponse } from "../lib/api.js";
import {
  countUnreadMatchedAlerts,
  formatAttributionMethod,
  formatConfidenceBadge,
  formatGraphNodeBadge,
  formatLocationPrecision,
  resolvePeriodWindowBounds,
} from "../lib/labels.js";

const DEMO_ORG: Organization = {
  orgId: "org-1",
  name: "Test Org",
  slug: "test-org",
  countryCode: "EE",
  sector: "Electronics",
  esgBadges: [],
  scope1Tco2e: null,
  scope2Tco2e: null,
  openToNewBuyers: false,
  capabilities: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const DEMO_USER: User = {
  userId: "user-1",
  orgId: "org-1",
  email: "owner@example.com",
  role: "OWNER",
  createdAt: "2026-01-01T00:00:00Z",
};

const UNMATCHED_FEED: LiveAlertFeedResponse = {
  signals: [
    {
      signalId: "sig-latvia-sanctions-01",
      kind: "SANCTIONS",
      severity: "RED",
      title: "Baltic / Latvia Secondary Sanctions Corridor",
      description: "Sanctions risk in Latvia.",
      regionCode: "LV-BALTIC",
      affectedCountryCodes: ["LV"],
      affectedChokepoints: ["BALTIC_SEA"],
      affectedSectors: [],
      polygonWkt: "POLYGON ((20.9 55.6, 28.3 55.6, 28.3 58.1, 20.9 58.1, 20.9 55.6))",
      sourceType: "EXTERNAL",
      sourceUrls: ["https://gdacs.org/alerts/1"],
      publishedAt: "2026-12-03T10:00:00Z",
      lastSeenAt: "2026-12-03T12:00:00Z",
      expiresAt: null,
      resolvedAt: null,
      dedupeKey: null,
      confidence: 1,
      verificationStatus: "CONFIRMED",
      lifecycle: "ACTIVE",
      active: true,
    },
    {
      signalId: "sig-china-corridor-01",
      kind: "GEOPOLITICAL",
      severity: "YELLOW",
      title: "South China Maritime & Geopolitical Risk Zone",
      description: "Maritime congestion.",
      regionCode: "CN-SOUTH",
      affectedCountryCodes: ["CN"],
      affectedChokepoints: ["MALACCA_STRAIT"],
      affectedSectors: [],
      polygonWkt: "POLYGON ((110.0 19.5, 122.5 19.5, 122.5 26.5, 110.0 26.5, 110.0 19.5))",
      sourceType: "EXTERNAL",
      sourceUrls: [],
      publishedAt: null,
      lastSeenAt: null,
      expiresAt: null,
      resolvedAt: null,
      dedupeKey: null,
      confidence: 1,
      verificationStatus: "CONFIRMED",
      lifecycle: "ACTIVE",
      active: true,
    },
  ],
  facilityMatches: [],
  laneMatches: [],
  partnerRegionAlerts: [],
  acknowledgements: [],
};

describe("Issue #92: Empty workspace alert scoping", () => {
  it("counts 0 unread alerts when global signals do not match the org network", () => {
    expect(countUnreadMatchedAlerts(UNMATCHED_FEED)).toEqual({
      unreadRedCount: 0,
      unreadAmberCount: 0,
    });
  });

  it("counts matching RED/YELLOW alerts and excludes acknowledged alerts", () => {
    const matchedFeed: LiveAlertFeedResponse = {
      ...UNMATCHED_FEED,
      facilityMatches: [
        {
          facilityId: "fac-1",
          signalId: "sig-latvia-sanctions-01",
          matchType: "COUNTRY",
          severity: "RED",
        },
      ],
      laneMatches: [
        {
          laneId: "lane-1",
          signalId: "sig-china-corridor-01",
          matchedChokepoints: ["MALACCA_STRAIT"],
          severity: "YELLOW",
        },
      ],
    };

    expect(countUnreadMatchedAlerts(matchedFeed)).toEqual({
      unreadRedCount: 1,
      unreadAmberCount: 1,
    });

    const ackedFeed: LiveAlertFeedResponse = {
      ...matchedFeed,
      acknowledgements: [
        {
          orgId: "org-1",
          signalId: "sig-latvia-sanctions-01",
          status: "ACKNOWLEDGED",
          acknowledgedByUserId: "user-1",
          reason: null,
          note: null,
          acknowledgedAt: "2026-01-01T00:00:00Z",
        },
      ],
    };

    expect(countUnreadMatchedAlerts(ackedFeed)).toEqual({
      unreadRedCount: 0,
      unreadAmberCount: 1,
    });
  });

  it("renders unmatched signals under Global Watchlist (unmatched) and removes Pull Once, Match Many", () => {
    const html = renderToStaticMarkup(
      createElement(LiveAlertsPanel, {
        feed: UNMATCHED_FEED,
        loading: false,
        sweeping: false,
        userRole: "OWNER",
        facilities: [],
        lanes: [],
        onAcknowledge: vi.fn(),
        onTriggerSweep: vi.fn(),
        onOpenSettings: vi.fn(),
        onSelectFacility: vi.fn(),
        onSelectLane: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="alerts-empty-matched"');
    expect(html).toContain('data-testid="global-watchlist-section"');
    expect(html).toContain("Global Watchlist (unmatched)");
    expect(html).not.toContain("Pull Once, Match Many");
  });
});

describe("Issue #89: Time view toggle & period window selector", () => {
  it("renders Period Window label, period selector when active, and accessible explanation tooltip", () => {
    const html = renderToStaticMarkup(
      createElement(TopContextBar, {
        organization: DEMO_ORG,
        user: DEMO_USER,
        products: [],
        inputs: [],
        activeProductId: null,
        activeInputId: null,
        onSelectProduct: vi.fn(),
        onSelectInput: vi.fn(),
        financialViewMode: "PERIOD_WINDOW",
        periodWindowPreset: "90D",
        onChangeFinancialViewMode: vi.fn(),
        onChangePeriodWindowPreset: vi.fn(),
        unreadRedCount: 0,
        unreadAmberCount: 0,
        alertsOpen: false,
        onToggleAlerts: vi.fn(),
        onOpenAcceptInvite: vi.fn(),
        onLogout: vi.fn(),
        loggingOut: false,
      }),
    );

    expect(html).toContain("Current Run-Rate");
    expect(html).toContain("Period Window");
    expect(html).not.toContain("Period Window T");
    expect(html).toContain('data-testid="period-window-preset"');
    expect(html).toContain('aria-label="About Time View: Run-Rate vs. Period Window"');
  });

  it("resolves deterministic UTC bounds for 90D, QTD, YTD, and 12M presets", () => {
    const ref = new Date("2026-05-15T12:00:00Z");
    expect(resolvePeriodWindowBounds("90D", ref)).toMatchObject({
      windowStart: "2026-05-15",
      windowEndExclusive: "2026-08-13",
    });
    expect(resolvePeriodWindowBounds("QTD", ref)).toMatchObject({
      windowStart: "2026-04-01",
      windowEndExclusive: "2026-05-16",
    });
    expect(resolvePeriodWindowBounds("YTD", ref)).toMatchObject({
      windowStart: "2026-01-01",
      windowEndExclusive: "2026-05-16",
    });
    expect(resolvePeriodWindowBounds("12M", ref)).toMatchObject({
      windowStart: "2026-05-15",
      windowEndExclusive: "2027-05-15",
    });
  });
});

describe("Issue #95: Plain-English labels & accessible InfoTooltip", () => {
  it("maps raw backend enums to plain-English labels", () => {
    expect(formatLocationPrecision("HQ_ESTIMATED")).toBe("Estimated city center");
    expect(formatLocationPrecision("SITE_VERIFIED")).toBe("Verified Site");
    expect(formatGraphNodeBadge("HQ_ESTIMATED")).toBe("Estimated HQ");
    expect(formatGraphNodeBadge("SITE_VERIFIED")).toBe("Verified Site");
    expect(formatAttributionMethod("PHYSICAL_FACTOR")).toBe("Physical emission factor");
    expect(formatConfidenceBadge("HYBRID")).toBe("Hybrid");
  });

  it("renders accessible InfoTooltip trigger button with aria-label", () => {
    const html = renderToStaticMarkup(
      createElement(InfoTooltip, {
        label: "Herfindahl-Hirschman Index (HHI)",
        description: "Measures supplier concentration.",
        healthyRange: "Healthy: < 1,500",
      }),
    );

    expect(html).toContain('aria-label="About Herfindahl-Hirschman Index (HHI)"');
    expect(html).toContain('aria-expanded="false"');
  });
});

describe("Issues #106, #111, #112: Signal provenance, demo exclusion, Period Window labels & Dashboard polish", () => {
  it("excludes DEMO signals from operational unread totals by default and labels Demo/Manual/External sources", async () => {
    const {
      countDemoMatchedAlerts,
      formatCompliancePackLabel,
      formatRiskSignalSource,
    } = await import("../lib/labels.js");

    expect(formatCompliancePackLabel("GLOBAL_GHG_ISSB")).toBe("Global GHG + ISSB");
    expect(formatCompliancePackLabel("EU")).toBe("EU Pack");
    expect(formatRiskSignalSource("DEMO")).toBe("Demo");
    expect(formatRiskSignalSource("MANUAL")).toBe("Manual");
    expect(formatRiskSignalSource("EXTERNAL")).toBe("Live / External");

    const demoAndExternalFeed: LiveAlertFeedResponse = {
      signals: [
        { ...UNMATCHED_FEED.signals[0]!, signalId: "demo-1", sourceType: "DEMO" },
        { ...UNMATCHED_FEED.signals[1]!, signalId: "ext-1", sourceType: "EXTERNAL" },
        { ...UNMATCHED_FEED.signals[1]!, signalId: "man-1", sourceType: "MANUAL" },
      ],
      facilityMatches: [
        { facilityId: "f1", signalId: "demo-1", matchType: "COUNTRY", severity: "RED" },
        { facilityId: "f2", signalId: "ext-1", matchType: "COUNTRY", severity: "YELLOW" },
      ],
      laneMatches: [],
      partnerRegionAlerts: [],
      acknowledgements: [],
    };

    // Operational unread count excludes DEMO by default
    expect(countUnreadMatchedAlerts(demoAndExternalFeed)).toEqual({
      unreadRedCount: 0,
      unreadAmberCount: 1,
    });
    expect(countUnreadMatchedAlerts(demoAndExternalFeed, { includeDemo: true })).toEqual({
      unreadRedCount: 1,
      unreadAmberCount: 1,
    });
    expect(countDemoMatchedAlerts(demoAndExternalFeed)).toBe(1);

    const html = renderToStaticMarkup(
      createElement(LiveAlertsPanel, {
        feed: demoAndExternalFeed,
        loading: false,
        sweeping: false,
        userRole: "OWNER",
        facilities: [],
        lanes: [],
        includeDemoSignals: true,
        onToggleDemoSignals: vi.fn(),
        onAcknowledge: vi.fn(),
        onTriggerSweep: vi.fn(),
        onOpenSettings: vi.fn(),
        onSelectFacility: vi.fn(),
        onSelectLane: vi.fn(),
      }),
    );

    expect(html).toContain("Demo");
    expect(html).toContain("Live / External");
    expect(html).toContain("Manual");
    expect(html).toContain("gdacs.org");
    expect(html).toContain("Last checked: 2026-12-03 12:00 UTC");
    expect(html).toContain('data-testid="toggle-demo-signals"');
  });

  it("renders honest 0-route empty state, Period Window titles, single EAL tooltip, and non-wrapping PCAF badge on ExecutiveDashboardPage", async () => {
    const { ExecutiveDashboardPage } = await import("../components/ExecutiveDashboardPage.js");

    const emptyAnalytics = {
      resilienceScore: 100,
      overallStatus: "GREEN" as const,
      verifiedCoveragePct: 0,
      confidence: "UNKNOWN" as const,
      hhiMetrics: [],
      alerts: [],
      esg: {
        scope1Tco2e: 0,
        scope2Tco2e: 0,
        upstreamScope3Tco2e: 0,
        transportScope3Tco2e: 0,
        totalTco2e: 0,
        confidence: "UNKNOWN" as const,
        verifiedCoveragePct: 0,
        weightedPcafScore: 3.0,
        complianceChecklist: [
          {
            ruleId: "rule-1",
            packId: "GLOBAL_GHG_ISSB" as const,
            framework: "GHG Protocol",
            legalStatus: "IN_FORCE" as const,
            title: "Scope 1/2/3 Inventory",
            status: "ACTION_NEEDED" as const,
            summary: "Add routes",
            remediationPrompt: null,
            affectedEntityIds: [],
          },
        ],
      },
      riskSignals: [],
      financialRisk: {
        benchmarkVersion: "2026.1",
        viewMode: "RUN_RATE" as const,
        asOfDate: "2026-12-03",
        windowStart: "2026-12-03",
        windowEndExclusive: "2027-12-03",
        lowEur: null,
        baseEur: null,
        highEur: null,
        annualizedBaseEalEur: null,
        varP90Eur: null,
        varP95Eur: null,
        conditionalTailLossP90Eur: null,
        totalActiveSpendEur: 0,
        uncontractedMaterialCount: 0,
        renewalCliffCount: 0,
        lapsedLaneCount: 0,
        holdoverLaneCount: 0,
        confidenceBadge: "ESTIMATED" as const,
        networkVerified: false,
        isEstimatedProxy: true,
        missingInputsPrompt: "Add routes",
        missingReasons: [],
        laneCommercials: [],
        materials: [],
        products: [],
      },
      computedAt: "2026-12-03T12:00:00Z",
    };

    const emptyHtml = renderToStaticMarkup(
      createElement(ExecutiveDashboardPage, {
        analytics: emptyAnalytics,
        loading: false,
        organization: DEMO_ORG,
        facilities: [],
        mappedRoutesCount: 0,
        activeProductId: null,
        activeInputId: null,
        financialViewMode: "RUN_RATE",
        activeRedDisruptions: 0,
        activeAmberDisruptions: 0,
        onSelectFacility: vi.fn(),
        onOpenSimulator: vi.fn(),
        onOpenDirectory: vi.fn(),
        onOpenImportExport: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(emptyHtml).toContain("Not scored");
    expect(emptyHtml).toContain("UNMAPPED");
    expect(emptyHtml).toContain("Not modeled");
    expect(emptyHtml).not.toContain("— – —");
    expect(emptyHtml).toContain('data-testid="dashboard-empty-routes-notice"');

    // Period Window mode updates titles, keeps PCAF badge whitespace-nowrap, and has only 1 tooltip button in EAL card
    const periodAnalytics = {
      ...emptyAnalytics,
      financialRisk: {
        ...emptyAnalytics.financialRisk,
        viewMode: "PERIOD_WINDOW" as const,
        lowEur: 25_000,
        baseEur: 48_000,
        highEur: 130_000,
        annualizedBaseEalEur: 194_000,
        confidenceBadge: "HYBRID" as const,
      },
    };

    const periodHtml = renderToStaticMarkup(
      createElement(ExecutiveDashboardPage, {
        analytics: periodAnalytics,
        loading: false,
        organization: DEMO_ORG,
        facilities: [],
        mappedRoutesCount: 3,
        activeProductId: null,
        activeInputId: null,
        financialViewMode: "PERIOD_WINDOW",
        periodWindowLabel: "Next 90d (2026-12-03 – 2027-03-03)",
        periodWindowShortLabel: "Next 90d",
        activeRedDisruptions: 0,
        activeAmberDisruptions: 0,
        onSelectFacility: vi.fn(),
        onOpenSimulator: vi.fn(),
        onOpenDirectory: vi.fn(),
        onOpenImportExport: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(periodHtml).toContain("Expected Period Loss");
    expect(periodHtml).not.toContain("Expected Annual Loss");
    expect(periodHtml).toContain("Combined Carbon Footprint");
    expect(periodHtml).toContain("Scope 3 activity (Next 90d) · Scope 1+2 annual");
    expect(periodHtml).toContain("Base Loss:");
    expect(periodHtml).toContain("whitespace-nowrap");
    // Only 1 InfoTooltip button inside the Expected Period Loss card
    const ealCardMatch = /data-testid="kpi-expected-loss"[\s\S]*?data-testid="kpi-carbon"/.exec(
      periodHtml,
    );
    expect(ealCardMatch).toBeTruthy();
    const tooltipButtonsInEal = (ealCardMatch![0].match(/aria-label="About /g) ?? []).length;
    expect(tooltipButtonsInEal).toBe(1);
  });
});
