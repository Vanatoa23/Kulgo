import {
  ISO_COUNTRIES,
  KULGO_SECTOR_TAXONOMY,
  RegisterInputSchema,
  isValidIsoCountryCode,
  type Facility,
  type RelationshipDeclaration,
  type SupplyInput,
  type SupplyLane,
} from "@kulgo/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AuthView } from "../components/AuthView.js";
import { CompanyDeclarationsSection } from "../components/CompanyDeclarationsSection.js";
import { CountrySelect } from "../components/CountrySelect.js";
import { NodeInspectorDrawer } from "../components/NodeInspectorDrawer.js";
import { PendingContractSavesProvider } from "../lib/pending-contract-saves.js";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const SUPPLIER_FAC: Facility = {
  facilityId: "22222222-2222-4222-8222-222222222222",
  ownerOrgId: ORG_ID,
  name: "Tere Piim AS",
  kind: "FACTORY",
  locationPrecision: "HQ_ESTIMATED",
  countryCode: "EE",
  regionCode: null,
  lat: 59.437,
  lng: 24.7536,
  isOwnFacility: false,
  relationshipRole: "SUPPLIER",
  isPartnerVerified: false,
  sector: "Agriculture, Food & Beverages",
  esgBadges: [],
  estimatedScope12Tco2e: null,
};

const OWN_FAC: Facility = {
  facilityId: "33333333-3333-4333-8333-333333333333",
  ownerOrgId: ORG_ID,
  name: "Tallinn Dairy Plant",
  kind: "FACTORY",
  locationPrecision: "HQ_ESTIMATED",
  countryCode: "EE",
  regionCode: null,
  lat: 59.437,
  lng: 24.7536,
  isOwnFacility: true,
  relationshipRole: "OWN",
  isPartnerVerified: false,
  sector: null,
  esgBadges: [],
  estimatedScope12Tco2e: null,
};

const SAMPLE_INPUT: SupplyInput = {
  inputId: "44444444-4444-4444-8444-444444444444",
  ownerOrgId: ORG_ID,
  productId: null,
  name: "Raw Milk",
  category: "Food & Agriculture",
  unit: "TONNES",
};

const SAMPLE_LANE: SupplyLane = {
  laneId: "55555555-5555-4555-8555-555555555555",
  ownerOrgId: ORG_ID,
  fromFacilityId: SUPPLIER_FAC.facilityId,
  toFacilityId: OWN_FAC.facilityId,
  direction: "UPSTREAM",
  inputId: SAMPLE_INPUT.inputId,
  materialCategory: "Food & Agriculture",
  transportMode: "ROAD",
  volumeSharePct: 100,
  annualVolume: 500,
  volumeUnit: "TONNES",
  annualSpendEur: 200000,
  contractEndDate: null,
  contractTerms: null,
  leadTimeDays: 2,
  distanceKm: 120,
  estimatedLaneCo2e: 5,
  riskStatus: "GREEN",
  riskReason: null,
};

const SAMPLE_DECL: RelationshipDeclaration = {
  declarationId: "66666666-6666-4666-8666-666666666666",
  ownerOrgId: ORG_ID,
  name: "Nordic Dairy Co",
  role: "SUPPLIER",
  countryCode: "EE",
  registryId: "10000001",
  contactEmail: null,
  status: "DECLARED",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Issues #86, #87, #93 — Onboarding Forms & Network Hub UX", () => {
  it("#86: RegisterInputSchema produces field-specific validation error messages", () => {
    const shortPassword = RegisterInputSchema.safeParse({
      email: "ops@estonia.ee",
      password: "short",
      organizationName: "Estonia Dairy OÜ",
      countryCode: "EE",
      sector: "Agriculture, Food & Beverages",
    });
    expect(shortPassword.success).toBe(false);
    if (!shortPassword.success) {
      expect(shortPassword.error.issues[0]?.message).toBe(
        "Password must contain at least 10 characters.",
      );
    }

    const badEmail = RegisterInputSchema.safeParse({
      email: "not-an-email",
      password: "ValidPassword123!",
      organizationName: "Estonia Dairy OÜ",
      countryCode: "EE",
      sector: "Agriculture, Food & Beverages",
    });
    expect(badEmail.success).toBe(false);
    if (!badEmail.success) {
      expect(badEmail.error.issues[0]?.message).toBe(
        "Please enter a valid work email address.",
      );
    }
  });

  it("#86: ISO_COUNTRIES and CountrySelect render standard ISO-2 dropdown options", () => {
    expect(ISO_COUNTRIES.length).toBeGreaterThan(190);
    expect(isValidIsoCountryCode("EE")).toBe(true);
    expect(isValidIsoCountryCode("FI")).toBe(true);
    expect(isValidIsoCountryCode("XX")).toBe(false);

    const html = renderToStaticMarkup(
      createElement(CountrySelect, {
        id: "test-country",
        value: "EE",
        onChange: vi.fn(),
        required: true,
      }),
    );
    expect(html).toContain("<select");
    expect(html).toContain("Estonia (EE)");
    expect(html).toContain("Finland (FI)");
    expect(html).toContain("Morocco (MA)");
  });

  it("#86: AuthView renders Show/Hide password toggle and customer-facing footer copy", () => {
    const html = renderToStaticMarkup(
      createElement(AuthView, { onAuthenticated: vi.fn() }),
    );
    expect(html).toContain('data-testid="toggle-password-visibility"');
    expect(html).toContain('aria-label="Show password"');
    expect(html).toContain("Encrypted sessions");
    expect(html).not.toContain("Argon2id + HttpOnly");
    expect(KULGO_SECTOR_TAXONOMY.length).toBeGreaterThan(20);
  });

  it("#87: CompanyDeclarationsSection aligns Client wording and renders Map-to-Network / Inspect actions", () => {
    const unmappedHtml = renderToStaticMarkup(
      createElement(CompanyDeclarationsSection, {
        declarations: [SAMPLE_DECL],
        facilities: [],
        loadStatus: "ready",
        saveError: null,
        busy: false,
        onRetryLoad: vi.fn(),
        onCreateDeclaration: vi.fn(async () => true),
        onPromoteDeclaration: vi.fn(async () => true),
        onInspectFacility: vi.fn(),
      }),
    );
    expect(unmappedHtml).toContain("supplier and client declarations");
    expect(unmappedHtml).not.toContain("Buyer");
    expect(unmappedHtml).toContain("Map as Supplier");
    expect(unmappedHtml).toContain(
      `data-testid="promote-declaration-${SAMPLE_DECL.declarationId}"`,
    );

    const mappedHtml = renderToStaticMarkup(
      createElement(CompanyDeclarationsSection, {
        declarations: [{ ...SAMPLE_DECL, name: SUPPLIER_FAC.name }],
        facilities: [SUPPLIER_FAC],
        loadStatus: "ready",
        saveError: null,
        busy: false,
        onRetryLoad: vi.fn(),
        onCreateDeclaration: vi.fn(async () => true),
        onPromoteDeclaration: vi.fn(async () => true),
        onInspectFacility: vi.fn(),
      }),
    );
    expect(mappedHtml).toContain("In network");
    expect(mappedHtml).toContain("Link material &amp; routes");
  });

  it("#87 & #93: NodeInspectorDrawer renders route material editor and overlayBelowWide classes", () => {
    const html = renderToStaticMarkup(
      createElement(
        PendingContractSavesProvider,
        null,
        createElement(NodeInspectorDrawer, {
          facility: SUPPLIER_FAC,
          allFacilities: [SUPPLIER_FAC, OWN_FAC],
          lanes: [SAMPLE_LANE],
          inputs: [SAMPLE_INPUT],
          contracts: [],
          contractLines: [],
          invitations: [],
          analytics: null,
          userRole: "OWNER",
          busy: false,
          initialLaneId: SAMPLE_LANE.laneId,
          overlayBelowWide: true,
          onClose: vi.fn(),
          onViewOnMap: vi.fn(),
          onOpenDirectory: vi.fn(),
          onUpdateFacility: vi.fn(async () => true),
          onDeleteFacility: vi.fn(async () => true),
          onCreateLane: vi.fn(async () => true),
          onUpdateLane: vi.fn(async () => true),
          onCreateSupplyInput: vi.fn(async () => SAMPLE_INPUT),
          onApplyAllocationSplits: vi.fn(async () => true),
          onDeleteLane: vi.fn(async () => true),
          onCreateInvite: vi.fn(async () => null),
          onContractsChanged: vi.fn(async () => true),
        }),
      ),
    );
    expect(html).toContain('data-testid="edit-route-material-select"');
    expect(html).toContain('data-testid="edit-route-category-input"');
    expect(html).toContain('data-testid="edit-route-new-material-btn"');
    expect(html).toContain("Raw Milk");
    expect(html).toContain("max-xl:absolute");
    expect(html).toContain("dark:bg-slate-950");
  });

  it("collapses empty CompanyDeclarationsSection into a compact bar when network is already populated (#104)", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(CompanyDeclarationsSection, {
        declarations: [],
        facilities: [OWN_FAC],
        hasPopulatedNetwork: true,
        loadStatus: "ready",
        saveError: null,
        busy: false,
        onRetryLoad: vi.fn(),
        onCreateDeclaration: vi.fn(async () => true),
        onPromoteDeclaration: vi.fn(async () => true),
        onInspectFacility: vi.fn(),
      }),
    );
    expect(collapsedHtml).toContain('data-testid="declarations-collapsed-bar"');
    expect(collapsedHtml).toContain('data-testid="add-company-btn"');

    const emptyNetworkHtml = renderToStaticMarkup(
      createElement(CompanyDeclarationsSection, {
        declarations: [],
        facilities: [],
        hasPopulatedNetwork: false,
        loadStatus: "ready",
        saveError: null,
        busy: false,
        onRetryLoad: vi.fn(),
        onCreateDeclaration: vi.fn(async () => true),
        onPromoteDeclaration: vi.fn(async () => true),
        onInspectFacility: vi.fn(),
      }),
    );
    expect(emptyNetworkHtml).not.toContain('data-testid="declarations-collapsed-bar"');
    expect(emptyNetworkHtml).toContain("name-only supplier and client declarations");
  });
});
