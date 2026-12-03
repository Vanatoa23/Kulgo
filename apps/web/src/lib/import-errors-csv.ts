import type { BulkImportError } from "@kulgo/shared";

const FORMULA_PREFIX_RE = /^\s*[=+\-@]|^[\t\r\n]/;
const FINITE_NUMBER_RE = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function neutralizeCsvFormula(str: string): string {
  if (!FORMULA_PREFIX_RE.test(str)) {
    return str;
  }
  if (str.startsWith("-") && FINITE_NUMBER_RE.test(str.trim())) {
    return str;
  }
  return `'${str}`;
}

function escapeCsvCell(value: unknown): string {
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

/**
 * Lightweight RFC-4180 CSV parser preserving 1-based non-empty record alignment
 * with the backend's `parseCsvRecords` so row numbers in `BulkImportError.row`
 * map directly back to their original source CSV rows.
 */
export function parseCsvForErrorExport(csvText: string): string[][] {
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
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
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

/**
 * Builds an RFC-4180 CSV of row-level import errors.
 *
 * When `sourceCsv` is provided, each error row includes both the diagnostic
 * columns (`errorRow`, `errorEntity`, `errorField`, `errorMessage`) and the
 * original source CSV columns so customers can fix only the failed rows and
 * re-upload the exported file directly (unknown error columns are ignored on import).
 */
export function buildImportErrorsCsv(
  errors: readonly BulkImportError[],
  sourceCsv?: string,
): string {
  const sourceMatrix = sourceCsv ? parseCsvForErrorExport(sourceCsv) : [];
  const sourceHeaders = sourceMatrix.length >= 1 ? sourceMatrix[0]! : [];
  const errorHeaders = [
    "errorRow",
    "errorEntity",
    "errorField",
    "errorMessage",
  ];
  const normalizeHeader = (header: string) => header.trim().toLowerCase().replace(/[\s_-]+/g, "");
  const diagnosticKeys = new Set(errorHeaders.map(normalizeHeader));
  const sourceColumns = sourceHeaders
    .map((header, index) => ({ header, index, key: normalizeHeader(header) }))
    .filter(({ key }) => !diagnosticKeys.has(key));
  const sourceKeys = sourceColumns.map(({ key }) => key);
  const headers = [...errorHeaders, ...sourceColumns.map(({ header }) => header)];
  const ownedEndpoint = sourceKeys.includes("suppliername") ? "to"
    : sourceKeys.includes("buyername") || sourceKeys.includes("clientname") ? "from"
    : undefined;
  let ownedSiteColumn = sourceKeys.lastIndexOf("ownedsite");
  if (ownedEndpoint && ownedSiteColumn === -1 &&
      errors.some((error) => error.retryFacilityIds?.[ownedEndpoint])) {
    ownedSiteColumn = sourceKeys.length;
    headers.push("owned_site");
  }

  const lines: string[] = [headers.map(escapeCsvCell).join(",")];

  for (const err of errors) {
    const baseCells: unknown[] = [
      err.row,
      err.entity,
      err.field ?? "",
      err.message,
    ];
    if (sourceColumns.length > 0) {
      const sourceRow = err.row >= 2 ? (sourceMatrix[err.row - 1] ?? []) : [];
      const cells = sourceColumns.map(({ index }) => sourceRow[index] ?? "");
      if (ownedSiteColumn === sourceKeys.length) cells.push("");
      const isOnboardingRow = ownedEndpoint &&
        !cells[sourceKeys.lastIndexOf("recordtype")]?.trim() &&
        !cells[sourceKeys.lastIndexOf("type")]?.trim();
      for (const endpoint of ["from", "to"] as const) {
        const facilityId = err.retryFacilityIds?.[endpoint];
        if (!facilityId) continue;
        if (isOnboardingRow && endpoint === ownedEndpoint) {
          cells[ownedSiteColumn] = facilityId;
          continue;
        }

        // Match the importer's precedence and leave unresolved cells editable.
        for (const suffix of ["facilityid", "facilityref", "facility"]) {
          const index = sourceKeys.lastIndexOf(endpoint + suffix);
          if (index >= 0 && cells[index]?.trim()) {
            cells[index] = facilityId;
            break;
          }
        }
      }
      baseCells.push(...cells);
    }
    lines.push(baseCells.map(escapeCsvCell).join(","));
  }

  return `${lines.join("\n")}\n`;
}
