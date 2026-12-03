import { createHash } from "node:crypto";
import type { CreateFacilityInput, Product, WorkspaceNetworkResponse } from "@kulgo/shared";
import { assertOrgId, type WorkspaceRepository } from "./repository.js";

const DEMO_PRODUCT_SKU = "KUL-PX-01";

const DEMO_FACILITY_NAMES = [
  "Tallinn HQ & Assembly Plant",
  "Tartu Distribution Warehouse",
  "Tartu Precision Metalworks",
  "Riga Baltic Polymers",
  "Tampere Nordic Photonics",
  "Hamburg Mechatronics GmbH",
  "Shenzhen Pacific Magnetics",
  "Helsinki Industrial Systems Oy",
  "Munich Precision Robotics GmbH",
] as const;

function demoRecordId(orgId: string, key: string): string {
  const hex = createHash("sha256")
    .update(`estonia-product-x:${orgId}:${key}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function isEstoniaDemoProduct(product: Product): boolean {
  return product.sku === DEMO_PRODUCT_SKU ||
    product.productId === demoRecordId(product.ownerOrgId, "product");
}

export function includesEstoniaDemoData(
  orgId: string,
  network: Pick<WorkspaceNetworkResponse, "products" | "facilities">,
): boolean {
  if (network.products.some(isEstoniaDemoProduct)) return true;

  // Own facilities also appear in filtered reports for other products.
  const demoFacilityIds = new Set(DEMO_FACILITY_NAMES.map((name) => demoRecordId(orgId, name)));
  return network.facilities.some((facility) =>
    demoFacilityIds.has(facility.facilityId) ||
    // Recognize the original sample sites created before demo IDs were assigned.
    (facility.isOwnFacility && facility.countryCode === "EE" && (
      (facility.name === DEMO_FACILITY_NAMES[0] && facility.estimatedScope12Tco2e === 310) ||
      (facility.name === DEMO_FACILITY_NAMES[1] && facility.estimatedScope12Tco2e === 85)
    )),
  );
}

/**
 * Idempotently seeds the Estonia "Product X" demo supply network for the
 * authenticated organization:
 * - Product X (Tallinn precision industrial electronics assembly)
 * - 6 SupplyInputs (Material A through Material F)
 * - 6 Facilities: Tallinn HQ (EE, own, SITE_VERIFIED) + EE/LV/FI/DE/CN suppliers
 *   with a mix of SITE_VERIFIED and HQ_ESTIMATED precision
 * - 7 SupplyLanes with volume splits, EUR spend, contract end dates,
 *   Green lanes (EE/FI/DE), Yellow China corridor risk, and Red Latvian sanctions risk.
 */
export async function seedEstoniaProductXDemo(
  repo: WorkspaceRepository,
  orgId: string,
): Promise<WorkspaceNetworkResponse> {
  const safeOrgId = assertOrgId(orgId);

  const existingProducts = await repo.listProducts(safeOrgId);
  const alreadySeeded = existingProducts.some(
    (p) => isEstoniaDemoProduct(p) || p.name === "Product X",
  );
  if (alreadySeeded) {
    return repo.getNetwork(safeOrgId);
  }

  const productX = await repo.createProduct(safeOrgId, {
    name: "Product X",
    sku: DEMO_PRODUCT_SKU,
    description:
      "Precision industrial electronics assembly manufactured in Tallinn, Estonia.",
    annualRevenueEur: 8_000_000,
    grossMarginPct: 35,
  }, demoRecordId(safeOrgId, "product"));

  const [
    materialA,
    materialB,
    materialC,
    materialD,
    materialE,
    materialF,
  ] = await Promise.all([
    repo.createInput(safeOrgId, {
      productId: productX.productId,
      name: "Material A",
      category: "Precision Machined Enclosures",
      unit: "TONNES",
    }),
    repo.createInput(safeOrgId, {
      productId: productX.productId,
      name: "Material B",
      category: "Specialty Polymer Insulation",
      unit: "TONNES",
    }),
    repo.createInput(safeOrgId, {
      productId: productX.productId,
      name: "Material C",
      category: "Power Semiconductor Modules",
      unit: "TONNES",
    }),
    repo.createInput(safeOrgId, {
      productId: productX.productId,
      name: "Material D",
      category: "Optical Sensor Arrays",
      unit: "TONNES",
    }),
    repo.createInput(safeOrgId, {
      productId: productX.productId,
      name: "Material E",
      category: "Industrial Control PCBs",
      unit: "TONNES",
    }),
    repo.createInput(safeOrgId, {
      productId: productX.productId,
      name: "Material F",
      category: "Rare-Earth Magnet Subassemblies",
      unit: "TONNES",
    }),
  ]);

  const createDemoFacility = async (input: CreateFacilityInput) => {
    const facilityId = demoRecordId(safeOrgId, input.name);
    return await repo.getFacilityById(safeOrgId, facilityId) ??
      repo.createFacility(safeOrgId, input, facilityId);
  };

  const [
    tallinnHq,
    tartuWarehouse,
    tartuSupplier,
    rigaSupplier,
    tampereSupplier,
    hamburgSupplier,
    shenzhenSupplier,
    helsinkiClient,
    munichClient,
  ] = await Promise.all([
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[0],
      kind: "HQ",
      locationPrecision: "SITE_VERIFIED",
      countryCode: "EE",
      regionCode: "EE-37",
      lat: 59.437,
      lng: 24.7536,
      isOwnFacility: true,
      relationshipRole: "OWN",
      sector: "Electronics",
      esgBadges: ["ISO 14001", "EU CSRD Ready"],
      estimatedScope12Tco2e: 310,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[1],
      kind: "WAREHOUSE",
      locationPrecision: "SITE_VERIFIED",
      countryCode: "EE",
      regionCode: "EE-79",
      lat: 58.368,
      lng: 26.742,
      isOwnFacility: true,
      relationshipRole: "OWN",
      sector: "Logistics",
      esgBadges: ["ISO 14001"],
      estimatedScope12Tco2e: 85,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[2],
      kind: "FACTORY",
      locationPrecision: "SITE_VERIFIED",
      countryCode: "EE",
      regionCode: "EE-79",
      lat: 58.378,
      lng: 26.729,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
      sector: "Metals",
      esgBadges: ["ISO 14001"],
      estimatedScope12Tco2e: 420,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[3],
      kind: "HQ",
      locationPrecision: "HQ_ESTIMATED",
      countryCode: "LV",
      regionCode: "LV-RIX",
      lat: 56.9496,
      lng: 24.1052,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
      sector: "Chemicals",
      esgBadges: [],
      estimatedScope12Tco2e: 680,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[4],
      kind: "FACTORY",
      locationPrecision: "SITE_VERIFIED",
      countryCode: "FI",
      regionCode: "FI-11",
      lat: 61.4978,
      lng: 23.761,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
      sector: "Electronics",
      esgBadges: ["ISO 14001", "RE100"],
      estimatedScope12Tco2e: 240,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[5],
      kind: "HQ",
      locationPrecision: "HQ_ESTIMATED",
      countryCode: "DE",
      regionCode: "DE-HH",
      lat: 53.5511,
      lng: 9.9937,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
      sector: "Electronics",
      esgBadges: ["ISO 14001", "EcoVadis Silver"],
      estimatedScope12Tco2e: 510,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[6],
      kind: "HQ",
      locationPrecision: "HQ_ESTIMATED",
      countryCode: "CN",
      regionCode: "CN-GD",
      lat: 22.5431,
      lng: 114.0579,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
      sector: "Electronics",
      esgBadges: [],
      estimatedScope12Tco2e: 1120,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[7],
      kind: "CUSTOMER",
      locationPrecision: "SITE_VERIFIED",
      countryCode: "FI",
      regionCode: "FI-18",
      lat: 60.1699,
      lng: 24.9384,
      isOwnFacility: false,
      relationshipRole: "CLIENT",
      sector: "Industrial Automation",
      esgBadges: ["ISO 14001"],
      estimatedScope12Tco2e: null,
    }),
    createDemoFacility({
      name: DEMO_FACILITY_NAMES[8],
      kind: "CUSTOMER",
      locationPrecision: "HQ_ESTIMATED",
      countryCode: "DE",
      regionCode: "DE-BY",
      lat: 48.1351,
      lng: 11.582,
      isOwnFacility: false,
      relationshipRole: "CLIENT",
      sector: "Robotics",
      esgBadges: [],
      estimatedScope12Tco2e: null,
    }),
  ]);

  await Promise.all([
    // 70/30 multi-warehouse allocation split for Material A
    repo.createLane(safeOrgId, {
      fromFacilityId: tartuSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      allocationSplitPct: 70,
      inputId: materialA.inputId,
      materialCategory: materialA.category,
      transportMode: "ROAD",
      volumeSharePct: 70,
      annualVolume: 126,
      volumeUnit: "TONNES",
      annualSpendEur: 294000,
      contractEndDate: "2027-06-30",
      contractTerms: "Net 30, DDP Tallinn",
      leadTimeDays: 3,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: tartuSupplier.facilityId,
      toFacilityId: tartuWarehouse.facilityId,
      direction: "UPSTREAM",
      allocationSplitPct: 30,
      inputId: materialA.inputId,
      materialCategory: materialA.category,
      transportMode: "ROAD",
      volumeSharePct: 30,
      annualVolume: 54,
      volumeUnit: "TONNES",
      annualSpendEur: 126000,
      contractEndDate: "2027-06-30",
      contractTerms: "Net 30, DDP Tartu",
      leadTimeDays: 1,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: rigaSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      inputId: materialB.inputId,
      materialCategory: materialB.category,
      transportMode: "ROAD",
      volumeSharePct: 100,
      annualVolume: 95,
      volumeUnit: "TONNES",
      annualSpendEur: 310000,
      contractEndDate: "2026-09-30",
      contractTerms: "Net 30, FCA Riga",
      leadTimeDays: 5,
      riskStatus: "RED",
      riskReason:
        "Latvian supplier flagged for secondary sanctions exposure linked to upstream petrochemical feedstock.",
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: tampereSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      inputId: materialC.inputId,
      materialCategory: materialC.category,
      transportMode: "SEA",
      volumeSharePct: 60,
      annualVolume: 60,
      volumeUnit: "TONNES",
      annualSpendEur: 540000,
      contractEndDate: "2027-12-31",
      contractTerms: "Net 45, CIF Tallinn",
      leadTimeDays: 6,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: hamburgSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      inputId: materialC.inputId,
      materialCategory: materialC.category,
      transportMode: "MULTIMODAL",
      volumeSharePct: 40,
      annualVolume: 40,
      volumeUnit: "TONNES",
      annualSpendEur: 390000,
      contractEndDate: "2027-03-31",
      contractTerms: "Net 45, DAP Tallinn",
      leadTimeDays: 9,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: tampereSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      inputId: materialD.inputId,
      materialCategory: materialD.category,
      transportMode: "SEA",
      volumeSharePct: 100,
      annualVolume: 45,
      volumeUnit: "TONNES",
      annualSpendEur: 480000,
      contractEndDate: "2027-11-30",
      contractTerms: "Net 45, CIF Tallinn",
      leadTimeDays: 7,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: hamburgSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      inputId: materialE.inputId,
      materialCategory: materialE.category,
      transportMode: "RAIL",
      volumeSharePct: 100,
      annualVolume: 75,
      volumeUnit: "TONNES",
      annualSpendEur: 620000,
      contractEndDate: "2027-08-31",
      contractTerms: "Net 30, DAP Tallinn",
      leadTimeDays: 10,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: shenzhenSupplier.facilityId,
      toFacilityId: tallinnHq.facilityId,
      direction: "UPSTREAM",
      inputId: materialF.inputId,
      materialCategory: materialF.category,
      transportMode: "SEA",
      volumeSharePct: 100,
      annualVolume: 120,
      volumeUnit: "TONNES",
      annualSpendEur: 890000,
      contractEndDate: "2026-12-15",
      contractTerms: "Net 60, FOB Shenzhen",
      leadTimeDays: 38,
      riskStatus: "YELLOW",
      riskReason:
        "China maritime corridor geopolitical tension and Red Sea transit congestion risk.",
    }),
    // Downstream client delivery lanes (60/40 split from Tallinn HQ)
    repo.createLane(safeOrgId, {
      fromFacilityId: tallinnHq.facilityId,
      toFacilityId: helsinkiClient.facilityId,
      direction: "DOWNSTREAM",
      allocationSplitPct: 60,
      inputId: null,
      productId: productX.productId,
      materialCategory: "Product X Finished Assemblies",
      transportMode: "SEA",
      volumeSharePct: 60,
      annualVolume: 150,
      volumeUnit: "TONNES",
      annualSpendEur: 4800000,
      contractEndDate: "2027-12-31",
      contractTerms: "Net 30, DAP Helsinki",
      leadTimeDays: 2,
      riskStatus: "GREEN",
      riskReason: null,
    }),
    repo.createLane(safeOrgId, {
      fromFacilityId: tallinnHq.facilityId,
      toFacilityId: munichClient.facilityId,
      direction: "DOWNSTREAM",
      allocationSplitPct: 40,
      inputId: null,
      productId: productX.productId,
      materialCategory: "Product X Finished Assemblies",
      transportMode: "ROAD",
      volumeSharePct: 40,
      annualVolume: 100,
      volumeUnit: "TONNES",
      annualSpendEur: 3200000,
      contractEndDate: "2027-09-30",
      contractTerms: "Net 45, DAP Munich",
      leadTimeDays: 4,
      riskStatus: "GREEN",
      riskReason: null,
    }),
  ]);

  return repo.getNetwork(safeOrgId);
}
