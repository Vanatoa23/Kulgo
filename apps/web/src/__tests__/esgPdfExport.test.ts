import type { AnalyticsSummary, Organization } from "@kulgo/shared";
import { describe, expect, it } from "vitest";
import {
  buildEsgExecutiveSummaryPdfBytes,
  extractPdfText,
  getEsgPdfFilename,
} from "../lib/esgPdfExport.js";

function createMixedFixture(): {
  org: Organization;
  analytics: AnalyticsSummary;
} {
  const org: Organization = {
    orgId: "11111111-1111-4111-8111-111111111111",
    name: "Tallinn Precision Systems OU",
    slug: "tallinn-precision-systems",
    countryCode: "EE",
    sector: "Industrial Electronics",
    esgBadges: ["ISO 14001"],
    // Genuine measured 0 for Scope 1; missing (null) for Scope 2 Location & Market
    scope1Tco2e: 0,
    scope2Tco2e: null,
    scope2MarketTco2e: null,
    annualRevenueEur: 8_000_000,
    targetMarkets: ["EU", "UK"],
    enabledCompliancePacks: [],
    openToNewBuyers: false,
    capabilities: [],
    createdAt: "2026-11-22T00:00:00.000Z",
  };

  const analytics: AnalyticsSummary = {
    resilienceScore: 76,
    overallStatus: "YELLOW",
    verifiedCoveragePct: 0,
    confidence: "ESTIMATED",
    hhiMetrics: [],
    alerts: [],
    riskSignals: [],
    computedAt: "2026-11-22T00:00:00.000Z",
    esg: {
      scope1Tco2e: 0,
      scope2Tco2e: 0,
      scope2LocationTco2e: 0,
      scope2MarketTco2e: null,
      scope1Reported: true,
      scope1Methodology: "MEASURED_REPORTED",
      scope2LocationReported: false,
      scope2LocationMethodology: "NOT_REPORTED",
      scope2MarketReported: false,
      upstreamScope3Tco2e: 1594,
      transportScope3Tco2e: 118.08,
      totalTco2e: 1712.08,
      confidence: "ESTIMATED",
      verifiedCoveragePct: 0,
      factorMatrixVersion: "2026.1",
      weightedPcafScore: 3.5,
      primaryDataSharePct: 0,
      carbonIntensityPerEurMillion: 214.01,
      hotspots: [
        {
          entityId: "55555555-5555-4555-8555-555555555501",
          entityType: "TIER1_SUPPLIER_LANE",
          entityName: "Baoshan Metals Co.",
          materialCategory: "Electrical Steel",
          countryCode: "CN",
          tco2e: 546,
          shareOfScope3Pct: 31.9,
          pcafScore: 3,
          attributionMethod: "PHYSICAL_FACTOR",
          cbamCategory: "IRON_STEEL",
        },
        {
          entityId: "55555555-5555-4555-8555-555555555502",
          entityType: "TIER1_SUPPLIER_LANE",
          entityName: "Shenzhen Pacific Magnetics",
          materialCategory: "Rare-Earth Magnet Subassemblies",
          countryCode: "CN",
          tco2e: 412,
          shareOfScope3Pct: 24.1,
          pcafScore: 4,
          attributionMethod: "SPEND_EEIO",
          cbamCategory: null,
        },
      ],
      activeCompliancePacks: ["GLOBAL_GHG_ISSB", "EU", "UK"],
      complianceChecklist: [
        {
          ruleId: "ISSB_S2_SCOPE12_REPORTED",
          packId: "GLOBAL_GHG_ISSB",
          framework: "GHG Protocol / ISSB IFRS S2",
          legalStatus: "IN_FORCE",
          title: "Scope 1 & Scope 2 Inventory Reported",
          status: "ACTION_NEEDED",
          summary:
            "Scope 2 (Location) is missing. Top hotspot supplier Baoshan Metals Co. uses estimated factors.",
          remediationPrompt: "Enter Scope 2 in Organization Settings.",
          affectedEntityIds: [],
        },
      ],
    },
  };

  return { org, analytics };
}

describe("buildEsgExecutiveSummaryPdfBytes (#107)", () => {
  it("generates an Internal (Named) PDF with accurate audience labeling, named Tier-1 suppliers, measured 0 vs Not reported, and methodology coverage", () => {
    const { org, analytics } = createMixedFixture();
    const bytes = buildEsgExecutiveSummaryPdfBytes(org, analytics, {
      audience: "INTERNAL_NAMED",
      generatedAtIso: "2026-11-22T00:00:00.000Z",
    });

    const rawPdf = new TextDecoder("latin1").decode(bytes);
    expect(rawPdf.startsWith("%PDF-1.4\n")).toBe(true);
    expect(rawPdf).toContain("%%EOF");

    const extracted = extractPdfText(bytes);
    // Audience & section labeling: NEVER claim Tier-1 Anonymized when printing names
    expect(extracted).toContain("INTERNAL / NAMED");
    expect(extracted).toContain("Audience: INTERNAL (NAMED)");
    expect(extracted).toContain("Tier-1 Named Suppliers");
    expect(extracted).not.toContain("Tier-1 Anonymized");

    // Reporting org and named Tier-1 suppliers appear in extracted text
    expect(extracted).toContain("Tallinn Precision Systems OU");
    expect(extracted).toContain("Baoshan Metals Co.");
    expect(extracted).toContain("Shenzhen Pacific Magnetics");

    // Genuine measured 0 stays distinct from missing (null) values
    expect(extracted).toContain("Scope 1 (Direct): 0 tCO2e (Measured / Reported)");
    expect(extracted).toContain("Scope 2 (Location): Not reported");
    expect(extracted).toContain("Scope 2 (Market): Not reported");
    expect(extracted).not.toContain("Scope 2 (Location): 0 tCO2e");

    const normalized = extracted.replace(/\s+/g, " ");
    // Estimated vs measured methodology & primary-data coverage
    expect(normalized).toContain("Estimated Only (0% Primary Supplier Data)");
    expect(normalized).toContain("Primary Supplier Data: 0% (Measured)");
    expect(normalized).toContain("Secondary / Estimated: 100% (Estimated)");
    expect(normalized).toContain("Basis: Estimated (PHYSICAL_FACTOR)");
    expect(normalized).toContain("Basis: Estimated (SPEND_EEIO)");
  });

  it("generates an External (Redacted) PDF that omits all Tier-1 supplier names from both raw PDF bytes and extracted text", () => {
    const { org, analytics } = createMixedFixture();
    const bytes = buildEsgExecutiveSummaryPdfBytes(org, analytics, {
      audience: "EXTERNAL_REDACTED",
      generatedAtIso: "2026-11-22T00:00:00.000Z",
    });

    const rawPdf = new TextDecoder("latin1").decode(bytes);
    const extracted = extractPdfText(bytes);

    // Explicit External Redacted audience labeling
    expect(extracted).toContain("EXTERNAL / REDACTED");
    expect(extracted).toContain("Audience: EXTERNAL (REDACTED / ANONYMIZED)");
    expect(extracted).toContain("Tier-1 Redacted / Anonymized");
    expect(extracted).toContain("Redacted Tier-1 Supplier #1");
    expect(extracted).toContain("Redacted Tier-1 Supplier #2");

    // Zero Tier-1 supplier display names anywhere in extracted text OR raw PDF bytes
    // (including defensive redaction of checklist summaries)
    expect(extracted).not.toContain("Baoshan Metals Co.");
    expect(extracted).not.toContain("Shenzhen Pacific Magnetics");
    expect(rawPdf).not.toContain("Baoshan Metals Co.");
    expect(rawPdf).not.toContain("Shenzhen Pacific Magnetics");

    // Reporting organization itself remains present
    expect(extracted).toContain("Tallinn Precision Systems OU");

    // Measured 0 vs missing (Not reported) & methodology coverage still intact
    expect(extracted).toContain("Scope 1 (Direct): 0 tCO2e (Measured / Reported)");
    expect(extracted).toContain("Scope 2 (Location): Not reported");
    expect(extracted).toContain("Scope 2 (Market): Not reported");
    expect(extracted).toContain("Primary Supplier Data: 0% (Measured)");
  });

  it("handles missing Scope 1/2 even when optional scope1Reported flags are omitted on legacy summary payloads", () => {
    const { org, analytics } = createMixedFixture();
    const legacyOrg: Organization = {
      ...org,
      scope1Tco2e: null,
      scope2Tco2e: null,
      scope2MarketTco2e: 0, // genuine measured zero for Market-Based Scope 2
    };
    const legacyAnalytics: AnalyticsSummary = {
      ...analytics,
      esg: {
        ...analytics.esg,
        scope1Tco2e: 0,
        scope2Tco2e: 0,
        scope2LocationTco2e: 0,
        scope2MarketTco2e: 0,
        scope1Reported: undefined,
        scope1Methodology: undefined,
        scope2LocationReported: undefined,
        scope2LocationMethodology: undefined,
        scope2MarketReported: undefined,
        primaryDataSharePct: 65.7,
        hotspots: [
          {
            ...analytics.esg.hotspots![0]!,
            attributionMethod: "PCF_VOLUME",
            pcafScore: 1,
          },
        ],
      },
    };

    const bytes = buildEsgExecutiveSummaryPdfBytes(legacyOrg, legacyAnalytics, {
      audience: "EXTERNAL_REDACTED",
      generatedAtIso: "2026-11-22T00:00:00.000Z",
    });
    const extracted = extractPdfText(bytes);

    expect(extracted).toContain("Scope 1 (Direct): Not reported");
    expect(extracted).toContain("Scope 2 (Location): Not reported");
    expect(extracted).toContain("Scope 2 (Market): 0 tCO2e (Measured / Reported)");
    expect(extracted).toContain(
      "Hybrid (Measured Primary + Estimated Secondary)",
    );
    expect(extracted).toContain("Primary Supplier Data: 65.7% (Measured)");
    expect(extracted).toContain("Basis: Measured (Primary) (PCF_VOLUME)");
  });

  it("produces distinct audience-qualified PDF filenames", () => {
    expect(
      getEsgPdfFilename("tallinn-precision-systems", "INTERNAL_NAMED"),
    ).toBe("kulgo-esg-executive-summary-tallinn-precision-systems-internal-named.pdf");
    expect(
      getEsgPdfFilename("tallinn-precision-systems", "EXTERNAL_REDACTED"),
    ).toBe(
      "kulgo-esg-executive-summary-tallinn-precision-systems-external-redacted.pdf",
    );
  });
});
