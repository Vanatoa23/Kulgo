import type { Organization, User } from "@kulgo/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductCatalogueSection } from "../components/ProductCatalogueSection.js";
import {
  buildOrgSettingsUpdatePayload,
  SettingsPage,
} from "../components/SettingsPage.js";

const DEMO_OWNER: User = {
  userId: "22222222-2222-4222-8222-222222222222",
  orgId: "11111111-1111-4111-8111-111111111111",
  email: "demo@kulgo.local",
  role: "OWNER",
  createdAt: "2026-11-22T00:00:00.000Z",
};

const POPULATED_ORG: Organization = {
  orgId: "11111111-1111-4111-8111-111111111111",
  name: "Tallinn Precision Systems OÜ",
  slug: "tallinn-precision-systems",
  countryCode: "EE",
  sector: "Industrial Electronics",
  esgBadges: ["ISO 14001"],
  scope1Tco2e: 158,
  scope2Tco2e: 237,
  scope2MarketTco2e: 0,
  annualRevenueEur: 8_000_000,
  targetMarkets: ["EU"],
  enabledCompliancePacks: ["EU"],
  openToNewBuyers: false,
  capabilities: ["PCB Assembly"],
  createdAt: "2026-11-22T00:00:00.000Z",
};

describe("SettingsPage ESG baseline hydration & partial-save preservation (#110)", () => {
  it("hydrates saved Scope 1, Scope 2, Scope 2 Market-Based (including 0), and Annual Revenue values on initial render", () => {
    const html = renderToStaticMarkup(
      createElement(SettingsPage, {
        currentUser: DEMO_OWNER,
        organization: POPULATED_ORG,
        onUpdated: () => {},
      }),
    );

    expect(html).toContain('value="158"');
    expect(html).toContain('value="237"');
    expect(html).toContain('value="0"');
    expect(html).toContain('value="8000000"');
  });

  it("omits untouched numeric baseline fields when saving unrelated settings so persisted values are preserved", () => {
    const payload = buildOrgSettingsUpdatePayload(POPULATED_ORG, {
      scope1Text: "158",
      scope2Text: "237",
      scope2MarketText: "0",
      annualRevenueText: "8000000",
      targetMarkets: ["EU", "UK"],
      enabledCompliancePacks: ["EU"],
      esgBadges: ["ISO 14001"],
      openToNewBuyers: true,
      capabilitiesText: "PCB Assembly, CNC Machining",
    });

    expect(payload.scope1Tco2e).toBeUndefined();
    expect(payload.scope2Tco2e).toBeUndefined();
    expect(payload.scope2MarketTco2e).toBeUndefined();
    expect(payload.annualRevenueEur).toBeUndefined();
    expect(payload.targetMarkets).toEqual(["EU", "UK"]);
    expect(payload.openToNewBuyers).toBe(true);
    expect(payload.capabilities).toEqual(["PCB Assembly", "CNC Machining"]);
  });

  it("sends only modified numeric fields (including setting 0 or intentionally clearing a hydrated field)", () => {
    const payload = buildOrgSettingsUpdatePayload(POPULATED_ORG, {
      scope1Text: "210.5",
      scope2Text: "237", // unchanged -> omitted
      scope2MarketText: "", // intentionally cleared from 0 -> null
      annualRevenueText: "8000000", // unchanged -> omitted
      targetMarkets: ["EU"],
      enabledCompliancePacks: ["EU"],
      esgBadges: ["ISO 14001"],
      openToNewBuyers: false,
      capabilitiesText: "PCB Assembly",
    });

    expect(payload.scope1Tco2e).toBe(210.5);
    expect(payload.scope2Tco2e).toBeUndefined();
    expect(payload.scope2MarketTco2e).toBeNull();
    expect(payload.annualRevenueEur).toBeUndefined();
  });

  it("aligns the directory opt-in checkbox label and the Product Catalogue discovery banner copy", () => {
    const settingsHtml = renderToStaticMarkup(
      createElement(SettingsPage, {
        currentUser: DEMO_OWNER,
        organization: POPULATED_ORG,
        onUpdated: () => {},
      }),
    );
    const catalogueHtml = renderToStaticMarkup(
      createElement(ProductCatalogueSection, {
        organization: POPULATED_ORG,
        isOwner: true,
      }),
    );

    expect(settingsHtml).toContain(
      "Opt in to Kulgo Alternative Supplier Directory",
    );
    expect(catalogueHtml).toContain(
      "Opt in to Kulgo Alternative Supplier Directory",
    );
    expect(settingsHtml).not.toContain("Open to New Buyers");
    expect(catalogueHtml).not.toContain("Open to New Buyers");
  });
});
