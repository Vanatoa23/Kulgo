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
