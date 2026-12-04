import { createHash, randomUUID } from "node:crypto";
import {
  BulkImportFacilityRowSchema,
  CreateProductInputSchema,
  CreateSupplyInputInputSchema,
  BulkImportLaneRowSchema,
  BulkImportSummarySchema,
  WorkspaceExportJsonSchema,
  isValidIsoCountryCode,
  resolveFacilityRole,
  resolveLaneDirection,
  type BulkImportError,
  type BulkImportLaneRow,
  type BulkImportSummary,
  type CreateFacilityInput,
  type CreateSupplyLaneInput,
  type Facility,
  type LaneDirection,
  type Organization,
  type SupplyLane,
  type UpdateFacilityInput,
  type UpdateSupplyLaneInput,
  type WorkspaceExportJson,
  type WorkspaceNetworkResponse,
} from "@kulgo/shared";
import {
  computeLaneMetrics,
  normalizeFacilityRoleAndOwn,
  resolveUpdatedFacilityRoleAndOwn,
  resolveUpdatedLaneMetrics,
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
    "ref_key",
    "lane_id",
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
    "helsinki-assemblies",
    "",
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
    "munich-assemblies",
    "",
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

function resolveImportedPartnerLocation(
  countryCode: string,
  rawLat: string | undefined,
  rawLng: string | undefined,
  rowNumber: number,
):
  | { ok: true; lat: number; lng: number; hasExactCoords: boolean }
  | { ok: false; error: BulkImportError } {
  const explicitLat = parseOptionalNumber(rawLat);
  const explicitLng = parseOptionalNumber(rawLng);
  const hasLat = explicitLat !== undefined;
  const hasLng = explicitLng !== undefined;

  if (hasLat !== hasLng) {
    return {
      ok: false,
      error: {
        row: rowNumber,
        entity: "FACILITY",
        field: hasLat ? "lng" : "lat",
        message: `Both lat and lng coordinates must be provided together for "${countryCode}".`,
      },
    };
  }

  if (hasLat && hasLng) {
    if (!Number.isFinite(explicitLat) || explicitLat < -90 || explicitLat > 90) {
      return {
        ok: false,
        error: {
          row: rowNumber,
          entity: "FACILITY",
          field: "lat",
          message: `Invalid lat "${rawLat}". Expected a finite number between -90 and 90.`,
        },
      };
    }
    if (!Number.isFinite(explicitLng) || explicitLng < -180 || explicitLng > 180) {
      return {
        ok: false,
        error: {
          row: rowNumber,
          entity: "FACILITY",
          field: "lng",
          message: `Invalid lng "${rawLng}". Expected a finite number between -180 and 180.`,
        },
      };
    }
    return {
      ok: true,
      lat: explicitLat,
      lng: explicitLng,
      hasExactCoords: true,
    };
  }

  const centroid = IMPORT_COUNTRY_CENTROIDS[countryCode];
  if (!centroid) {
    return {
      ok: false,
      error: {
        row: rowNumber,
        entity: "FACILITY",
        field: "lat",
        message: `No default country centroid is available for "${countryCode}". Provide valid lat and lng coordinates for this row.`,
      },
    };
  }

  return {
    ok: true,
    lat: centroid[0],
    lng: centroid[1],
    hasExactCoords: false,
  };
}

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

type ImportLaneItem = {
  rowNumber: number;
  raw: unknown;
  ownedEndpoint?: "from" | "to";
};

type ImportFacilityItem = {
  rowNumber: number;
  raw: unknown;
  hasExactCoordinates?: boolean;
  usesCountryCentroid?: boolean;
};

export interface ParsedCsvPayload {
  facilities: ImportFacilityItem[];
  lanes: Array<ImportLaneItem>;
  products: Array<{ rowNumber: number; raw: unknown }>;
  inputs: Array<{ rowNumber: number; raw: unknown }>;
  errors: BulkImportError[];
  outreachHints: SupplierOutreachHint[];
  onboardingContracts?: OnboardingContractItem[];
}

function spreadsheetProductFields(record: Record<string, string>) {
  return {
    productId: record.productid || undefined,
    productRef: record.productref || undefined,
    productSku: record.productsku || undefined,
    productName: record.productname || undefined,
  };
}

function spreadsheetLaneIdentity(record: Record<string, string>) {
  const refKey = record.refkey || "";
  const isUuid = UUID_RE.test(refKey);
  return {
    laneId: record.laneid || (isUuid ? refKey : undefined),
    refKey: refKey && !isUuid ? refKey : undefined,
  };
}

export function parseBulkImportCsv(csvText: string): ParsedCsvPayload {
  return parseBulkImportMatrix(parseCsvRecords(csvText));
}

export function parseBulkImportMatrix(matrix: string[][]): ParsedCsvPayload {
  if (matrix.length < 2) {
    return {
      facilities: [],
      lanes: [],
      products: [],
      inputs: [],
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
  const facilities: ImportFacilityItem[] = [];
  const lanes: ImportLaneItem[] = [];
  const products: ParsedCsvPayload["products"] = [];
  const inputs: ParsedCsvPayload["inputs"] = [];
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

      const countryCode = (record.countrycode || "").toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode) || !isValidIsoCountryCode(countryCode)) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "country_code",
          message: `Unsupported or invalid country_code "${record.countrycode ?? ""}". Expected a valid 2-letter ISO country code.`,
        });
        continue;
      }

      const resolvedCoords = resolveImportedPartnerLocation(
        countryCode,
        record.lat,
        record.lng,
        rowNumber,
      );
      if (resolvedCoords.ok === false) {
        errors.push(resolvedCoords.error);
        continue;
      }
      const { lat, lng, hasExactCoords } = resolvedCoords;
      const refKey = `sup-row-${rowNumber}`;

      facilities.push({
        rowNumber,
        usesCountryCentroid: !hasExactCoords,
        raw: {
          refKey,
          name: supplierName,
          kind: "FACTORY",
          locationPrecision: hasExactCoords ? "SITE_VERIFIED" : "HQ_ESTIMATED",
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
          ownedEndpoint: "to",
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

      const countryCode = (record.countrycode || "").toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode) || !isValidIsoCountryCode(countryCode)) {
        errors.push({
          row: rowNumber,
          entity: "FACILITY",
          field: "country_code",
          message: `Unsupported or invalid country_code "${record.countrycode ?? ""}". Expected a valid 2-letter ISO country code.`,
        });
        continue;
      }

      const resolvedCoords = resolveImportedPartnerLocation(
        countryCode,
        record.lat,
        record.lng,
        rowNumber,
      );
      if (resolvedCoords.ok === false) {
        errors.push(resolvedCoords.error);
        continue;
      }
      const { lat, lng, hasExactCoords } = resolvedCoords;
      const refKey = `cli-row-${rowNumber}`;

      facilities.push({
        rowNumber,
        usesCountryCentroid: !hasExactCoords,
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
      lanes.push({
        rowNumber,
        ownedEndpoint: "from",
        raw: {
          ...spreadsheetLaneIdentity(record),
          fromFacilityRef: fromSiteRef,
          toFacilityRef: refKey,
          direction: "DOWNSTREAM",
          ...spreadsheetProductFields(record),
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

    if (inferredType === "PRODUCT") {
      products.push({
        rowNumber,
        raw: {
          productId: record.productid || record.refkey,
          name: record.name,
          sku: record.sku || null,
          description: record.description || null,
          annualRevenueEur: record.annualrevenueeur ? Number(record.annualrevenueeur) : null,
          grossMarginPct: record.grossmarginpct ? Number(record.grossmarginpct) : null,
        },
      });
    } else if (inferredType === "INPUT") {
      const pcfVerified = parseOptionalBoolean(record.pcfverified);
      let unitConversionFactors: unknown;
      if (record.unitconversionfactors) {
        try {
          unitConversionFactors = JSON.parse(record.unitconversionfactors);
        } catch {
          errors.push({
            row: rowNumber,
            entity: "INPUT",
            field: "unitConversionFactors",
            message: "Expected unit conversion factors as a JSON object.",
          });
          continue;
        }
      }
      inputs.push({
        rowNumber,
        raw: {
          inputId: record.inputid || record.refkey,
          productId: record.productid || null,
          name: record.name,
          category: record.category || record.materialcategory,
          unit: (record.unit || record.volumeunit || "TONNES").toUpperCase(),
          baseUnit: record.baseunit?.toUpperCase() || undefined,
          unitFamily: record.unitfamily?.toUpperCase() || undefined,
          unitConversionFactors,
          totalAnnualDemand: parseOptionalNumber(record.totalannualdemand),
          materialCriticality: parseOptionalNumber(record.materialcriticality),
          cnCode: record.cncode || undefined,
          materialArchetype: record.materialarchetype?.toUpperCase() || undefined,
          unitMassKg: parseOptionalNumber(record.unitmasskg),
          productEmissionFactorTco2ePerUnit: parseOptionalNumber(record.productemissionfactortco2eperunit),
          pcfVerified: pcfVerified.error ? record.pcfverified : pcfVerified.value,
        },
      });
    } else if (inferredType === "FACILITY") {
      const ownFlag = parseOptionalBoolean(record.isownfacility);
      const rawFac: Record<string, unknown> = {
        refKey: record.refkey || undefined,
        name: record.name,
        countryCode: record.countrycode,
        lat: parseOptionalNumber(record.lat),
        lng: parseOptionalNumber(record.lng),
      };
      if (record.kind) {
        rawFac.kind = record.kind.toUpperCase();
      }
      if (record.locationprecision) {
        rawFac.locationPrecision = record.locationprecision.toUpperCase();
      }
      // Imported partner locations can use a centroid when no coordinates are supplied.
      const centroid = IMPORT_COUNTRY_CENTROIDS[(record.countrycode || "").toUpperCase()];
      if (
        centroid && !record.lat && !record.lng &&
        (!record.locationprecision || record.locationprecision.toUpperCase() === "HQ_ESTIMATED") &&
        ownFlag.value !== true && (record.relationshiprole || "").toUpperCase() !== "OWN" &&
        (record.kind || "").toUpperCase() !== "HQ"
      ) {
        [rawFac.lat, rawFac.lng] = centroid;
        rawFac.locationPrecision = "HQ_ESTIMATED";
      }
      if (headers.includes("regioncode")) {
        rawFac.regionCode = record.regioncode || null;
      }
      if (ownFlag.error || ownFlag.value !== undefined) {
        rawFac.isOwnFacility = ownFlag.error ? record.isownfacility : ownFlag.value;
      }
      if (record.relationshiprole) {
        rawFac.relationshipRole = record.relationshiprole.toUpperCase();
      }
      if (headers.includes("sector")) {
        rawFac.sector = record.sector || null;
      }
      const parsedBadges = parseBadgeList(record.esgbadges);
      if (parsedBadges !== undefined) {
        rawFac.esgBadges = parsedBadges;
      }
      if (headers.includes("estimatedscope12tco2e")) {
        rawFac.estimatedScope12Tco2e =
          parseOptionalNumber(record.estimatedscope12tco2e) ?? null;
      }
      if (headers.includes("registrycode")) {
        rawFac.registryCode = record.registrycode || null;
      }

      facilities.push({
        rowNumber,
        raw: rawFac,
        hasExactCoordinates: Boolean(record.lat && record.lng),
      });
    } else if (inferredType === "LANE") {
      const fromRef =
        record.fromfacilityref || record.fromfacility || undefined;
      const toRef = record.tofacilityref || record.tofacility || undefined;
      const pcfVerified = parseOptionalBoolean(record.pcfverified);
      const rawLane: Record<string, unknown> = {
        ...spreadsheetLaneIdentity(record),
        fromFacilityId: record.fromfacilityid || undefined,
        toFacilityId: record.tofacilityid || undefined,
        fromFacilityRef: fromRef,
        toFacilityRef: toRef,
        materialCategory: record.materialcategory,
        ...spreadsheetProductFields(record),
      };
      if (record.direction) {
        rawLane.direction = record.direction.toUpperCase();
      }
      if (headers.includes("allocationsplitpct")) {
        rawLane.allocationSplitPct =
          parseOptionalNumber(record.allocationsplitpct) ?? null;
      }
      if (headers.includes("inputid")) {
        rawLane.inputId = record.inputid || null;
      }
      if (record.transportmode) {
        rawLane.transportMode = record.transportmode.toUpperCase();
      }
      const parsedVolumeShare = parseOptionalNumber(record.volumesharepct);
      if (parsedVolumeShare !== undefined) {
        rawLane.volumeSharePct = parsedVolumeShare;
      }
      if (headers.includes("annualvolume")) {
        rawLane.annualVolume = parseOptionalNumber(record.annualvolume) ?? null;
      }
      if (record.volumeunit) {
        rawLane.volumeUnit = record.volumeunit.toUpperCase();
      }
      if (headers.includes("annualspendeur")) {
        rawLane.annualSpendEur =
          parseOptionalNumber(record.annualspendeur) ?? null;
      }
      if (headers.includes("contractenddate")) {
        rawLane.contractEndDate = normalizeSpreadsheetDate(
          record.contractenddate,
        );
      }
      if (headers.includes("contractterms")) {
        rawLane.contractTerms = record.contractterms || null;
      }
      if (headers.includes("leadtimedays")) {
        rawLane.leadTimeDays = parseOptionalNumber(record.leadtimedays) ?? null;
      }
      const safetyStockDays = parseOptionalNumber(record.safetystockdays);
      if (safetyStockDays !== undefined) {
        rawLane.safetyStockDays = safetyStockDays;
      }
      const defectRatePct = parseOptionalNumber(record.defectratepct);
      if (defectRatePct !== undefined) {
        rawLane.defectRatePct = defectRatePct;
      }
      const carryingCostPct = parseOptionalNumber(record.carryingcostpct);
      if (carryingCostPct !== undefined) {
        rawLane.carryingCostPct = carryingCostPct;
      }
      const unitLandedCostEur = parseOptionalNumber(record.unitlandedcosteur);
      if (unitLandedCostEur !== undefined) {
        rawLane.unitLandedCostEur = unitLandedCostEur;
      }
      const ordinaryFreightCostPerUnitEur = parseOptionalNumber(
        record.ordinaryfreightcostperuniteur,
      );
      if (ordinaryFreightCostPerUnitEur !== undefined) {
        rawLane.ordinaryFreightCostPerUnitEur = ordinaryFreightCostPerUnitEur;
      }
      const customAnnualDisruptionProb = parseOptionalNumber(
        record.customannualdisruptionprob,
      );
      if (customAnnualDisruptionProb !== undefined) {
        rawLane.customAnnualDisruptionProb = customAnnualDisruptionProb;
      }
      const customTtrDays = parseOptionalNumber(record.customttrdays);
      if (customTtrDays !== undefined) {
        rawLane.customTtrDays = customTtrDays;
      }
      const productEmissionFactorTco2ePerUnit = parseOptionalNumber(
        record.productemissionfactortco2eperunit,
      );
      if (productEmissionFactorTco2ePerUnit !== undefined) {
        rawLane.productEmissionFactorTco2ePerUnit =
          productEmissionFactorTco2ePerUnit;
      }
      const economicAttributionRatio = parseOptionalNumber(
        record.economicattributionratio,
      );
      if (economicAttributionRatio !== undefined) {
        rawLane.economicAttributionRatio = economicAttributionRatio;
      }
      if (pcfVerified.error || pcfVerified.value !== undefined) {
        rawLane.pcfVerified = pcfVerified.error ? record.pcfverified : pcfVerified.value;
      }
      if (headers.includes("distancekm")) {
        rawLane.distanceKm = parseOptionalNumber(record.distancekm) ?? null;
      }
      if (headers.includes("estimatedlaneco2e")) {
        rawLane.estimatedLaneCo2e =
          parseOptionalNumber(record.estimatedlaneco2e) ?? null;
      }
      if (record.riskstatus) {
        rawLane.riskStatus = record.riskstatus.toUpperCase();
      }
      if (headers.includes("riskreason")) {
        rawLane.riskReason = record.riskreason || null;
      }

      lanes.push({
        rowNumber,
        raw: rawLane,
      });
    } else {
      errors.push({
        row: rowNumber,
        entity: "ROW",
        field: "recordType",
        message: `Unsupported or missing recordType "${explicitType || "(empty)"}". Expected FACILITY, LANE, PRODUCT, or INPUT.`,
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

  return { facilities, lanes, products, inputs, errors, outreachHints, onboardingContracts };
}

function facilityDedupeKey(input: {
  name: string;
  kind: string;
  countryCode: string;
}): string {
  return `${input.name.trim().toLowerCase()}|${input.kind.toUpperCase()}|${input.countryCode.trim().toUpperCase()}`;
}

export function normalizeLaneMaterialKey(materialCategory: string): string {
  return materialCategory.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Deterministic natural composite key for a physical supply lane when no
 * explicit laneId or external refKey is supplied.
 *
 * Preserves genuinely distinct lanes sharing the same origin and destination
 * endpoints by including resolved direction, linked BOM input and product IDs, normalized
 * materialCategory, and transportMode.
 */
export function laneNaturalKey(input: {
  fromFacilityId: string;
  toFacilityId: string;
  direction: LaneDirection;
  inputId: string | null;
  productId?: string | null;
  materialCategory: string;
  transportMode: string;
}): string {
  return [
    input.fromFacilityId,
    input.toFacilityId,
    input.direction,
    input.inputId ?? "",
    input.productId ?? "",
    normalizeLaneMaterialKey(input.materialCategory),
    input.transportMode.trim().toUpperCase(),
  ].join("|");
}

function valuesEqual(a: unknown, b: unknown, epsilon = 1e-6): boolean {
  const normA = a === undefined ? null : a;
  const normB = b === undefined ? null : b;
  if (normA === normB) return true;
  if (typeof normA === "number" && typeof normB === "number") {
    return Math.abs(normA - normB) <= epsilon;
  }
  if (Array.isArray(normA) && Array.isArray(normB)) {
    if (normA.length !== normB.length) return false;
    return normA.every((item, idx) => item === normB[idx]);
  }
  return false;
}

function buildFacilityUpdatePatch(
  existing: Facility,
  incoming: CreateFacilityInput,
  raw: Record<string, unknown>,
  usesCountryCentroid: boolean | undefined,
): UpdateFacilityInput {
  const patch: UpdateFacilityInput = {};
  if (raw.name !== undefined && incoming.name.trim() !== existing.name.trim()) {
    patch.name = incoming.name;
  }
  if (raw.kind !== undefined && incoming.kind !== existing.kind) {
    patch.kind = incoming.kind;
  }
  if (!usesCountryCentroid) {
    if (
      raw.locationPrecision !== undefined &&
      incoming.locationPrecision !== existing.locationPrecision
    ) {
      patch.locationPrecision = incoming.locationPrecision;
    }
    if (raw.lat !== undefined && !valuesEqual(incoming.lat, existing.lat)) {
      patch.lat = incoming.lat;
    }
    if (raw.lng !== undefined && !valuesEqual(incoming.lng, existing.lng)) {
      patch.lng = incoming.lng;
    }
  }
  if (
    raw.countryCode !== undefined &&
    incoming.countryCode !== existing.countryCode
  ) {
    patch.countryCode = incoming.countryCode;
  }
  if (
    raw.regionCode !== undefined &&
    !valuesEqual(incoming.regionCode ?? null, existing.regionCode ?? null)
  ) {
    patch.regionCode = incoming.regionCode ?? null;
  }
  if (
    raw.isOwnFacility !== undefined &&
    incoming.isOwnFacility !== existing.isOwnFacility
  ) {
    patch.isOwnFacility = incoming.isOwnFacility;
  }
  if (
    raw.relationshipRole !== undefined &&
    resolveFacilityRole(incoming) !== resolveFacilityRole(existing)
  ) {
    patch.relationshipRole = incoming.relationshipRole;
  }
  if (
    raw.sector !== undefined &&
    !valuesEqual(incoming.sector ?? null, existing.sector ?? null)
  ) {
    patch.sector = incoming.sector ?? null;
  }
  if (
    raw.esgBadges !== undefined &&
    !valuesEqual(incoming.esgBadges ?? [], existing.esgBadges ?? [])
  ) {
    patch.esgBadges = incoming.esgBadges;
  }
  if (
    raw.estimatedScope12Tco2e !== undefined &&
    !valuesEqual(
      incoming.estimatedScope12Tco2e ?? null,
      existing.estimatedScope12Tco2e ?? null,
    )
  ) {
    patch.estimatedScope12Tco2e = incoming.estimatedScope12Tco2e ?? null;
  }
  if (
    raw.defaultCarryingCostPct !== undefined &&
    !valuesEqual(
      incoming.defaultCarryingCostPct ?? null,
      existing.defaultCarryingCostPct ?? null,
    )
  ) {
    patch.defaultCarryingCostPct = incoming.defaultCarryingCostPct ?? null;
  }
  if (
    raw.annualElectricityMwh !== undefined &&
    !valuesEqual(
      incoming.annualElectricityMwh ?? null,
      existing.annualElectricityMwh ?? null,
    )
  ) {
    patch.annualElectricityMwh = incoming.annualElectricityMwh ?? null;
  }
  if (
    raw.renewableElectricityPct !== undefined &&
    !valuesEqual(
      incoming.renewableElectricityPct ?? null,
      existing.renewableElectricityPct ?? null,
    )
  ) {
    patch.renewableElectricityPct = incoming.renewableElectricityPct ?? null;
  }
  if (
    raw.renewableInstrumentsVerified !== undefined &&
    !valuesEqual(
      incoming.renewableInstrumentsVerified ?? false,
      existing.renewableInstrumentsVerified ?? false,
    )
  ) {
    patch.renewableInstrumentsVerified = incoming.renewableInstrumentsVerified;
  }
  if (
    raw.annualRevenueEur !== undefined &&
    !valuesEqual(
      incoming.annualRevenueEur ?? null,
      existing.annualRevenueEur ?? null,
    )
  ) {
    patch.annualRevenueEur = incoming.annualRevenueEur ?? null;
  }
  if (
    raw.registryCode !== undefined &&
    !valuesEqual(incoming.registryCode ?? null, existing.registryCode ?? null)
  ) {
    patch.registryCode = incoming.registryCode ?? null;
  }
  return patch;
}

function buildLaneUpdatePatch(
  existing: SupplyLane,
  incoming: CreateSupplyLaneInput,
  raw: Record<string, unknown>,
  resolvedDirection: LaneDirection,
  existingDirection: LaneDirection,
): UpdateSupplyLaneInput {
  const patch: UpdateSupplyLaneInput = {};
  if (incoming.fromFacilityId !== existing.fromFacilityId) {
    patch.fromFacilityId = incoming.fromFacilityId;
  }
  if (incoming.toFacilityId !== existing.toFacilityId) {
    patch.toFacilityId = incoming.toFacilityId;
  }
  if (
    patch.fromFacilityId !== undefined ||
    patch.toFacilityId !== undefined ||
    (raw.direction !== undefined && resolvedDirection !== existingDirection)
  ) {
    patch.direction = resolvedDirection;
  }
  if (
    raw.allocationSplitPct !== undefined &&
    !valuesEqual(
      incoming.allocationSplitPct ?? null,
      existing.allocationSplitPct ?? null,
    )
  ) {
    patch.allocationSplitPct = incoming.allocationSplitPct ?? null;
  }
  if (
    raw.inputId !== undefined &&
    !valuesEqual(incoming.inputId ?? null, existing.inputId ?? null)
  ) {
    patch.inputId = incoming.inputId ?? null;
  }
  if (
    (raw.productId !== undefined || raw.productRef !== undefined ||
      raw.productSku !== undefined || raw.productName !== undefined) &&
    (incoming.productId ?? null) !== (existing.productId ?? null)
  ) {
    patch.productId = incoming.productId ?? null;
  }
  if (
    incoming.materialCategory.trim() !== existing.materialCategory.trim()
  ) {
    patch.materialCategory = incoming.materialCategory;
  }
  if (
    raw.transportMode !== undefined &&
    incoming.transportMode !== existing.transportMode
  ) {
    patch.transportMode = incoming.transportMode;
  }
  if (
    raw.volumeSharePct !== undefined &&
    !valuesEqual(incoming.volumeSharePct, existing.volumeSharePct)
  ) {
    patch.volumeSharePct = incoming.volumeSharePct;
  }
  if (
    raw.annualVolume !== undefined &&
    !valuesEqual(incoming.annualVolume ?? null, existing.annualVolume ?? null)
  ) {
    patch.annualVolume = incoming.annualVolume ?? null;
  }
  if (
    raw.volumeUnit !== undefined &&
    incoming.volumeUnit !== existing.volumeUnit
  ) {
    patch.volumeUnit = incoming.volumeUnit;
  }
  if (
    raw.annualSpendEur !== undefined &&
    !valuesEqual(
      incoming.annualSpendEur ?? null,
      existing.annualSpendEur ?? null,
    )
  ) {
    patch.annualSpendEur = incoming.annualSpendEur ?? null;
  }
  if (
    raw.contractEndDate !== undefined &&
    !valuesEqual(
      incoming.contractEndDate ?? null,
      existing.contractEndDate ?? null,
    )
  ) {
    patch.contractEndDate = incoming.contractEndDate ?? null;
  }
  if (
    raw.contractTerms !== undefined &&
    !valuesEqual(incoming.contractTerms ?? null, existing.contractTerms ?? null)
  ) {
    patch.contractTerms = incoming.contractTerms ?? null;
  }
  if (
    raw.leadTimeDays !== undefined &&
    !valuesEqual(incoming.leadTimeDays ?? null, existing.leadTimeDays ?? null)
  ) {
    patch.leadTimeDays = incoming.leadTimeDays ?? null;
  }
  // Auto-computed distanceKm and estimatedLaneCo2e: only override when incoming row supplies a non-null explicit value
  if (
    raw.distanceKm !== undefined &&
    incoming.distanceKm !== null &&
    incoming.distanceKm !== undefined &&
    !valuesEqual(incoming.distanceKm, existing.distanceKm ?? null)
  ) {
    patch.distanceKm = incoming.distanceKm;
  }
  if (
    raw.estimatedLaneCo2e !== undefined &&
    incoming.estimatedLaneCo2e !== null &&
    incoming.estimatedLaneCo2e !== undefined &&
    !valuesEqual(incoming.estimatedLaneCo2e, existing.estimatedLaneCo2e ?? null)
  ) {
    patch.estimatedLaneCo2e = incoming.estimatedLaneCo2e;
  }
  if (
    raw.riskStatus !== undefined &&
    incoming.riskStatus !== existing.riskStatus
  ) {
    patch.riskStatus = incoming.riskStatus;
  }
  if (
    raw.riskReason !== undefined &&
    !valuesEqual(incoming.riskReason ?? null, existing.riskReason ?? null)
  ) {
    patch.riskReason = incoming.riskReason ?? null;
  }
  if (
    raw.safetyStockDays !== undefined &&
    !valuesEqual(
      incoming.safetyStockDays ?? null,
      existing.safetyStockDays ?? null,
    )
  ) {
    patch.safetyStockDays = incoming.safetyStockDays ?? null;
  }
  if (
    raw.defectRatePct !== undefined &&
    !valuesEqual(incoming.defectRatePct ?? null, existing.defectRatePct ?? null)
  ) {
    patch.defectRatePct = incoming.defectRatePct ?? null;
  }
  if (
    raw.carryingCostPct !== undefined &&
    !valuesEqual(
      incoming.carryingCostPct ?? null,
      existing.carryingCostPct ?? null,
    )
  ) {
    patch.carryingCostPct = incoming.carryingCostPct ?? null;
  }
  if (
    raw.unitLandedCostEur !== undefined &&
    !valuesEqual(
      incoming.unitLandedCostEur ?? null,
      existing.unitLandedCostEur ?? null,
    )
  ) {
    patch.unitLandedCostEur = incoming.unitLandedCostEur ?? null;
  }
  if (
    raw.ordinaryFreightCostPerUnitEur !== undefined &&
    !valuesEqual(
      incoming.ordinaryFreightCostPerUnitEur ?? null,
      existing.ordinaryFreightCostPerUnitEur ?? null,
    )
  ) {
    patch.ordinaryFreightCostPerUnitEur =
      incoming.ordinaryFreightCostPerUnitEur ?? null;
  }
  if (
    raw.customAnnualDisruptionProb !== undefined &&
    !valuesEqual(
      incoming.customAnnualDisruptionProb ?? null,
      existing.customAnnualDisruptionProb ?? null,
    )
  ) {
    patch.customAnnualDisruptionProb =
      incoming.customAnnualDisruptionProb ?? null;
  }
  if (
    raw.customTtrDays !== undefined &&
    !valuesEqual(incoming.customTtrDays ?? null, existing.customTtrDays ?? null)
  ) {
    patch.customTtrDays = incoming.customTtrDays ?? null;
  }
  if (
    raw.productEmissionFactorTco2ePerUnit !== undefined &&
    !valuesEqual(
      incoming.productEmissionFactorTco2ePerUnit ?? null,
      existing.productEmissionFactorTco2ePerUnit ?? null,
    )
  ) {
    patch.productEmissionFactorTco2ePerUnit =
      incoming.productEmissionFactorTco2ePerUnit ?? null;
  }
  if (
    raw.pcfVerified !== undefined &&
    !valuesEqual(incoming.pcfVerified ?? false, existing.pcfVerified ?? false)
  ) {
    patch.pcfVerified = incoming.pcfVerified;
  }
  if (
    raw.economicAttributionRatio !== undefined &&
    !valuesEqual(
      incoming.economicAttributionRatio ?? null,
      existing.economicAttributionRatio ?? null,
    )
  ) {
    patch.economicAttributionRatio = incoming.economicAttributionRatio ?? null;
  }
  return patch;
}

type BulkImportPayload = {
  facilities: ImportFacilityItem[];
  lanes: ImportLaneItem[];
  initialErrors?: BulkImportError[];
  products?: Array<{ rowNumber: number; raw: unknown }>;
  inputs?: Array<{ rowNumber: number; raw: unknown }>;
  orgDefaults?: { name?: string; countryCode?: string };
  onboardingContracts?: OnboardingContractItem[];
  dryRun?: boolean;
  allowDefaultOwnedSite?: boolean;
  defaultOwnedSiteId?: string;
};

export class OwnedSiteImportError extends WorkspaceValidationError {
  constructor(
    message: string,
    readonly reason: "CONFIRM_HQ" | "SELECT_SITE" | "INVALID_SITE",
  ) {
    super(message);
  }
}

// Hold the guard across the snapshot and writes within this repository instance.
const importQueues = new WeakMap<WorkspaceRepository, Map<string, Promise<BulkImportSummary>>>();

export async function executeBulkImport(
  workspaceRepo: WorkspaceRepository,
  orgId: string,
  payload: BulkImportPayload,
): Promise<BulkImportSummary> {
  let queue = importQueues.get(workspaceRepo);
  if (!queue) {
    queue = new Map();
    importQueues.set(workspaceRepo, queue);
  }
  const previous = queue.get(orgId);
  const run = (async () => {
    await previous?.catch(() => undefined);
    return executeBulkImportUnlocked(workspaceRepo, orgId, payload);
  })();
  queue.set(orgId, run);
  try {
    return await run;
  } finally {
    if (queue.get(orgId) === run) queue.delete(orgId);
  }
}

async function executeBulkImportUnlocked(
  workspaceRepo: WorkspaceRepository,
  orgId: string,
  payload: BulkImportPayload,
): Promise<BulkImportSummary> {
  const dryRun = Boolean(payload.dryRun);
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

  // Load org's existing facilities strictly scoped to orgId so lanes can reference
  // either newly imported facilities (by refKey, facilityId, or name) or existing org facilities.
  const existingFacilities = await workspaceRepo.listFacilities(orgId);
  const persistedFacilityIds = new Set(existingFacilities.map((f) => f.facilityId));
  const facilitiesById = new Map<string, Facility>();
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
      refToFacilityId.set(refKey.toLowerCase(), facilityId);
    }
  };

  for (const fac of existingFacilities) {
    facilitiesById.set(fac.facilityId, fac);
    registerFacilityRef(fac.facilityId, fac.name);
    const key = facilityDedupeKey(fac);
    existingByDedupeKey.set(key, [...(existingByDedupeKey.get(key) ?? []), fac.facilityId]);
  }

  const isPrimarySite = (value: unknown) =>
    typeof value === "string" && value.trim() === "__OWN_PRIMARY__";
  const needsOwnPrimary = payload.lanes.some(({ raw }) => {
    const row = raw as Record<string, unknown> | null;
    return [row?.fromFacilityId ?? row?.fromFacilityRef, row?.toFacilityId ?? row?.toFacilityRef].some(isPrimarySite);
  });
  const requiresOwnedSite = needsOwnPrimary ||
    Boolean(payload.defaultOwnedSiteId) || payload.lanes.some((item) => item.ownedEndpoint);

  const facilityWrites: Array<() => Promise<void>> = [];
  const incomingAliases = new Map<string, { dedupeKey: string; sourceId?: string }>();

  let createdFacilities = 0;
  let createdSuppliers = 0;
  let createdOwnSites = 0;
  let createdClients = 0;
  let approximateLocationCount = 0;
  let autoCreatedDefaultSiteName: string | null = null;
  let updatedFacilities = 0;
  let skippedFacilities = 0;
  for (const item of payload.facilities) {
    const rawObj =
      item.raw && typeof item.raw === "object"
        ? (item.raw as Record<string, unknown>)
        : {};
    const parsed = BulkImportFacilityRowSchema.safeParse(item.raw);
    const declaresOwn = String(rawObj.relationshipRole ?? "").toUpperCase() === "OWN" ||
      rawObj.isOwnFacility === true;
    const malformedOwnFlag = rawObj.isOwnFacility !== undefined &&
      typeof rawObj.isOwnFacility !== "boolean";
    if ((requiresOwnedSite && malformedOwnFlag) || (declaresOwn && (
      !parsed.success ||
      (rawObj.relationshipRole !== undefined && rawObj.isOwnFacility !== undefined &&
        (rawObj.relationshipRole === "OWN") !== rawObj.isOwnFacility)
    ))) {
      throw new OwnedSiteImportError(
        `Invalid owned site on row ${item.rowNumber}. Check the ownership fields and provide valid coordinates before importing.`,
        "INVALID_SITE",
      );
    }
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      errors.push({
        row: item.rowNumber,
        entity: "FACILITY",
        field: firstIssue?.path.join(".") || undefined,
        message: typeof rawObj.isOwnFacility === "string" && firstIssue?.path[0] === "isOwnFacility"
          ? (parseOptionalBoolean(rawObj.isOwnFacility).error ?? firstIssue.message)
          : (firstIssue?.message ?? "Invalid facility row"),
      });
      continue;
    }

    const { refKey, facilityId: exportedId, ...createInput } = parsed.data;
    const dedupeKey = facilityDedupeKey(createInput);
    const sourceId = (exportedId ?? (refKey && UUID_RE.test(refKey) ? refKey : undefined))?.toLowerCase();
    const stableId = sourceId ? importedEntityId(orgId, "facility", sourceId) : undefined;
    if (refKey && !UUID_RE.test(refKey)) {
      const key = refKey.toLowerCase();
      const prior = incomingAliases.get(key);
      if (prior && (prior.dedupeKey !== dedupeKey || prior.sourceId !== sourceId)) {
        throw new WorkspaceValidationError(
          `Facility reference "${refKey}" on row ${item.rowNumber} identifies multiple facilities. Give each facility a unique reference.`,
        );
      }
      incomingAliases.set(key, { dedupeKey, sourceId });
    }
    const namedMatches = existingByDedupeKey.get(dedupeKey) ?? [];
    const explicitMatch = refKey ? refToFacilityId.get(refKey.toLowerCase()) : undefined;
    if (!sourceId && !explicitMatch && namedMatches.length > 1) {
      if (declaresOwn) {
        throw new OwnedSiteImportError(
          `Owned site on row ${item.rowNumber} matches multiple facilities. Provide its facility ID.`,
          "INVALID_SITE",
        );
      }
      errors.push({ row: item.rowNumber, entity: "FACILITY", field: "name", message: "Multiple facilities match this name, kind, and country; provide an explicit facility ID" });
      continue;
    }
    const existingMatchId = sourceId
      ? refToFacilityId.get(sourceId) ?? (stableId ? refToFacilityId.get(stableId) : undefined)
      : explicitMatch ?? namedMatches[0];

    if (existingMatchId) {
      const existingFac = facilitiesById.get(existingMatchId);
      if (existingFac) {
        const patch = buildFacilityUpdatePatch(existingFac, createInput, rawObj, item.usesCountryCentroid);
        if (Object.keys(patch).length > 0) {
          const updated = {
            ...existingFac,
            ...patch,
            ...resolveUpdatedFacilityRoleAndOwn(existingFac, patch, patch.kind ?? existingFac.kind),
          };
          facilitiesById.set(existingMatchId, updated);
          updatedFacilities += 1;
          facilityWrites.push(async () => {
            try {
              const saved = await workspaceRepo.updateFacility(orgId, existingMatchId, patch);
              if (!saved) throw new Error("Facility no longer exists");
            } catch (err) {
              if (resolveFacilityRole(updated) === "OWN" || resolveFacilityRole(existingFac) === "OWN") {
                throw new WorkspaceValidationError(`Could not update owned site on row ${item.rowNumber}.`);
              }
              facilitiesById.set(existingMatchId, existingFac);
              updatedFacilities -= 1;
              errors.push({
                row: item.rowNumber,
                entity: "FACILITY",
                message: err instanceof Error ? err.message : "Failed to update facility",
              });
            }
          });
        } else {
          skippedFacilities += 1;
        }
      } else {
        skippedFacilities += 1;
      }
      registerFacilityRef(existingMatchId, createInput.name, refKey);
      if (exportedId) refToFacilityId.set(exportedId.toLowerCase(), existingMatchId);
      continue;
    }

    if (item.hasExactCoordinates && rawObj.locationPrecision === undefined) {
      createInput.locationPrecision = "SITE_VERIFIED";
    }
    const created: Facility = {
      facilityId: stableId ?? randomUUID(),
      ownerOrgId: orgId,
      name: createInput.name,
      kind: createInput.kind,
      locationPrecision: createInput.locationPrecision,
      countryCode: createInput.countryCode,
      regionCode: createInput.regionCode ?? null,
      lat: createInput.lat,
      lng: createInput.lng,
      ...normalizeFacilityRoleAndOwn(createInput),
      isPartnerVerified: false,
      sector: createInput.sector ?? null,
      esgBadges: createInput.esgBadges ?? [],
      estimatedScope12Tco2e: createInput.estimatedScope12Tco2e ?? null,
      defaultCarryingCostPct: createInput.defaultCarryingCostPct ?? null,
      annualElectricityMwh: createInput.annualElectricityMwh ?? null,
      renewableElectricityPct: createInput.renewableElectricityPct ?? null,
      renewableInstrumentsVerified:
        createInput.renewableInstrumentsVerified ?? false,
      annualRevenueEur: createInput.annualRevenueEur ?? null,
      registryCode: createInput.registryCode ?? null,
    };
    const facRole = resolveFacilityRole(created);
    const approximate = created.locationPrecision === "HQ_ESTIMATED";
    const countFacility = (delta: number) => {
      createdFacilities += delta;
      if (facRole === "OWN") createdOwnSites += delta;
      else if (facRole === "CLIENT") createdClients += delta;
      else createdSuppliers += delta;
      if (approximate) approximateLocationCount += delta;
    };

    countFacility(1);
    facilitiesById.set(created.facilityId, created);
    if (!sourceId) existingByDedupeKey.set(dedupeKey, [created.facilityId]);
    registerFacilityRef(created.facilityId, created.name, refKey);
    if (exportedId) refToFacilityId.set(exportedId.toLowerCase(), created.facilityId);
    facilityWrites.push(async () => {
      try {
        await workspaceRepo.createFacility(orgId, createInput, created.facilityId);
        persistedFacilityIds.add(created.facilityId);
      } catch (err) {
        if (facRole === "OWN") {
          throw new WorkspaceValidationError(`Could not create owned site on row ${item.rowNumber}.`);
        }
        facilitiesById.delete(created.facilityId);
        countFacility(-1);
        errors.push({
          row: item.rowNumber,
          entity: "FACILITY",
          message: err instanceof Error ? err.message : "Failed to create facility",
        });
      }
    });
  }

  const ownSites = [...facilitiesById.values()].filter((f) => resolveFacilityRole(f) === "OWN");
  let primaryOwnFacilityId: string | null = null;
  let defaultSite: { id: string; input: CreateFacilityInput } | undefined;

  if (payload.defaultOwnedSiteId) {
    const selected = payload.defaultOwnedSiteId.toLowerCase();
    if (!existingFacilities.some((site) => site.facilityId === selected && resolveFacilityRole(site) === "OWN") ||
        !ownSites.some((site) => site.facilityId === selected)) {
      throw new OwnedSiteImportError(
        "The selected owned site is no longer available. Choose a current owned site.",
        "INVALID_SITE",
      );
    }
    primaryOwnFacilityId = selected;
  } else if (needsOwnPrimary) {
    if (ownSites.length > 1) {
      throw new OwnedSiteImportError(
        "Multiple owned sites are available. Choose an owned site or specify the site for each route.",
        "SELECT_SITE",
      );
    }
    primaryOwnFacilityId = ownSites[0]?.facilityId ?? null;
    if (payload.allowDefaultOwnedSite === true && primaryOwnFacilityId &&
        persistedFacilityIds.has(primaryOwnFacilityId) &&
        primaryOwnFacilityId !== importedEntityId(orgId, "facility", "__OWN_PRIMARY__")) {
      throw new OwnedSiteImportError(
        "An owned site already exists. Select it to route this import.",
        "SELECT_SITE",
      );
    }
    if (!primaryOwnFacilityId) {
      if (payload.allowDefaultOwnedSite !== true) {
        throw new OwnedSiteImportError(
          "No owned site exists for these routes. Include an owned site or confirm creating an approximate HQ.",
          "CONFIRM_HQ",
        );
      }
      const countryCode = payload.orgDefaults?.countryCode ?? "EE";
      const centroid = IMPORT_COUNTRY_CENTROIDS[countryCode];
      if (!centroid) {
        throw new OwnedSiteImportError(
          `No approximate HQ location is available for ${countryCode}. Include an owned site with coordinates.`,
          "INVALID_SITE",
        );
      }
      const input: CreateFacilityInput = {
        name: payload.orgDefaults?.name ? `${payload.orgDefaults.name} HQ` : "Primary Operations HQ",
        kind: "HQ",
        locationPrecision: "HQ_ESTIMATED",
        countryCode,
        lat: centroid[0],
        lng: centroid[1],
        isOwnFacility: true,
        relationshipRole: "OWN",
      };
      const id = importedEntityId(orgId, "facility", "__OWN_PRIMARY__");
      if (facilitiesById.has(id)) {
        throw new OwnedSiteImportError(
          "The previous default HQ is no longer an owned site. Include a current owned site.",
          "INVALID_SITE",
        );
      }
      primaryOwnFacilityId = id;
      defaultSite = { id, input };
      facilitiesById.set(id, {
        ...input,
        facilityId: id,
        ownerOrgId: orgId,
        isPartnerVerified: false,
        regionCode: null,
        sector: null,
        esgBadges: [],
        estimatedScope12Tco2e: null,
      });
    }
  }

  const findFacilitiesByName = (name: string) => {
    const key = name.trim().toLowerCase();
    return (nameToFacilityIds.get(key) ?? []).filter(
      (id) => facilitiesById.get(id)?.name.trim().toLowerCase() === key,
    );
  };

  const resolveFacilityRef = (
    explicitId: string | undefined,
    ref: string | undefined,
  ): string | null => {
    if (isPrimarySite(explicitId ?? ref)) return primaryOwnFacilityId;
    if (explicitId) {
      const key = explicitId.toLowerCase();
      const facilityId = facilitiesById.get(key)?.facilityId ??
        refToFacilityId.get(key) ?? importedEntityId(orgId, "facility", key);
      return facilitiesById.has(facilityId) ? facilityId : null;
    }
    if (ref) {
      const trimmed = ref.trim();
      const byId = facilitiesById.get(trimmed.toLowerCase());
      if (byId) return byId.facilityId;
      const byRef = refToFacilityId.get(trimmed.toLowerCase());
      if (byRef && facilitiesById.has(byRef)) return byRef;
      const byName = findFacilitiesByName(trimmed);
      if (byName.length === 1) return byName[0]!;
    }
    return null;
  };

  for (const item of payload.lanes) {
    if (!item.ownedEndpoint) continue;
    const raw = item.raw as Record<string, unknown>;
    const ref = raw[`${item.ownedEndpoint}FacilityRef`];
    const siteId = resolveFacilityRef(undefined, typeof ref === "string" ? ref : undefined);
    const site = siteId ? facilitiesById.get(siteId) : undefined;
    if (!site || resolveFacilityRole(site) !== "OWN") {
      throw new OwnedSiteImportError(
        `Owned site "${ref}" on row ${item.rowNumber} was not found or is ambiguous. Use a unique owned site name or facility ID.`,
        "INVALID_SITE",
      );
    }
  }

  if (!dryRun) {
    if (defaultSite) {
      await workspaceRepo.createFacility(orgId, defaultSite.input, defaultSite.id);
      persistedFacilityIds.add(defaultSite.id);
    }
    for (const write of facilityWrites) await write();
  }
  if (defaultSite) {
    createdFacilities += 1;
    createdOwnSites += 1;
    approximateLocationCount += 1;
    autoCreatedDefaultSiteName = defaultSite.input.name;
  }

  const existingProducts = await workspaceRepo.listProducts(orgId);
  const knownProductIds = new Set(existingProducts.map((p) => p.productId));
  const productIds = new Map(existingProducts.map((p) => [p.productId, p.productId]));
  const productsByName = new Map<string, Set<string>>();
  const productsBySku = new Map<string, Set<string>>();
  const normalizeProductRef = (ref: string) => ref.trim().toLowerCase();
  const registerAlias = (index: Map<string, Set<string>>, ref: string, id: string) => {
    const key = normalizeProductRef(ref);
    const matches = index.get(key) ?? new Set<string>();
    matches.add(id);
    index.set(key, matches);
  };
  const registerProduct = (id: string, name: string, sku?: string | null) => {
    knownProductIds.add(id);
    registerAlias(productsByName, name, id);
    if (sku) registerAlias(productsBySku, sku, id);
  };
  for (const product of existingProducts) {
    registerProduct(product.productId, product.name, product.sku);
  }
  const resolveProductId = (id: string) => {
    const normalized = normalizeProductRef(id);
    const targetId = productIds.get(normalized) ?? importedEntityId(orgId, "product", normalized);
    return knownProductIds.has(targetId) ? targetId : undefined;
  };
  const inputIds = new Map(
    (await workspaceRepo.listInputs(orgId)).map((input) => [input.inputId.toLowerCase(), input.inputId]),
  );
  const knownInputIds = new Set(inputIds.values());
  for (const item of payload.products ?? []) {
    const raw = item.raw as Record<string, unknown> | null;
    const parsed = CreateProductInputSchema.safeParse(raw);
    if (!parsed.success || !raw || typeof raw.productId !== "string" || !UUID_RE.test(raw.productId)) {
      errors.push({ row: item.rowNumber, entity: "PRODUCT", message: "Invalid product or missing productId" });
      continue;
    }
    try {
      const targetId = resolveProductId(raw.productId) ?? importedEntityId(orgId, "product", raw.productId);
      if (!knownProductIds.has(targetId)) {
        if (!dryRun) await workspaceRepo.createProduct(orgId, parsed.data, targetId);
        registerProduct(targetId, parsed.data.name, parsed.data.sku);
      }
      productIds.set(normalizeProductRef(raw.productId), targetId);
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
    const productId = parsed.data.productId ? resolveProductId(parsed.data.productId) : null;
    if (parsed.data.productId && !productId) {
      errors.push({ row: item.rowNumber, entity: "INPUT", field: "productId", message: "Referenced product was not found in this organization or import" });
      continue;
    }
    try {
      const sourceId = raw.inputId.toLowerCase();
      const targetId = inputIds.get(sourceId) ?? importedEntityId(orgId, "input", sourceId);
      if (!knownInputIds.has(targetId) && !dryRun) {
        await workspaceRepo.createInput(orgId, { ...parsed.data, productId }, targetId);
      }
      knownInputIds.add(targetId);
      inputIds.set(sourceId, targetId);
    } catch (err) {
      errors.push({ row: item.rowNumber, entity: "INPUT", message: err instanceof Error ? err.message : "Failed to create input" });
    }
  }

  const resolveLaneProduct = (row: BulkImportLaneRow) => {
    const references = [
      { field: "productId", ref: row.productId },
      { field: "productRef", ref: row.productRef },
      { field: "productSku", ref: row.productSku },
      { field: "productName", ref: row.productName },
    ] as const;
    let productId: string | null = null;
    for (const { field, ref } of references) {
      if (!ref) continue;
      const key = normalizeProductRef(ref);
      const matches = new Set<string>();
      if (field === "productId" || (field === "productRef" && UUID_RE.test(key))) {
        const id = resolveProductId(key);
        if (id) matches.add(id);
      } else {
        if (field !== "productSku") {
          for (const id of productsByName.get(key) ?? []) matches.add(id);
        }
        if (field !== "productName") {
          for (const id of productsBySku.get(key) ?? []) matches.add(id);
        }
      }
      if (matches.size !== 1) {
        return {
          field,
          message: matches.size === 0
            ? `Product "${ref}" was not found. Use an existing product ID, SKU, or name.`
            : `Product "${ref}" is ambiguous. Use its product ID or a unique SKU.`,
        };
      }
      const [id] = matches;
      if (productId && productId !== id) {
        return { field, message: "Product fields refer to different products. Correct the references to identify one product." };
      }
      productId = id!;
    }
    return { productId };
  };

  // Index existing org lanes by both ID and natural composite key for safe idempotent upserts
  const existingLanes = await workspaceRepo.listLanes(orgId);
  const existingLanesById = new Map<string, SupplyLane>();
  const existingLanesByNaturalKey = new Map<string, SupplyLane[]>();

  const computeExistingLaneNaturalKey = (lane: SupplyLane): string => {
    const dir = resolveLaneDirection(
      lane,
      facilitiesById.get(lane.fromFacilityId),
      facilitiesById.get(lane.toFacilityId),
    );
    return laneNaturalKey({
      fromFacilityId: lane.fromFacilityId,
      toFacilityId: lane.toFacilityId,
      direction: dir,
      inputId: lane.inputId ?? null,
      productId: lane.productId ?? null,
      materialCategory: lane.materialCategory,
      transportMode: lane.transportMode,
    });
  };

  const indexLane = (lane: SupplyLane) => {
    existingLanesById.set(lane.laneId, lane);
    const nKey = computeExistingLaneNaturalKey(lane);
    const bucket = existingLanesByNaturalKey.get(nKey) ?? [];
    if (!bucket.some((l) => l.laneId === lane.laneId)) {
      bucket.push(lane);
      existingLanesByNaturalKey.set(nKey, bucket);
    }
  };

  const reindexLane = (previous: SupplyLane, updated: SupplyLane) => {
    const prevKey = computeExistingLaneNaturalKey(previous);
    const prevBucket = existingLanesByNaturalKey.get(prevKey);
    if (prevBucket) {
      const filtered = prevBucket.filter((l) => l.laneId !== previous.laneId);
      if (filtered.length > 0) {
        existingLanesByNaturalKey.set(prevKey, filtered);
      } else {
        existingLanesByNaturalKey.delete(prevKey);
      }
    }
    indexLane(updated);
  };

  for (const lane of existingLanes) {
    indexLane(lane);
  }

  let createdLanes = 0;
  let createdInboundLanes = 0;
  let createdOutboundLanes = 0;
  let updatedLanes = 0;
  let skippedLanes = 0;
  const retryFacilityIdsByRow = new Map<number, BulkImportError["retryFacilityIds"]>();
  const firstUnkeyedInput = new Map<string, CreateSupplyLaneInput>();
  const conflictingKeys = new Set<string>();
  const preparedLanes: Array<{
    rowNumber: number;
    raw: Record<string, unknown>;
    row: BulkImportLaneRow;
    input: CreateSupplyLaneInput;
    direction: LaneDirection;
    naturalKey: string;
  }> = [];

  for (const item of payload.lanes) {
    const rawObj =
      item.raw && typeof item.raw === "object"
        ? (item.raw as Record<string, unknown>)
        : {};
    const fromFacilityId = resolveFacilityRef(
      typeof rawObj.fromFacilityId === "string" ? rawObj.fromFacilityId : undefined,
      typeof rawObj.fromFacilityRef === "string" ? rawObj.fromFacilityRef : undefined,
    );
    const toFacilityId = resolveFacilityRef(
      typeof rawObj.toFacilityId === "string" ? rawObj.toFacilityId : undefined,
      typeof rawObj.toFacilityRef === "string" ? rawObj.toFacilityRef : undefined,
    );
    const retryFacilityIds = {
      from: fromFacilityId && persistedFacilityIds.has(fromFacilityId)
        ? fromFacilityId
        : undefined,
      to: toFacilityId && persistedFacilityIds.has(toFacilityId)
        ? toFacilityId
        : undefined,
    };
    if (retryFacilityIds.from || retryFacilityIds.to) {
      retryFacilityIdsByRow.set(item.rowNumber, retryFacilityIds);
    }

    const parsed = BulkImportLaneRowSchema.safeParse({
      ...rawObj,
      ...(isPrimarySite(rawObj.fromFacilityId)
        ? { fromFacilityId: undefined, fromFacilityRef: "__OWN_PRIMARY__" }
        : {}),
      ...(isPrimarySite(rawObj.toFacilityId)
        ? { toFacilityId: undefined, toFacilityRef: "__OWN_PRIMARY__" }
        : {}),
    });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: firstIssue?.path.join(".") || undefined,
        message: firstIssue?.path[0] === "pcfVerified" && typeof rawObj.pcfVerified === "string"
          ? (parseOptionalBoolean(rawObj.pcfVerified).error ?? firstIssue.message)
          : (firstIssue?.message ?? "Invalid lane row"),
      });
      continue;
    }

    const row = parsed.data;
    if (!fromFacilityId) {
      const ambiguous = !row.fromFacilityId && row.fromFacilityRef && findFacilitiesByName(row.fromFacilityRef).length > 1;
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: "fromFacility",
        message: ambiguous ? "Source facility name is ambiguous; provide an explicit facility ID or reference" : `Source facility "${row.fromFacilityId ?? row.fromFacilityRef ?? "(missing)"}" was not found in this organization's workspace`,
      });
      continue;
    }

    if (!toFacilityId) {
      const ambiguous = !row.toFacilityId && row.toFacilityRef && findFacilitiesByName(row.toFacilityRef).length > 1;
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: "toFacility",
        message: ambiguous ? "Destination facility name is ambiguous; provide an explicit facility ID or reference" : `Destination facility "${row.toFacilityId ?? row.toFacilityRef ?? "(missing)"}" was not found in this organization's workspace`,
      });
      continue;
    }

    if (fromFacilityId === toFacilityId) {
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: "toFacility",
        message: "Supply lane cannot connect a facility to itself",
      });
      continue;
    }

    const resolvedInputId = row.inputId
      ? (inputIds.get(row.inputId.toLowerCase()) ?? importedEntityId(orgId, "input", row.inputId))
      : null;
    if (resolvedInputId && !knownInputIds.has(resolvedInputId)) {
      errors.push({
        row: item.rowNumber,
        entity: "LANE",
        field: "inputId",
        message: "Referenced inputId does not exist in this organization",
      });
      continue;
    }

    const product = resolveLaneProduct(row);
    if (product.message) {
      errors.push({ row: item.rowNumber, entity: "LANE", field: product.field, message: product.message });
      continue;
    }

    const fromFac = facilitiesById.get(fromFacilityId);
    const toFac = facilitiesById.get(toFacilityId);
    const resolvedDirection = resolveLaneDirection(
      { direction: row.direction },
      fromFac,
      toFac,
    );

    const createLaneInput: CreateSupplyLaneInput = {
      fromFacilityId,
      toFacilityId,
      direction: row.direction,
      allocationSplitPct: row.allocationSplitPct,
      inputId: resolvedInputId,
      productId: product.productId,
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
    };

    const naturalKey = laneNaturalKey({
      ...createLaneInput,
      direction: resolvedDirection,
      inputId: resolvedInputId,
    });
    if (!row.laneId && !row.refKey) {
      const first = firstUnkeyedInput.get(naturalKey);
      if (!first) {
        firstUnkeyedInput.set(naturalKey, createLaneInput);
      } else if ((Object.keys(first) as Array<keyof CreateSupplyLaneInput>).some((field) => {
        // Direction and normalized material are already part of the key.
        if (field === "direction" || field === "materialCategory") return false;
        if (field === "pcfVerified") {
          return (first.pcfVerified ?? false) !== (createLaneInput.pcfVerified ?? false);
        }
        return !valuesEqual(first[field], createLaneInput[field]);
      })) {
        conflictingKeys.add(naturalKey);
      }
    }
    preparedLanes.push({
      rowNumber: item.rowNumber,
      raw: rawObj,
      row,
      input: createLaneInput,
      direction: resolvedDirection,
      naturalKey,
    });
  }

  for (const item of preparedLanes) {
    const {
      row,
      input: createLaneInput,
      raw: rawObj,
      direction: resolvedDirection,
      naturalKey,
    } = item;
    const { fromFacilityId, toFacilityId, inputId: resolvedInputId } = createLaneInput;
    const from = facilitiesById.get(fromFacilityId)!;
    const to = facilitiesById.get(toFacilityId)!;

    // Tier 1: Explicit laneId (UUID) or external refKey
    // Tier 2: Natural key including the BOM input and finished-product links.
    const stableLaneId = row.laneId
      ? importedEntityId(orgId, "lane", row.laneId)
      : row.refKey
        ? importedEntityId(orgId, "lane-ref", row.refKey)
        : undefined;

    let existingLane: SupplyLane | undefined;
    if (row.laneId) {
      existingLane =
        existingLanesById.get(row.laneId) ??
        (stableLaneId ? existingLanesById.get(stableLaneId) : undefined);
    } else if (row.refKey && stableLaneId) {
      existingLane = existingLanesById.get(stableLaneId);
    } else {
      if (conflictingKeys.has(naturalKey)) {
        errors.push({
          row: item.rowNumber,
          entity: "LANE",
          field: "refKey",
          message: "Conflicting unkeyed lane rows share the same natural key; provide a distinct refKey for each lane",
        });
        continue;
      }
      const naturalMatches = existingLanesByNaturalKey.get(naturalKey) ?? [];
      if (naturalMatches.length > 1) {
        errors.push({
          row: item.rowNumber,
          entity: "LANE",
          field: "materialCategory",
          message:
            "Multiple existing lanes match these endpoints, material, and transport mode; provide an explicit laneId or refKey to disambiguate",
        });
        continue;
      }
      existingLane = naturalMatches[0];
      if (!existingLane) {
        const keyWithProduct = (productId: string | null) => laneNaturalKey({
          ...createLaneInput,
          direction: resolvedDirection,
          inputId: resolvedInputId ?? null,
          productId,
        });
        const hasUnkeyedMatch = (productId: string | null) => {
          const key = keyWithProduct(productId);
          return existingLanesByNaturalKey.has(key) || firstUnkeyedInput.has(key);
        };
        const linked = Boolean(createLaneInput.productId);
        const linkIsAmbiguous = linked ? hasUnkeyedMatch(null)
          : [...knownProductIds].some(hasUnkeyedMatch);
        if (linkIsAmbiguous) {
          errors.push({
            row: item.rowNumber,
            entity: "LANE",
            field: "refKey",
            message: linked
              ? "An unlinked lane matches this delivery. Supply its laneId to link it to the product, or use a distinct refKey for a separate delivery."
              : "A product-linked lane matches this delivery. Supply the product reference to retry it, or use a distinct refKey for a separate delivery.",
          });
          continue;
        }
      }
    }

    if (existingLane) {
      const existingDirection = resolveLaneDirection(
        existingLane,
        facilitiesById.get(existingLane.fromFacilityId),
        facilitiesById.get(existingLane.toFacilityId),
      );
      const patch = buildLaneUpdatePatch(
        existingLane,
        createLaneInput,
        rawObj,
        resolvedDirection,
        existingDirection,
      );
      if (!stableLaneId) {
        // A natural-key match can confirm a retry, but cannot authorize an edit.
        delete patch.materialCategory;
        if (Object.keys(patch).length > 0) {
          errors.push({
            row: item.rowNumber,
            entity: "LANE",
            field: "refKey",
            message: "An existing lane matches this natural key but has different values; use its laneId to update it or a distinct refKey to import a separate lane",
          });
        } else {
          skippedLanes += 1;
        }
        continue;
      }
      if (Object.keys(patch).length > 0) {
        try {
          const updatedLane: SupplyLane = dryRun
            ? {
                ...existingLane,
                ...patch,
                ...resolveUpdatedLaneMetrics(existingLane, patch, from, to),
              }
            : ((await workspaceRepo.updateLane(
                orgId,
                existingLane.laneId,
                patch,
              )) ?? { ...existingLane, ...patch });
          reindexLane(existingLane, updatedLane);
          updatedLanes += 1;
        } catch (err) {
          errors.push({
            row: item.rowNumber,
            entity: "LANE",
            message:
              err instanceof Error ? err.message : "Failed to update lane",
          });
        }
      } else {
        skippedLanes += 1;
      }
      continue;
    }

    try {
      const createdLane: SupplyLane = dryRun
        ? {
            laneId:
              stableLaneId ??
              importedEntityId(
                orgId,
                "dryrun-lane",
                `${item.rowNumber}:${fromFacilityId}:${toFacilityId}:${row.materialCategory}:${row.transportMode}`,
              ),
            ownerOrgId: orgId,
            fromFacilityId,
            toFacilityId,
            direction: resolvedDirection,
            allocationSplitPct: row.allocationSplitPct ?? null,
            inputId: resolvedInputId ?? null,
            productId: createLaneInput.productId ?? null,
            materialCategory: row.materialCategory,
            transportMode: row.transportMode,
            volumeSharePct: row.volumeSharePct,
            annualVolume: row.annualVolume ?? null,
            volumeUnit: row.volumeUnit,
            annualSpendEur: row.annualSpendEur ?? null,
            contractEndDate: row.contractEndDate ?? null,
            contractTerms: row.contractTerms ?? null,
            leadTimeDays: row.leadTimeDays ?? null,
            ...computeLaneMetrics({
              from,
              to,
              transportMode: row.transportMode,
              annualVolume: row.annualVolume ?? null,
              volumeUnit: row.volumeUnit,
              explicitDistanceKm: row.distanceKm,
              explicitEstimatedLaneCo2e: row.estimatedLaneCo2e,
            }),
            riskStatus: row.riskStatus,
            riskReason: row.riskReason ?? null,
            safetyStockDays: row.safetyStockDays ?? null,
            defectRatePct: row.defectRatePct ?? null,
            carryingCostPct: row.carryingCostPct ?? null,
            unitLandedCostEur: row.unitLandedCostEur ?? null,
            ordinaryFreightCostPerUnitEur:
              row.ordinaryFreightCostPerUnitEur ?? null,
            customAnnualDisruptionProb: row.customAnnualDisruptionProb ?? null,
            customTtrDays: row.customTtrDays ?? null,
            productEmissionFactorTco2ePerUnit:
              row.productEmissionFactorTco2ePerUnit ?? null,
            pcfVerified: row.pcfVerified,
            economicAttributionRatio: row.economicAttributionRatio ?? null,
          }
        : await workspaceRepo.createLane(orgId, createLaneInput, stableLaneId);
      indexLane(createdLane);
      createdLanes += 1;
      if (resolvedDirection === "DOWNSTREAM") {
        createdOutboundLanes += 1;
      } else {
        createdInboundLanes += 1;
      }

      // Create Level-1 ESTIMATE / FRAMEWORK commercial Contract + ContractLine when onboarding row provides volume or spend
      if (!dryRun && payload.onboardingContracts) {
        const matchingContract = payload.onboardingContracts.find(
          (c) =>
            c.rowNumber === item.rowNumber &&
            c.fromFacilityRef === rawObj.fromFacilityRef,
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
    updatedFacilities,
    updatedLanes,
    skippedFacilities,
    skippedLanes,
    rejectedRows: errors.length,
    dryRun,
    errors: errors.sort((a, b) => a.row - b.row).map((error) => {
      const retryFacilityIds = error.entity === "LANE" ? retryFacilityIdsByRow.get(error.row) : undefined;
      return retryFacilityIds ? { ...error, retryFacilityIds } : error;
    }),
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
  "sku",
  "description",
  "annualRevenueEur",
  "grossMarginPct",
  "inputId",
  "category",
  "baseUnit",
  "unitFamily",
  "unitConversionFactors",
  "totalAnnualDemand",
  "materialCriticality",
  "cnCode",
  "materialArchetype",
  "unitMassKg",
] as const;

/**
 * Serializes the authenticated organization's visible products, BOM inputs, facilities, and lanes
 * to RFC-4180 CSV (round-trip compatible with POST /api/v1/workspace/import).
 */
export function serializeNetworkToCsv(
  network: WorkspaceNetworkResponse,
): string {
  const facilityNameById = new Map(
    network.facilities.map((f) => [f.facilityId, f.name]),
  );

  const lines: string[] = [EXPORT_CSV_HEADERS.join(",")];

  const appendRow = (row: Partial<Record<(typeof EXPORT_CSV_HEADERS)[number], unknown>>) => {
    lines.push(EXPORT_CSV_HEADERS.map((header) => escapeCsvCell(row[header] ?? "")).join(","));
  };

  for (const product of network.products) {
    appendRow({
      recordType: "PRODUCT",
      productId: product.productId,
      name: product.name,
      sku: product.sku,
      description: product.description,
      annualRevenueEur: product.annualRevenueEur,
      grossMarginPct: product.grossMarginPct,
    });
  }

  for (const input of network.inputs) {
    appendRow({
      recordType: "INPUT",
      inputId: input.inputId,
      productId: input.productId,
      name: input.name,
      category: input.category,
      volumeUnit: input.unit,
      baseUnit: input.baseUnit,
      unitFamily: input.unitFamily,
      unitConversionFactors: input.unitConversionFactors && JSON.stringify(input.unitConversionFactors),
      totalAnnualDemand: input.totalAnnualDemand,
      materialCriticality: input.materialCriticality,
      cnCode: input.cnCode,
      materialArchetype: input.materialArchetype,
      unitMassKg: input.unitMassKg,
      productEmissionFactorTco2ePerUnit: input.productEmissionFactorTco2ePerUnit,
      pcfVerified: input.pcfVerified,
    });
  }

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
    const row: unknown[] = [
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
      "",
      "",
      "",
      "",
      lane.inputId ?? "",
    ];
    while (row.length < EXPORT_CSV_HEADERS.length) {
      row.push("");
    }
    lines.push(row.map(escapeCsvCell).join(","));
  }

  return `${lines.join("\n")}\n`;
}
