import type {
  Facility,
  Product,
  SupplyInput,
  SupplyLane,
} from "@kulgo/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WhatIfSimulatorDrawer } from "../components/WhatIfSimulatorDrawer.js";
import {
  buildFacilityMarkers,
  buildLogicalGraphModel,
  selectNonOverlappingLabels,
} from "../lib/workspace-utils.js";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const INPUT_A_ID = "33333333-3333-4333-8333-333333333331";
const INPUT_B_ID = "33333333-3333-4333-8333-333333333332";
const FAC_TALLINN_HQ = "44444444-4444-4444-8444-444444444441";
const FAC_TARTU_WH = "44444444-4444-4444-8444-444444444442";
const FAC_TARTU_SUP = "44444444-4444-4444-8444-444444444443";
const FAC_RIGA_SUP = "44444444-4444-4444-8444-444444444444";
const FAC_HELSINKI_CLI = "44444444-4444-4444-8444-444444444445";
const FAC_MUNICH_CLI = "44444444-4444-4444-8444-444444444446";

const PRODUCTS: Product[] = [
  {
    productId: PRODUCT_ID,
    ownerOrgId: ORG_ID,
    name: "Product X",
    sku: "KUL-PX-01",
    description: null,
  },
];

const INPUTS: SupplyInput[] = [
  {
    inputId: INPUT_A_ID,
    ownerOrgId: ORG_ID,
    productId: PRODUCT_ID,
    name: "Material A",
    category: "Precision Machined Enclosures",
    unit: "TONNES",
  },
  {
    inputId: INPUT_B_ID,
    ownerOrgId: ORG_ID,
    productId: PRODUCT_ID,
    name: "Material B",
    category: "Specialty Polymer Insulation",
    unit: "TONNES",
  },
];

const FACILITIES: Facility[] = [
  {
    facilityId: FAC_TALLINN_HQ,
    ownerOrgId: ORG_ID,
    name: "Tallinn HQ & Assembly Plant",
    kind: "HQ",
    locationPrecision: "SITE_VERIFIED",
    countryCode: "EE",
    regionCode: "EE-37",
    lat: 59.437,
    lng: 24.7536,
    isOwnFacility: true,
    relationshipRole: "OWN",
    isPartnerVerified: false,
    sector: "Electronics",
    esgBadges: [],
    estimatedScope12Tco2e: 310,
  },
  {
    facilityId: FAC_TARTU_WH,
    ownerOrgId: ORG_ID,
    name: "Tartu Distribution Warehouse",
    kind: "WAREHOUSE",
    locationPrecision: "SITE_VERIFIED",
    countryCode: "EE",
    regionCode: "EE-79",
    lat: 58.368,
    lng: 26.742,
    isOwnFacility: true,
    relationshipRole: "OWN",
    isPartnerVerified: false,
    sector: "Logistics",
    esgBadges: [],
    estimatedScope12Tco2e: 85,
  },
  {
    facilityId: FAC_TARTU_SUP,
    ownerOrgId: ORG_ID,
    name: "Tartu Precision Metalworks",
    kind: "FACTORY",
    locationPrecision: "SITE_VERIFIED",
    countryCode: "EE",
    regionCode: "EE-79",
    lat: 58.378,
    lng: 26.729,
    isOwnFacility: false,
    relationshipRole: "SUPPLIER",
    isPartnerVerified: false,
    sector: "Metals",
    esgBadges: [],
    estimatedScope12Tco2e: 420,
  },
  {
    facilityId: FAC_RIGA_SUP,
    ownerOrgId: ORG_ID,
    name: "Riga Baltic Polymers",
    kind: "HQ",
    locationPrecision: "HQ_ESTIMATED",
    countryCode: "LV",
    regionCode: "LV-RIX",
    lat: 56.9496,
    lng: 24.1052,
    isOwnFacility: false,
    relationshipRole: "SUPPLIER",
    isPartnerVerified: false,
    sector: "Chemicals",
    esgBadges: [],
    estimatedScope12Tco2e: 680,
  },
  {
    facilityId: FAC_HELSINKI_CLI,
    ownerOrgId: ORG_ID,
    name: "Helsinki Industrial Systems Oy",
    kind: "CUSTOMER",
    locationPrecision: "SITE_VERIFIED",
    countryCode: "FI",
    regionCode: "FI-18",
    lat: 60.1699,
    lng: 24.9384,
    isOwnFacility: false,
    relationshipRole: "CLIENT",
    isPartnerVerified: false,
    sector: "Industrial Automation",
    esgBadges: [],
    estimatedScope12Tco2e: null,
  },
  {
    facilityId: FAC_MUNICH_CLI,
    ownerOrgId: ORG_ID,
    name: "Munich Precision Robotics GmbH",
    kind: "CUSTOMER",
    locationPrecision: "HQ_ESTIMATED",
    countryCode: "DE",
    regionCode: "DE-BY",
    lat: 48.1351,
    lng: 11.582,
    isOwnFacility: false,
    relationshipRole: "CLIENT",
    isPartnerVerified: false,
    sector: "Robotics",
    esgBadges: [],
    estimatedScope12Tco2e: null,
  },
];

const LANES: SupplyLane[] = [
  {
    laneId: "55555555-5555-4555-8555-555555555551",
    ownerOrgId: ORG_ID,
    fromFacilityId: FAC_TARTU_SUP,
    toFacilityId: FAC_TALLINN_HQ,
    direction: "UPSTREAM",
    allocationSplitPct: 70,
    inputId: INPUT_A_ID,
    materialCategory: "Precision Machined Enclosures",
    transportMode: "ROAD",
    volumeSharePct: 70,
    annualVolume: 126,
    volumeUnit: "TONNES",
    annualSpendEur: 294000,
    contractEndDate: "2027-06-30",
    contractTerms: "Net 30",
    leadTimeDays: 3,
    distanceKm: 185,
    estimatedLaneCo2e: 12,
    riskStatus: "GREEN",
    riskReason: null,
  },
  {
    laneId: "55555555-5555-4555-8555-555555555552",
    ownerOrgId: ORG_ID,
    fromFacilityId: FAC_TARTU_SUP,
    toFacilityId: FAC_TARTU_WH,
    direction: "UPSTREAM",
    allocationSplitPct: 30,
    inputId: INPUT_A_ID,
    materialCategory: "Precision Machined Enclosures",
    transportMode: "ROAD",
    volumeSharePct: 30,
    annualVolume: 54,
    volumeUnit: "TONNES",
    annualSpendEur: 126000,
    contractEndDate: "2027-06-30",
    contractTerms: "Net 30",
    leadTimeDays: 1,
    distanceKm: 5,
    estimatedLaneCo2e: 1,
    riskStatus: "GREEN",
    riskReason: null,
  },
  {
    laneId: "55555555-5555-4555-8555-555555555553",
    ownerOrgId: ORG_ID,
    fromFacilityId: FAC_RIGA_SUP,
    toFacilityId: FAC_TALLINN_HQ,
    direction: "UPSTREAM",
    inputId: INPUT_B_ID,
    materialCategory: "Specialty Polymer Insulation",
    transportMode: "MULTIMODAL",
    volumeSharePct: 100,
    annualVolume: 95,
    volumeUnit: "TONNES",
    annualSpendEur: 310000,
    contractEndDate: "2026-09-30",
    contractTerms: "Net 30",
    leadTimeDays: 5,
    distanceKm: 310,
    estimatedLaneCo2e: 22,
    riskStatus: "RED",
    riskReason: "Sanctions exposure",
  },
  {
    laneId: "55555555-5555-4555-8555-555555555554",
    ownerOrgId: ORG_ID,
    fromFacilityId: FAC_TALLINN_HQ,
    toFacilityId: FAC_HELSINKI_CLI,
    direction: "DOWNSTREAM",
    allocationSplitPct: 60,
    inputId: null,
    materialCategory: "Product X Finished Assemblies",
    transportMode: "SEA",
    volumeSharePct: 60,
    annualVolume: 150,
    volumeUnit: "TONNES",
    annualSpendEur: 4800000,
    contractEndDate: "2027-12-31",
    contractTerms: "Net 30",
    leadTimeDays: 2,
    distanceKm: 85,
    estimatedLaneCo2e: 4,
    riskStatus: "GREEN",
    riskReason: null,
  },
  {
    laneId: "55555555-5555-4555-8555-555555555555",
    ownerOrgId: ORG_ID,
    fromFacilityId: FAC_TALLINN_HQ,
    toFacilityId: FAC_MUNICH_CLI,
    direction: "DOWNSTREAM",
    allocationSplitPct: 40,
    inputId: null,
    materialCategory: "Product X Finished Assemblies",
    transportMode: "ROAD",
    volumeSharePct: 40,
    annualVolume: 100,
    volumeUnit: "TONNES",
    annualSpendEur: 3200000,
    contractEndDate: "2027-09-30",
    contractTerms: "Net 45",
    leadTimeDays: 4,
    distanceKm: 1850,
    estimatedLaneCo2e: 35,
    riskStatus: "GREEN",
    riskReason: null,
  },
];

describe("Issue #88: LogicalGraphView 5th Downstream Clients column & staggered edge labels", () => {
  it("places Downstream Clients in a dedicated 5th column to the right of Own HQ with connected outbound edges", () => {
    const model = buildLogicalGraphModel({
      products: PRODUCTS,
      inputs: INPUTS,
      facilities: FACILITIES,
      lanes: LANES,
      activeProductId: null,
      activeInputId: null,
      selectedFacilityId: null,
      selectedLaneId: null,
    });

    const productNode = model.nodes.find((n) => n.kind === "product")!;
    const inputNode = model.nodes.find((n) => n.kind === "input")!;
    const supplierNode = model.nodes.find((n) => n.entityId === FAC_TARTU_SUP)!;
    const ownNode = model.nodes.find((n) => n.entityId === FAC_TALLINN_HQ)!;
    const helsinkiNode = model.nodes.find(
      (n) => n.entityId === FAC_HELSINKI_CLI,
    )!;
    const munichNode = model.nodes.find((n) => n.entityId === FAC_MUNICH_CLI)!;

    expect(supplierNode.facilityRole).toBe("SUPPLIER");
    expect(ownNode.facilityRole).toBe("OWN");
    expect(helsinkiNode.facilityRole).toBe("CLIENT");
    expect(munichNode.facilityRole).toBe("CLIENT");

    // Strictly 5 distinct left-to-right physical flow columns:
    // Tier-1 Suppliers -> Materials (BOM) -> Own HQ -> Finished Products -> Downstream Clients
    expect(supplierNode.position.x).toBeLessThan(inputNode.position.x);
    expect(inputNode.position.x).toBeLessThan(ownNode.position.x);
    expect(ownNode.position.x).toBeLessThan(productNode.position.x);
    expect(productNode.position.x).toBeLessThan(helsinkiNode.position.x);
    expect(helsinkiNode.position.x).toBe(munichNode.position.x);

    // Outbound delivery edges from Own HQ -> Downstream Clients exist (unlinked productId falls back to Own HQ -> Client)
    const helsinkiEdge = model.edges.find(
      (e) =>
        e.source === `facility:${FAC_TALLINN_HQ}` &&
        e.target === `facility:${FAC_HELSINKI_CLI}`,
    );
    const munichEdge = model.edges.find(
      (e) =>
        e.source === `facility:${FAC_TALLINN_HQ}` &&
        e.target === `facility:${FAC_MUNICH_CLI}`,
    );
    expect(helsinkiEdge).toBeDefined();
    expect(munichEdge).toBeDefined();
    expect(helsinkiEdge?.label).toBe("60% · SEA");
    expect(munichEdge?.label).toBe("40% · ROAD");

    // Staggered label positions prevent colliding at t = 0.5
    expect(helsinkiEdge?.labelPositionT).not.toBe(munichEdge?.labelPositionT);

    // MULTIMODAL abbreviated in shortLabel while full label preserved
    const multimodalSupplyEdge = model.edges.find(
      (e) => e.id === "lane-in:55555555-5555-4555-8555-555555555553",
    );
    expect(multimodalSupplyEdge?.label).toBe("100% · MULTIMODAL");
    expect(multimodalSupplyEdge?.shortLabel).toBe("100% · MULTI");
  });
});

describe("Issue #91: SupplyMap screen-space label collision culling", () => {
  it("culls overlapping Nordic/Baltic labels at low zoom while prioritizing focused and Own HQ facilities", () => {
    const markers = buildFacilityMarkers(FACILITIES, null);
    // Simulate zoomed-out projection where Nordic/Baltic nodes are tightly clustered (~15px apart)
    const zoomedOutProject = ([lng, lat]: [number, number]) => ({
      x: 500 + (lng - 24) * 8,
      y: 400 - (lat - 59) * 14,
    });

    const visible = selectNonOverlappingLabels(markers, zoomedOutProject, {
      activeFocusId: null,
      atRiskFacilityIds: new Set([FAC_RIGA_SUP, FAC_TALLINN_HQ]),
    });

    // Clustered Baltic nodes cannot all fit without overlap; Munich (far south-west) fits
    expect(visible.length).toBeLessThan(markers.length);
    // Own HQ has high priority and is preserved
    expect(visible.some((m) => m.facilityId === FAC_TALLINN_HQ)).toBe(true);
    // Distant Munich client has no collision and is preserved
    expect(visible.some((m) => m.facilityId === FAC_MUNICH_CLI)).toBe(true);

    // Focusing a clustered facility guarantees its label is shown
    const withFocus = selectNonOverlappingLabels(markers, zoomedOutProject, {
      activeFocusId: FAC_HELSINKI_CLI,
      atRiskFacilityIds: new Set([FAC_RIGA_SUP]),
    });
    expect(withFocus.some((m) => m.facilityId === FAC_HELSINKI_CLI)).toBe(true);
  });

  it("displays all labels when zoomed in with ample screen separation", () => {
    const markers = buildFacilityMarkers(
      FACILITIES.filter((f) => f.facilityId !== FAC_TARTU_WH),
      null,
    );
    const zoomedInProject = ([lng, lat]: [number, number]) => ({
      x: 500 + (lng - 24) * 160,
      y: 400 - (lat - 59) * 260,
    });

    const visible = selectNonOverlappingLabels(markers, zoomedInProject, {
      activeFocusId: null,
      atRiskFacilityIds: new Set(),
    });
    expect(visible).toHaveLength(markers.length);
  });
});

describe("Issue #94: What-If Simulator lane cards display full From -> To corridor", () => {
  it("distinguishes split lanes from the same supplier to different destinations", () => {
    const html = renderToStaticMarkup(
      createElement(WhatIfSimulatorDrawer, {
        open: true,
        lanes: LANES.slice(0, 2), // Material A 70% -> Tallinn HQ, 30% -> Tartu Warehouse
        facilities: FACILITIES,
        inputs: INPUTS,
        activeProductId: PRODUCT_ID,
        activeInputId: null,
        onClose: vi.fn(),
      }),
    );

    expect(html).toContain("Tartu Precision Metalworks (EE)");
    expect(html).toContain("Tallinn HQ &amp; Assembly Plant");
    expect(html).toContain("Tartu Distribution Warehouse");
    expect(html).toContain("→");
  });
});
