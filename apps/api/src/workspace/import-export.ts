import { createHash } from "node:crypto";
import {
  BulkImportFacilityRowSchema,
  CreateProductInputSchema,
  CreateSupplyInputInputSchema,
  BulkImportLaneRowSchema,
  BulkImportSummarySchema,
  WorkspaceExportJsonSchema,
  resolveFacilityRole,
  resolveLaneDirection,
  type BulkImportError,
  type BulkImportSummary,
  type Organization,
  type WorkspaceExportJson,
  type WorkspaceNetworkResponse,
} from "@kulgo/shared";
import {
  WorkspaceValidationError,
  type WorkspaceRepository,
} from "./repository.js";

const MAX_IMPORT_FACILITIES = 500;
const MAX_IMPORT_LANES = 1000;
export const MAX_CSV_ROWS = 1505;
const FORMULA_PREFIX_RE = /^\s*[=+\-@]|^[\t\r\n]/;
const FINITE_NUMBER_RE = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Stable per destination and entity type, without preserving source organization IDs.
function importedEntityId(orgId: string, type: string, sourceId: string): string {
  const bytes = createHash("sha256").update(`kulgo-import-v1:${orgId}:${type}:${sourceId.toLowerCase()}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}


/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * embedded commas/newlines, and UTF-8 BOM.
 */
export function parseCsvRecords(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_CSV_ROWS + 1) {
        break;
      }
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_CSV_ROWS + 1) {
        break;
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

function neutralizeCsvFormula(str: string): string {
  if (!FORMULA_PREFIX_RE.test(str)) {
    return str;
  }
  if (str.startsWith("-") && FINITE_NUMBER_RE.test(str.trim())) {
    return str;
  }
  return `'${str}`;
}

export function stripFormulaGuardOnImport(str: string): string {
  if (str.length >= 2 && str.startsWith("'") && FORMULA_PREFIX_RE.test(str.slice(1))) {
    return str.slice(1);
  }
  return str;
}

export function normalizeSpreadsheetDate(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  if (/^\d{5}$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (!Number.isNaN(serial) && serial >= 25569 && serial <= 80000) {
      return new Date((serial - 25569) * 86400_000).toISOString().slice(0, 10);
    }
  }
  return trimmed;
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  const str =
    typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : neutralizeCsvFormula(String(value));
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseOptionalNumber(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const num = Number(trimmed);
  return num;
}

function parseOptionalBoolean(
  raw: string | undefined,
): { value: boolean | undefined; error?: string } {
  if (raw === undefined) return { value: undefined };
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0) return { value: undefined };
  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return { value: true };
  }
  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return { value: false };
  }
  return {
    value: undefined,
    error: `Invalid boolean value "${raw.trim()}". Expected true/false, yes/no, or 1/0.`,
  };
}

function parseBadgeList(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed
    .split(/[|;]/)
    .map((item) => stripFormulaGuardOnImport(item.trim()))
    .filter((item) => item.length > 0);
}

function normalizeHeaderKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

export const SUPPLIER_ONBOARDING_TEMPLATE_ROWS: readonly (readonly string[])[] = [
  [
    "supplier_name",
    "registry_code",
    "country_code",
    "email",
    "owned_site",
    "material_category",
    "base_unit",
    "annual_volume",
    "annual_spend_eur",
    "currency",
    "contract_type",
    "contract_end_date",
    "warehouse_split",
  ],
  [
    "Nordic AluWorks AB",
    "556001-1234",
    "SE",
    "sales@nordicaluworks.example",
    "",
    "Aluminum Extrusions",
    "TONNES",
    "450",
    "620000",
    "EUR",
    "ESTIMATE",
    "2027-12-31",
    "100",
  ],
  [
    "Baltic Precision PCB OÜ",
    "14001234",
    "EE",
    "orders@balticpcb.example",
    "",
    "PCB Assembly",
    "UNITS",
    "12000",
    "240000",
    "EUR",
    "FRAMEWORK",
    "2027-06-30",
    "100",
  ],
];

export const BUYER_ONBOARDING_TEMPLATE_ROWS: readonly (readonly string[])[] = [
  [
    "buyer_name",
    "country_code",
    "owned_site",
    "product_sku",
    "material_category",
    "transport_mode",
    "base_unit",
    "annual_volume",
    "annual_spend_eur",
    "allocation_split_pct",
  ],
  [
    "Helsinki Industrial Systems Oy",
    "FI",
    "Tallinn Main Assembly",
    "SKU-01",
    "Finished Assemblies",
    "SEA",
    "TONNES",
    "180",
    "2400000",
    "60",
  ],
  [
    "Munich Precision Robotics GmbH",
    "DE",
    "Tartu Distribution Hub",
    "SKU-01",
    "Finished Assemblies",
    "ROAD",
    "TONNES",
    "120",
    "1600000",
    "40",
  ],
];

export const NETWORK_ONBOARDING_TEMPLATE_ROWS: readonly (readonly string[])[] = [
  [
    "recordType",
    "refKey",
    "name",
    "kind",
    "countryCode",
    "lat",
    "lng",
    "isOwnFacility",
    "relationshipRole",
    "sector",
    "fromFacility",
    "toFacility",
    "direction",
    "productRef",
    "materialCategory",
    "transportMode",
    "volumeSharePct",
    "annualVolume",
    "volumeUnit",
    "annualSpendEur",
    "riskStatus",
  ],
  [
    "FACILITY",
    "own-tallinn",
    "Tallinn Main Assembly",
    "FACTORY",
    "EE",
    "59.4370",
    "24.7536",
    "true",
    "OWN",
    "Electronics",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ],
  [
    "FACILITY",
    "own-tartu",
    "Tartu Distribution Hub",
    "WAREHOUSE",
    "EE",
    "58.3780",
    "26.7290",
    "true",
    "OWN",
    "Logistics",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ],
  [
    "FACILITY",
    "sup-se",
    "Nordic AluWorks AB",
    "FACTORY",
    "SE",
    "59.3293",
    "18.0686",
    "false",
    "SUPPLIER",
    "Metals",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ],
  [
    "FACILITY",
    "sup-fi",
    "Tampere Optics Oy",
    "FACTORY",
    "FI",
    "61.4978",
    "23.7610",
    "false",
    "SUPPLIER",
    "Electronics",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ],
  [
    "FACILITY",
    "cli-fi",
    "Helsinki Industrial Systems Oy",
    "CUSTOMER",
    "FI",
    "60.1699",
    "24.9384",
    "false",
    "CLIENT",
    "Industrial Automation",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ],
  [
    "FACILITY",
    "cli-de",
    "Munich Precision Robotics GmbH",
    "CUSTOMER",
    "DE",
    "48.1351",
    "11.5820",
    "false",
    "CLIENT",
    "Robotics",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ],
  [
    "LANE",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "sup-se",
    "own-tallinn",
    "UPSTREAM",
    "",
    "Aluminum Extrusions",
    "SEA",
    "100",
    "450",
    "TONNES",
    "620000",
    "GREEN",
  ],
  [
    "LANE",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "sup-fi",
    "own-tartu",
    "UPSTREAM",
    "",
    "Optical Sensors",
    "SEA",
    "100",
    "120",
    "TONNES",
    "340000",
    "GREEN",
  ],
  [
    "LANE",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "own-tallinn",
    "cli-fi",
    "DOWNSTREAM",
    "",
    "Finished Assemblies",
    "SEA",
    "60",
    "180",
    "TONNES",
    "2400000",
    "GREEN",
  ],
  [
    "LANE",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "own-tartu",
    "cli-de",
    "DOWNSTREAM",
    "",
    "Finished Assemblies",
    "ROAD",
    "40",
    "120",
    "TONNES",
    "1600000",
    "GREEN",
  ],
];

const IMPORT_COUNTRY_CENTROIDS: Readonly<Record<string, readonly [number, number]>> = {
  EE: [59.437, 24.7536],
  FI: [60.1699, 24.9384],
  SE: [59.3293, 18.0686],
  LV: [56.9496, 24.1052],
  LT: [54.6872, 25.2797],
  NO: [59.9139, 10.7522],
  DK: [55.6761, 12.5683],
  DE: [52.52, 13.405],
  PL: [52.2297, 21.0122],
  NL: [52.3676, 4.9041],
  FR: [48.8566, 2.3522],
  GB: [51.5074, -0.1278],
  RO: [44.4268, 26.1025],
  US: [39.8283, -98.5795],
  CN: [31.2304, 121.4737],
};

export interface SupplierOutreachHint {
  supplierName: string;
  email: string;
}

export interface OnboardingContractItem {
  rowNumber: number;
  fromFacilityRef: string;
  materialCategory: string;
  annualVolume: number | null;
  volumeUnit: string;
  annualSpendEur: number | null;
  currency: string;
  contractType: string | null;
  contractEndDate: string | null;
}

export interface ParsedCsvPayload {
  facilities: Array<{ rowNumber: number; raw: Record<string, unknown> }>;
  lanes: Array<{ rowNumber: number; raw: Record<string, unknown> }>;
  errors: BulkImportError[];
  outreachHints: SupplierOutreachHint[];
  onboardingContracts?: OnboardingContractItem[];
}

export function parseBulkImportCsv(csvText: string): ParsedCsvPayload {
  return parseBulkImportMatrix(parseCsvRecords(csvText));
}

export function parseBulkImportMatrix(matrix: string[][]): ParsedCsvPayload {
  if (matrix.length < 2) {
    return {
      facilities: [],
      lanes: [],
      errors: [
        {
          row: 1,
          entity: "ROW",
          message:
            "CSV must include a header row and at least one data row.",
        },
      ],
      outreachHints: [],
      onboardingContracts: [],
    };
  }

  const dataRowCount = matrix.length - 1;
  if (dataRowCount > MAX_CSV_ROWS) {
    throw new WorkspaceValidationError(
      `Row limit exceeded: maximum ${MAX_CSV_ROWS} CSV rows allowed`,
    );
  }

  const headers = matrix[0]!.map(normalizeHeaderKey);
  const facilities: Array<{ rowNumber: number; raw: Record<string, unknown> }> =
    [];
  const lanes: Array<{ rowNumber: number; raw: Record<string, unknown> }> = [];
  const errors: BulkImportError[] = [];
  const rawOutreachHints: SupplierOutreachHint[] = [];
  const onboardingContracts: OnboardingContractItem[] = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const rowNumber = i + 1;
    const cells = matrix[i]!;
    const record: Record<string, string> = {};
    for (let col = 0; col < headers.length; col += 1) {
      const key = headers[col];
      if (key) {
        record[key] = stripFormulaGuardOnImport((cells[col] ?? "").trim());
      }
    }

    // Path B — Supplier Onboarding Spreadsheet row (`supplier_name`)
    if (headers.includes("suppliername") && !record.recordtype && !record.type) {
      const supplierName = record.suppliername || "";
      if (!supplierName) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "supplier_name",
          message: "supplier_name is required.",
        });
        continue;
      }

      const countryCode = (record.countrycode || "EE").toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode)) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "country_code",
          message: `Invalid country_code "${record.countrycode}". Expected 2-letter ISO code.`,
        });
        continue;
      }

      const centroid = IMPORT_COUNTRY_CENTROIDS[countryCode] ?? [59.437, 24.7536];
      const lat = parseOptionalNumber(record.lat) ?? centroid[0];
      const lng = parseOptionalNumber(record.lng) ?? centroid[1];
      const refKey = `sup-row-${rowNumber}`;

      facilities.push({
        rowNumber,
        raw: {
          refKey,
          name: supplierName,
          kind: "FACTORY",
          locationPrecision: "HQ_ESTIMATED",
          countryCode,
          regionCode: record.regioncode || null,
          lat,
          lng,
          isOwnFacility: false,
          relationshipRole: "SUPPLIER",
          sector: record.materialcategory || null,
          registryCode: record.registrycode || null,
        },
      });

      if (record.email && record.email.includes("@")) {
        rawOutreachHints.push({ supplierName, email: record.email });
      }

      const annualVol = parseOptionalNumber(record.annualvolume) ?? null;
      const annualSpd = parseOptionalNumber(record.annualspendeur) ?? null;
      const materialCat = record.materialcategory || null;

      if (materialCat || annualVol !== null || annualSpd !== null) {
        const splitPct = parseOptionalNumber(record.warehousesplit);
        const targetSiteRef =
          record.ownedsite ||
          record.tofacility ||
          record.tofacilityref ||
          record.destinationfacility ||
          "__OWN_PRIMARY__";
        lanes.push({
          rowNumber,
          raw: {
            fromFacilityRef: refKey,
            toFacilityRef: targetSiteRef,
            direction: "UPSTREAM",
            materialCategory: materialCat || "General Materials",
            transportMode: (record.transportmode || "ROAD").toUpperCase(),
            volumeSharePct: splitPct ?? 100,
            allocationSplitPct: splitPct ?? null,
            annualVolume: annualVol,
            volumeUnit: (record.baseunit || record.volumeunit || "TONNES").toUpperCase(),
            annualSpendEur: annualSpd,
            contractEndDate: normalizeSpreadsheetDate(record.contractenddate),
            contractTerms: record.contracttype || null,
            riskStatus: "GREEN",
          },
        });
      }

      if (annualVol !== null || annualSpd !== null) {
        onboardingContracts.push({
          rowNumber,
          fromFacilityRef: refKey,
          materialCategory: materialCat || "General Materials",
          annualVolume: annualVol,
          volumeUnit: (record.baseunit || record.volumeunit || "TONNES").toUpperCase(),
          annualSpendEur: annualSpd,
          currency: (record.currency || "EUR").toUpperCase(),
          contractType: record.contracttype || null,
          contractEndDate: normalizeSpreadsheetDate(record.contractenddate),
        });
      }
      continue;
    }

    // Path C — Buyer / Client Onboarding Spreadsheet row (`buyer_name` or `client_name`)
    if (
      (headers.includes("buyername") || headers.includes("clientname")) &&
      !record.recordtype &&
      !record.type
    ) {
      const buyerName = record.buyername || record.clientname || "";
      if (!buyerName) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "buyer_name",
          message: "buyer_name is required.",
        });
        continue;
      }

      const countryCode = (record.countrycode || "EE").toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode)) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "country_code",
          message: `Invalid country_code "${record.countrycode}". Expected 2-letter ISO code.`,
        });
        continue;
      }

      const centroid = IMPORT_COUNTRY_CENTROIDS[countryCode] ?? [59.437, 24.7536];
      const explicitLat = parseOptionalNumber(record.lat);
      const explicitLng = parseOptionalNumber(record.lng);
      const lat = explicitLat ?? centroid[0];
      const lng = explicitLng ?? centroid[1];
      const hasExactCoords =
        explicitLat !== undefined && explicitLng !== undefined;
      const refKey = `cli-row-${rowNumber}`;

      facilities.push({
        rowNumber,
        raw: {
          refKey,
          name: buyerName,
          kind: "CUSTOMER",
          locationPrecision: hasExactCoords ? "SITE_VERIFIED" : "HQ_ESTIMATED",
          countryCode,
          regionCode: record.regioncode || null,
          lat,
          lng,
          isOwnFacility: false,
          relationshipRole: "CLIENT",
          sector: record.sector || record.materialcategory || null,
          registryCode: record.registrycode || null,
        },
      });

      const fromSiteRef =
        record.ownedsite ||
        record.fromfacility ||
        record.fromfacilityref ||
        record.sourcefacility ||
        "__OWN_PRIMARY__";
      const splitPct =
        parseOptionalNumber(record.allocationsplitpct) ??
        parseOptionalNumber(record.warehousesplit) ??
        parseOptionalNumber(record.volumesharepct);
      const productRef =
        record.productsku || record.productname || record.productref || undefined;

      lanes.push({
        rowNumber,
        raw: {
          fromFacilityRef: fromSiteRef,
          toFacilityRef: refKey,
          direction: "DOWNSTREAM",
          ...(productRef ? { productRef } : {}),
          materialCategory: record.materialcategory || "Finished Goods Delivery",
          transportMode: (record.transportmode || "ROAD").toUpperCase(),
          volumeSharePct: splitPct ?? 100,
          allocationSplitPct: splitPct ?? null,
          annualVolume: parseOptionalNumber(record.annualvolume) ?? null,
          volumeUnit: (record.baseunit || record.volumeunit || "TONNES").toUpperCase(),
          annualSpendEur: parseOptionalNumber(record.annualspendeur) ?? null,
          contractEndDate: normalizeSpreadsheetDate(record.contractenddate),
          contractTerms: record.contracttype || record.contractterms || null,
          riskStatus: "GREEN",
        },
      });
      continue;
    }

    const explicitType = (
      record.recordtype ||
      record.type ||
      ""
    ).toUpperCase();

    const inferredType =
      explicitType ||
      (record.fromfacility ||
      record.fromfacilityref ||
      record.fromfacilityid ||
      record.tofacility ||
      record.tofacilityref ||
      record.tofacilityid
        ? "LANE"
        : record.name || record.lat || record.lng
          ? "FACILITY"
          : "");

    if (inferredType === "FACILITY") {
      const ownFlag = parseOptionalBoolean(record.isownfacility);
      if (ownFlag.error) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "isOwnFacility",
          message: ownFlag.error,
        });
        continue;
      }

      const rawCountry = (record.countrycode || "").toUpperCase();
      const explicitLat = parseOptionalNumber(record.lat);
      const explicitLng = parseOptionalNumber(record.lng);
      const centroid = IMPORT_COUNTRY_CENTROIDS[rawCountry];
      const lat =
        explicitLat !== undefined
          ? explicitLat
          : centroid
            ? centroid[0]
            : undefined;
      const lng =
        explicitLng !== undefined
          ? explicitLng
          : centroid
            ? centroid[1]
            : undefined;
      const hasExactCoords =
        explicitLat !== undefined && explicitLng !== undefined;
      const precision = record.locationprecision
        ? record.locationprecision.toUpperCase()
        : hasExactCoords
          ? "SITE_VERIFIED"
          : "HQ_ESTIMATED";

      facilities.push({
        rowNumber,
        raw: {
          refKey: record.refkey || undefined,
          name: record.name,
          kind: (record.kind || "FACTORY").toUpperCase(),
          locationPrecision: precision,
          countryCode: record.countrycode,
          regionCode: record.regioncode || null,
          lat,
          lng,
          isOwnFacility: ownFlag.value ?? false,
          ...(record.relationshiprole
            ? { relationshipRole: record.relationshiprole.toUpperCase() }
            : {}),
          sector: record.sector || null,
          esgBadges: parseBadgeList(record.esgbadges),
          estimatedScope12Tco2e:
            parseOptionalNumber(record.estimatedscope12tco2e) ?? null,
        },
      });
    } else if (inferredType === "LANE") {
      const fromRef =
        record.fromfacilityref || record.fromfacility || undefined;
      const toRef = record.tofacilityref || record.tofacility || undefined;
      const pcfVerified = parseOptionalBoolean(record.pcfverified);
      if (pcfVerified.error) {
        errors.push({ row: rowNumber, entity: "LANE", field: "pcfVerified", message: pcfVerified.error });
        continue;
      }
      const productRef =
        record.productref || record.productsku || record.productname || undefined;
      lanes.push({
        rowNumber,
        raw: {
          laneId: UUID_RE.test(record.refkey || "") ? record.refkey : undefined,
          fromFacilityId: record.fromfacilityid || undefined,
          toFacilityId: record.tofacilityid || undefined,
          fromFacilityRef: fromRef,
          toFacilityRef: toRef,
          ...(record.direction
            ? { direction: record.direction.toUpperCase() }
            : {}),
          allocationSplitPct:
            parseOptionalNumber(record.allocationsplitpct) ?? null,
          inputId: record.inputid || null,
          productId: record.productid || null,
          ...(productRef ? { productRef } : {}),
          materialCategory: record.materialcategory,
          transportMode: (record.transportmode || "ROAD").toUpperCase(),
          volumeSharePct: parseOptionalNumber(record.volumesharepct) ?? 100,
          annualVolume: parseOptionalNumber(record.annualvolume) ?? null,
          volumeUnit: (record.volumeunit || "TONNES").toUpperCase(),
          annualSpendEur: parseOptionalNumber(record.annualspendeur) ?? null,
          contractEndDate: normalizeSpreadsheetDate(record.contractenddate),
          contractTerms: record.contractterms || null,
          leadTimeDays: parseOptionalNumber(record.leadtimedays) ?? null,
          safetyStockDays: parseOptionalNumber(record.safetystockdays),
          defectRatePct: parseOptionalNumber(record.defectratepct),
          carryingCostPct: parseOptionalNumber(record.carryingcostpct),
          unitLandedCostEur: parseOptionalNumber(record.unitlandedcosteur),
          ordinaryFreightCostPerUnitEur: parseOptionalNumber(record.ordinaryfreightcostperuniteur),
          customAnnualDisruptionProb: parseOptionalNumber(record.customannualdisruptionprob),
          customTtrDays: parseOptionalNumber(record.customttrdays),
          productEmissionFactorTco2ePerUnit: parseOptionalNumber(record.productemissionfactortco2eperunit),
          economicAttributionRatio: parseOptionalNumber(record.economicattributionratio),
          pcfVerified: pcfVerified.value,
          distanceKm: parseOptionalNumber(record.distancekm) ?? null,
          estimatedLaneCo2e:
            parseOptionalNumber(record.estimatedlaneco2e) ?? null,
          riskStatus: (record.riskstatus || "GREEN").toUpperCase(),
          riskReason: record.riskreason || null,
        },
      });
    } else {
      errors.push({
        row: rowNumber,
        entity: "ROW",
        field: "recordType",
        message: `Unsupported or missing recordType "${explicitType || "(empty)"}". Expected FACILITY or LANE.`,
      });
    }
  }

  // Deduplicate outreachHints by email.trim().toLowerCase()
  const outreachHintsMap = new Map<string, SupplierOutreachHint>();
  for (const hint of rawOutreachHints) {
    const emailKey = hint.email.trim().toLowerCase();
    if (!outreachHintsMap.has(emailKey)) {
      outreachHintsMap.set(emailKey, hint);
    }
  }
  const outreachHints = [...outreachHintsMap.values()];

  return { facilities, lanes, errors, outreachHints, onboardingContracts };
}

function facilityDedupeKey(input: {
  name: string;
  kind: string;
  countryCode: string;
}): string {
  return `${input.name.trim().toLowerCase()}|${input.kind.toUpperCase()}|${input.countryCode.trim().toUpperCase()}`;
}

export async function executeBulkImport(
  workspaceRepo: WorkspaceRepository,
  orgId: string,
  payload: {
    facilities: Array<{ rowNumber: number; raw: unknown }>;
    lanes: Array<{ rowNumber: number; raw: unknown }>;
    initialErrors?: BulkImportError[];
    products?: Array<{ rowNumber: number; raw: unknown }>;
    inputs?: Array<{ rowNumber: number; raw: unknown }>;
    orgDefaults?: { name?: string; countryCode?: string };
    onboardingContracts?: OnboardingContractItem[];
    allowDefaultOwnedSite?: boolean;
    defaultOwnedSiteId?: string;
  },
): Promise<BulkImportSummary> {
  const errors: BulkImportError[] = [...(payload.initialErrors ?? [])];

  if (payload.facilities.length > MAX_IMPORT_FACILITIES) {
    throw new WorkspaceValidationError(
      `Bulk import exceeds maximum of ${MAX_IMPORT_FACILITIES} facilities per request`,
    );
  }
  if (payload.lanes.length > MAX_IMPORT_LANES) {
    throw new WorkspaceValidationError(
      `Bulk import exceeds maximum of ${MAX_IMPORT_LANES} lanes per request`,
    );
  }

  const existingProducts = await workspaceRepo.listProducts(orgId);
  const productIds = new Map(existingProducts.map(p => [p.productId, p.productId]));
  const productRefMap = new Map<string, string>();
  const registerProductRef = (productId: string, name: string, sku?: string | null) => {
    productRefMap.set(productId.toLowerCase(), productId);
    productRefMap.set(name.trim().toLowerCase(), productId);
    if (sku && sku.trim()) {
      productRefMap.set(sku.trim().toLowerCase(), productId);
    }
  };
  for (const p of existingProducts) {
    registerProductRef(p.productId, p.name, p.sku);
  }
  const inputIds = new Map((await workspaceRepo.listInputs(orgId)).map(i => [i.inputId, i.inputId]));
  for (const item of payload.products ?? []) {
    const raw = item.raw as Record<string, unknown> | null;
    const parsed = CreateProductInputSchema.safeParse(raw);
    if (!parsed.success || !raw || typeof raw.productId !== "string" || !UUID_RE.test(raw.productId)) {
      errors.push({ row: item.rowNumber, entity: "PRODUCT", message: "Invalid product or missing productId" });
      continue;
    }
    try {
      const targetId = productIds.get(raw.productId) ?? importedEntityId(orgId, "product", raw.productId);
      if (![...productIds.values()].includes(targetId)) {
        const created = await workspaceRepo.createProduct(orgId, parsed.data, targetId);
        registerProductRef(created.productId, created.name, created.sku);
      }
      productIds.set(raw.productId, targetId);
    } catch (err) {
      errors.push({ row: item.rowNumber, entity: "PRODUCT", message: err instanceof Error ? err.message : "Failed to create product" });
    }
  }
  for (const item of payload.inputs ?? []) {
    const raw = item.raw as Record<string, unknown> | null;
    const parsed = CreateSupplyInputInputSchema.safeParse(raw);
    if (!parsed.success || !raw || typeof raw.inputId !== "string" || !UUID_RE.test(raw.inputId)) {
      errors.push({ row: item.rowNumber, entity: "INPUT", message: "Invalid input or missing inputId" });
      continue;
    }
    const productId = parsed.data.productId ? productIds.get(parsed.data.productId) : null;
    if (parsed.data.productId && !productId) {
      errors.push({ row: item.rowNumber, entity: "INPUT", field: "productId", message: "Referenced product was not found in this organization or import" });
      continue;
    }
    try {
      const targetId = inputIds.get(raw.inputId) ?? importedEntityId(orgId, "input", raw.inputId);
      if (![...inputIds.values()].includes(targetId)) await workspaceRepo.createInput(orgId, { ...parsed.data, productId }, targetId);
      inputIds.set(raw.inputId, targetId);
    } catch (err) {
      errors.push({ row: item.rowNumber, entity: "INPUT", message: err instanceof Error ? err.message : "Failed to create input" });
    }
  }

  // Load org's existing facilities strictly scoped to orgId so lanes can reference
  // either newly imported facilities (by refKey, facilityId, or name) or existing org facilities.
  const existingFacilities = await workspaceRepo.listFacilities(orgId);
  const existingByDedupeKey = new Map<string, string[]>();
  const refToFacilityId = new Map<string, string>();
  const nameToFacilityIds = new Map<string, string[]>();

  const registerFacilityRef = (
    facilityId: string,
    name: string,
    refKey?: string,
  ) => {
    refToFacilityId.set(facilityId, facilityId);
    const nameKey = name.trim().toLowerCase();
    const list = nameToFacilityIds.get(nameKey) ?? [];
    if (!list.includes(facilityId)) {
      list.push(facilityId);
      nameToFacilityIds.set(nameKey, list);
    }
    if (refKey) {
      refToFacilityId.set(refKey.trim(), facilityId);
      refToFacilityId.set(refKey.trim().toLowerCase(), facilityId);
    }
  };

  for (const fac of existingFacilities) {
    registerFacilityRef(fac.facilityId, fac.name);
    const key = facilityDedupeKey(fac);
    existingByDedupeKey.set(key, [...(existingByDedupeKey.get(key) ?? []), fac.facilityId]);
  }

  // Fail fast before creating any facilities if routes target __OWN_PRIMARY__,
  // no owned site exists or is included in this batch, and silent default HQ creation is disallowed.
  if (payload.allowDefaultOwnedSite === false) {
    const hasExistingOwn = existingFacilities.some((f) => f.isOwnFacility);
    const hasImportedOwn = payload.facilities.some((item) => {
      const raw = item.raw as Record<string, unknown> | null;
      return (
        raw?.isOwnFacility === true ||
        String(raw?.relationshipRole ?? "").toUpperCase() === "OWN"
      );
    });
    const batchNeedsOwnPrimary = payload.lanes.some((item) => {
      const raw = item.raw as Record<string, unknown> | null;
      return (
        raw?.toFacilityRef === "__OWN_PRIMARY__" ||
        raw?.toFacilityId === "__OWN_PRIMARY__" ||
        raw?.fromFacilityRef === "__OWN_PRIMARY__" ||
        raw?.fromFacilityId === "__OWN_PRIMARY__"
      );
    });
    if (!hasExistingOwn && !hasImportedOwn && batchNeedsOwnPrimary) {
      throw new WorkspaceValidationError(
        "No owned site exists for routes targeting your primary site. Include an owned site row or confirm creating a default HQ at an approximate location.",
      );
    }
  }

  let createdFacilities = 0;
  let createdSuppliers = 0;
  let createdOwnSites = 0;
  let createdClients = 0;
  let approximateLocationCount = 0;
  let autoCreatedDefaultSiteName: string | null = null;
  for (const item of payload.facilities) {
    const parsed = BulkImportFacilityRowSchema.safeParse(item.raw);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      errors.push({
        row: item.rowNumber,
        entity: "FACILITY",
        field: firstIssue?.path.join(".") || undefined,
        message: firstIssue?.message ?? "Invalid facility row",
      });
      continue;
    }

    const { refKey, facilityId: exportedId, ...createInput } = parsed.data;
    const dedupeKey = facilityDedupeKey(createInput);
    const sourceId = exportedId ?? (refKey && UUID_RE.test(refKey) ? refKey : undefined);
    const stableId = sourceId ? importedEntityId(orgId, "facility", sourceId) : undefined;
    const namedMatches = existingByDedupeKey.get(dedupeKey) ?? [];
    const explicitMatch = refKey ? refToFacilityId.get(refKey.trim()) : undefined;
    if (!sourceId && !explicitMatch && namedMatches.length > 1) {
      errors.push({ row: item.rowNumber, entity: "FACILITY", field: "name", message: "Multiple facilities match this name, kind, and country; provide an explicit facility ID" });
      continue;
    }
    const existingMatchId = sourceId
      ? refToFacilityId.get(sourceId) ?? (stableId ? refToFacilityId.get(stableId) : undefined)
      : explicitMatch ?? namedMatches[0];

    if (existingMatchId) {
      registerFacilityRef(existingMatchId, createInput.name, refKey);
      if (exportedId) refToFacilityId.set(exportedId, existingMatchId);
      continue;
    }

    try {
      const created = await workspaceRepo.createFacility(orgId, createInput, stableId);
      createdFacilities += 1;
      const facRole = resolveFacilityRole(created);
      if (facRole === "OWN") createdOwnSites += 1;
      else if (facRole === "CLIENT") createdClients += 1;
      else createdSuppliers += 1;
      if (created.locationPrecision === "HQ_ESTIMATED") {
        approximateLocationCount += 1;
      }
      if (!exportedId && !refKey) existingByDedupeKey.set(dedupeKey, [created.facilityId]);
      registerFacilityRef(created.facilityId, created.name, refKey);
      if (exportedId) refToFacilityId.set(exportedId, created.facilityId);
    } catch (err) {
      errors.push({
        row: item.rowNumber,
        entity: "FACILITY",
        message:
          err instanceof Error ? err.message : "Failed to create facility",
      });
    }
  }

  const allFacilitiesNow = await workspaceRepo.listFacilities(orgId);
  const facilitiesByIdNow = new Map(allFacilitiesNow.map((f) => [f.facilityId, f]));
  const ownFacilitiesNow = allFacilitiesNow.filter((f) => f.isOwnFacility);
  let primaryOwnFacilityId =
    payload.defaultOwnedSiteId &&
    ownFacilitiesNow.some((f) => f.facilityId === payload.defaultOwnedSiteId)
      ? payload.defaultOwnedSiteId
      : (ownFacilitiesNow[0]?.facilityId ?? null);

  const needsOwnPrimary = payload.lanes.some((item) => {
    const raw = item.raw as Record<string, unknown> | null;
    return (
      raw?.toFacilityRef === "__OWN_PRIMARY__" ||
      raw?.toFacilityId === "__OWN_PRIMARY__" ||
      raw?.fromFacilityRef === "__OWN_PRIMARY__" ||
      raw?.fromFacilityId === "__OWN_PRIMARY__"
    );
  });

  if (primaryOwnFacilityId === null && needsOwnPrimary) {
    if (payload.allowDefaultOwnedSite === false) {
      throw new WorkspaceValidationError(
        "No owned site exists for routes targeting your primary site. Include an owned site row or confirm creating a default HQ at an approximate location.",
      );
    }
    const countryCode = payload.orgDefaults?.countryCode ?? "EE";
    const centroid = IMPORT_COUNTRY_CENTROIDS[countryCode] ?? [59.437, 24.7536];
    const hqName = payload.orgDefaults?.name ? `${payload.orgDefaults.name} HQ` : "Primary Operations HQ";
    try {
      const createdOwn = await workspaceRepo.createFacility(orgId, {
        name: hqName,
        kind: "HQ",
        locationPrecision: "HQ_ESTIMATED",
        countryCode,
        regionCode: null,
        lat: centroid[0],
        lng: centroid[1],
        isOwnFacility: true,
        relationshipRole: "OWN",
        sector: null,
      });
      primaryOwnFacilityId = createdOwn.facilityId;
      createdFacilities += 1;
      createdOwnSites += 1;
      approximateLocationCount += 1;
      autoCreatedDefaultSiteName = createdOwn.name;
      facilitiesByIdNow.set(createdOwn.facilityId, createdOwn);
      registerFacilityRef(createdOwn.facilityId, createdOwn.name);
    } catch {
      // non-fatal if creation fails here
    }
  }

  const resolveFacilityRef = (
    explicitId: string | undefined,
    ref: string | undefined,
  ): string | null => {
    if (ref === "__OWN_PRIMARY__") {
      return primaryOwnFacilityId;
    }
    if (explicitId) {
      const direct = refToFacilityId.get(explicitId);
      if (direct) return direct;
      const lower = refToFacilityId.get(explicitId.toLowerCase());
      if (lower) return lower;
      return null;
    }
    if (ref) {
      const trimmed = ref.trim();
      const byRef =
        refToFacilityId.get(trimmed) ??
        refToFacilityId.get(trimmed.toLowerCase());
      if (byRef) return byRef;
      const byName = nameToFacilityIds.get(trimmed.toLowerCase());
      if (byName && byName.length === 1) {
        return byName[0]!;
      }
    }
    return null;
  };

  const existingLaneIds = new Set((await workspaceRepo.listLanes(orgId)).map(lane => lane.laneId));
  let createdLanes = 0;
  let createdInboundLanes = 0;
  let createdOutboundLanes = 0;
  for (const item of payload.lanes) {
    const parsed = BulkImportLaneRowSchema.safeParse(item.raw);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: firstIssue?.path.join(".") || undefined,
        message: firstIssue?.message ?? "Invalid lane row",
      });
      continue;
    }

    const row = parsed.data;
    const fromFacilityId = resolveFacilityRef(
      row.fromFacilityId,
      row.fromFacilityRef,
    );
    const toFacilityId = resolveFacilityRef(
      row.toFacilityId,
      row.toFacilityRef,
    );

    if (!fromFacilityId) {
      const ambiguous = !row.fromFacilityId && row.fromFacilityRef && (nameToFacilityIds.get(row.fromFacilityRef.trim().toLowerCase())?.length ?? 0) > 1;
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: "fromFacility",
        message: ambiguous ? "Source facility name is ambiguous; provide an explicit facility ID or reference" : `Source facility "${row.fromFacilityId ?? row.fromFacilityRef ?? "(missing)"}" was not found in this organization's workspace`,
      });
      continue;
    }

    if (!toFacilityId) {
      const ambiguous = !row.toFacilityId && row.toFacilityRef && (nameToFacilityIds.get(row.toFacilityRef.trim().toLowerCase())?.length ?? 0) > 1;
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: "toFacility",
        message: ambiguous ? "Destination facility name is ambiguous; provide an explicit facility ID or reference" : `Destination facility "${row.toFacilityId ?? row.toFacilityRef ?? "(missing)"}" was not found in this organization's workspace`,
      });
      continue;
    }

    const resolvedProductId =
      (row.productId ? productIds.get(row.productId) : undefined) ??
      (row.productRef
        ? productRefMap.get(row.productRef.trim().toLowerCase())
        : undefined) ??
      null;

    const stableLaneId = row.laneId ? importedEntityId(orgId, "lane", row.laneId) : undefined;
    if (row.laneId && (existingLaneIds.has(row.laneId) || (stableLaneId && existingLaneIds.has(stableLaneId)))) continue;
    try {
      const createdLane = await workspaceRepo.createLane(orgId, {
        fromFacilityId,
        toFacilityId,
        direction: row.direction,
        allocationSplitPct: row.allocationSplitPct,
        inputId: row.inputId ? (inputIds.get(row.inputId) ?? row.inputId) : null,
        productId: resolvedProductId,
        materialCategory: row.materialCategory,
        transportMode: row.transportMode,
        volumeSharePct: row.volumeSharePct,
        annualVolume: row.annualVolume ?? null,
        volumeUnit: row.volumeUnit,
        annualSpendEur: row.annualSpendEur ?? null,
        contractEndDate: row.contractEndDate ?? null,
        contractTerms: row.contractTerms ?? null,
        leadTimeDays: row.leadTimeDays ?? null,
        distanceKm: row.distanceKm ?? null,
        estimatedLaneCo2e: row.estimatedLaneCo2e ?? null,
        riskStatus: row.riskStatus,
        riskReason: row.riskReason ?? null,
        safetyStockDays: row.safetyStockDays,
        defectRatePct: row.defectRatePct,
        carryingCostPct: row.carryingCostPct,
        unitLandedCostEur: row.unitLandedCostEur,
        ordinaryFreightCostPerUnitEur: row.ordinaryFreightCostPerUnitEur,
        customAnnualDisruptionProb: row.customAnnualDisruptionProb,
        customTtrDays: row.customTtrDays,
        productEmissionFactorTco2ePerUnit: row.productEmissionFactorTco2ePerUnit,
        economicAttributionRatio: row.economicAttributionRatio,
        pcfVerified: row.pcfVerified,
      }, stableLaneId);
      if (stableLaneId) existingLaneIds.add(stableLaneId);
      createdLanes += 1;
      const laneDir = resolveLaneDirection(
        createdLane,
        facilitiesByIdNow.get(fromFacilityId),
        facilitiesByIdNow.get(toFacilityId),
      );
      if (laneDir === "DOWNSTREAM") {
        createdOutboundLanes += 1;
      } else {
        createdInboundLanes += 1;
      }

      // Create Level-1 ESTIMATE / FRAMEWORK commercial Contract + ContractLine when onboarding row provides volume or spend
      if (payload.onboardingContracts) {
        const rawItem = item.raw as Record<string, unknown> | null;
        const matchingContract = payload.onboardingContracts.find(
          (c) =>
            c.rowNumber === item.rowNumber ||
            (rawItem && c.fromFacilityRef === rawItem.fromFacilityRef),
        );
        if (
          matchingContract &&
          ((matchingContract.annualVolume ?? 0) > 0 ||
            (matchingContract.annualSpendEur ?? 0) > 0)
        ) {
          try {
            const rawType = matchingContract.contractType?.toUpperCase();
            const contractType =
              rawType === "FRAMEWORK"
                ? "FRAMEWORK"
                : rawType === "SPOT_PO"
                  ? "SPOT_PO"
                  : "ESTIMATE";
            const startDate = new Date().toISOString().slice(0, 10);
            const endDate = matchingContract.contractEndDate || null;
            const currency =
              matchingContract.currency &&
              /^[A-Z]{3}$/.test(matchingContract.currency.toUpperCase())
                ? matchingContract.currency.toUpperCase()
                : "EUR";

            await workspaceRepo.createContractWithLinesAtomic(orgId, {
              contract: {
                supplierFacilityId: fromFacilityId,
                title: `${matchingContract.materialCategory} Supply Contract`,
                contractType,
                pricingModel: "FIXED",
                expiryBehavior: "HOLDOVER",
                confidence: contractType === "ESTIMATE" ? "ESTIMATED" : "CONTRACTED",
                startDate,
                endDate,
                noticePeriodDays: 0,
                nonRenewalNoticeGiven: false,
                incoterms: null,
                notes: `Imported from supplier onboarding row ${matchingContract.rowNumber}`,
              },
              lines: [
                {
                  laneId: createdLane.laneId,
                  committedVolume: matchingContract.annualVolume ?? null,
                  unit: matchingContract.volumeUnit,
                  committedSpend: matchingContract.annualSpendEur ?? null,
                  currency,
                  cadence: "PER_YEAR",
                  unitPrice: null,
                },
              ],
            });
          } catch {
            // Non-fatal fallback if optional contract metadata fails validation
          }
        }
      }
    } catch (err) {
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        message: err instanceof Error ? err.message : "Failed to create lane",
      });
    }
  }

  return BulkImportSummarySchema.parse({
    createdFacilities,
    createdLanes,
    errors,
    createdSuppliers,
    createdOwnSites,
    createdClients,
    createdInboundLanes,
    createdOutboundLanes,
    approximateLocationCount,
    autoCreatedDefaultSiteName,
  });
}

export function buildWorkspaceExportJson(
  organization: Organization,
  network: WorkspaceNetworkResponse,
): WorkspaceExportJson {
  return WorkspaceExportJsonSchema.parse({
    exportVersion: "1.0",
    exportedAt: new Date().toISOString(),
    organization: {
      orgId: organization.orgId,
      name: organization.name,
      countryCode: organization.countryCode,
      sector: organization.sector,
    },
    products: network.products,
    inputs: network.inputs,
    facilities: network.facilities,
    lanes: network.lanes,
  });
}

const EXPORT_CSV_HEADERS = [
  "recordType",
  "refKey",
  "name",
  "kind",
  "locationPrecision",
  "countryCode",
  "regionCode",
  "lat",
  "lng",
  "isOwnFacility",
  "relationshipRole",
  "sector",
  "esgBadges",
  "estimatedScope12Tco2e",
  "fromFacility",
  "toFacility",
  "fromFacilityId",
  "toFacilityId",
  "direction",
  "allocationSplitPct",
  "productId",
  "materialCategory",
  "transportMode",
  "volumeSharePct",
  "annualVolume",
  "volumeUnit",
  "annualSpendEur",
  "contractEndDate",
  "contractTerms",
  "leadTimeDays",
  "distanceKm",
  "estimatedLaneCo2e",
  "riskStatus",
  "riskReason",
  "safetyStockDays",
  "defectRatePct",
  "carryingCostPct",
  "unitLandedCostEur",
  "ordinaryFreightCostPerUnitEur",
  "customAnnualDisruptionProb",
  "customTtrDays",
  "productEmissionFactorTco2ePerUnit",
  "economicAttributionRatio",
  "pcfVerified",
] as const;

/**
 * Serializes ONLY the authenticated organization's visible facilities and lanes
 * to RFC-4180 CSV (round-trip compatible with POST /api/v1/workspace/import).
 */
export function serializeNetworkToCsv(
  network: WorkspaceNetworkResponse,
): string {
  const facilityNameById = new Map(
    network.facilities.map((f) => [f.facilityId, f.name]),
  );

  const lines: string[] = [EXPORT_CSV_HEADERS.join(",")];

  for (const fac of network.facilities) {
    const row: unknown[] = [
      "FACILITY",
      fac.facilityId,
      fac.name,
      fac.kind,
      fac.locationPrecision,
      fac.countryCode,
      fac.regionCode ?? "",
      fac.lat,
      fac.lng,
      fac.isOwnFacility,
      fac.relationshipRole ?? "",
      fac.sector ?? "",
      fac.esgBadges.join("|"),
      fac.estimatedScope12Tco2e ?? "",
    ];
    while (row.length < EXPORT_CSV_HEADERS.length) {
      row.push("");
    }
    lines.push(row.map(escapeCsvCell).join(","));
  }

  for (const lane of network.lanes) {
    lines.push(
      [
        "LANE",
        lane.laneId,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        facilityNameById.get(lane.fromFacilityId) ?? lane.fromFacilityId,
        facilityNameById.get(lane.toFacilityId) ?? lane.toFacilityId,
        lane.fromFacilityId,
        lane.toFacilityId,
        lane.direction ?? "",
        lane.allocationSplitPct ?? "",
        lane.productId ?? "",
        lane.materialCategory,
        lane.transportMode,
        lane.volumeSharePct,
        lane.annualVolume ?? "",
        lane.volumeUnit,
        lane.annualSpendEur ?? "",
        lane.contractEndDate ?? "",
        lane.contractTerms ?? "",
        lane.leadTimeDays ?? "",
        lane.distanceKm ?? "",
        lane.estimatedLaneCo2e ?? "",
        lane.riskStatus,
        lane.riskReason ?? "",
        lane.safetyStockDays ?? "",
        lane.defectRatePct ?? "",
        lane.carryingCostPct ?? "",
        lane.unitLandedCostEur ?? "",
        lane.ordinaryFreightCostPerUnitEur ?? "",
        lane.customAnnualDisruptionProb ?? "",
        lane.customTtrDays ?? "",
        lane.productEmissionFactorTco2ePerUnit ?? "",
        lane.economicAttributionRatio ?? "",
        lane.pcfVerified ?? "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  return `${lines.join("\n")}\n`;
}
