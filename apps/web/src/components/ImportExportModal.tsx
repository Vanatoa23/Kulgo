import {
  resolveFacilityRole,
  type BulkImportSummary,
  type BulkImportJsonRequest,
  type ExecutiveReport,
  type Facility,
  type Organization,
  type FinancialViewMode,
  type Product,
  type SupplyInput,
  type SupplyLane,
} from "@kulgo/shared";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Info,
  Loader2,
  MapPin,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  ApiError,
  bulkImportWorkspace,
  downloadAuthenticatedTemplate,
  exportWorkspaceCsv,
  exportWorkspaceJson,
  getExecutiveReport,
  previewBulkImportWorkspace,
} from "../lib/api.js";
import { buildImportErrorsCsv } from "../lib/import-errors-csv.js";
import { summarizeLaneLinkCoverage } from "../lib/workspace-utils.js";
import { InboundRouteLinks } from "./InboundRouteLinks.js";

export interface ImportExportModalProps {
  open: boolean;
  tab: ModalTab;
  onTabChange: (tab: ModalTab) => void;
  organization: Organization;
  facilities?: readonly Facility[];
  lanes?: readonly SupplyLane[];
  inputs?: readonly SupplyInput[];
  products?: readonly Product[];
  activeProductId: string | null;
  activeInputId: string | null;
  financialWindow?: {
    viewMode: FinancialViewMode;
    windowStart?: string;
    windowEndExclusive?: string;
  };
  onClose: () => void;
  onImported: () => Promise<boolean>;
  onOpenMap?: () => void;
  onOpenHub?: () => void;
  onOpenProductBuyerLinker?: () => void;
  onOpenInboundRoute?: (lane: SupplyLane) => void;
}

type ModalTab = "import" | "export";

const SAMPLE_TWO_SITE_CSV = [
  "recordType,refKey,name,kind,countryCode,lat,lng,isOwnFacility,relationshipRole,sector,fromFacility,toFacility,direction,materialCategory,transportMode,volumeSharePct,annualVolume,volumeUnit,annualSpendEur,riskStatus",
  "FACILITY,own-tallinn,Tallinn Main Assembly,FACTORY,EE,59.4370,24.7536,true,OWN,Electronics,,,,,,,,,,",
  "FACILITY,own-tartu,Tartu Distribution Hub,WAREHOUSE,EE,58.3780,26.7290,true,OWN,Logistics,,,,,,,,,,",
  "FACILITY,sup-se,Nordic AluWorks AB,FACTORY,SE,59.3293,18.0686,false,SUPPLIER,Metals,,,,,,,,,,",
  "FACILITY,sup-fi,Tampere Optics Oy,FACTORY,FI,,,false,SUPPLIER,Electronics,,,,,,,,,,",
  "FACILITY,cli-fi,Helsinki Industrial Systems Oy,CUSTOMER,FI,60.1699,24.9384,false,CLIENT,Industrial Automation,,,,,,,,,,",
  "FACILITY,cli-de,Munich Precision Robotics GmbH,CUSTOMER,DE,,,false,CLIENT,Robotics,,,,,,,,,,",
  "LANE,,,,,,,,,,sup-se,own-tallinn,UPSTREAM,Aluminum Extrusions,SEA,100,450,TONNES,620000,GREEN",
  "LANE,,,,,,,,,,sup-fi,own-tartu,UPSTREAM,Optical Sensors,SEA,100,120,TONNES,340000,GREEN",
  "LANE,,,,,,,,,,own-tallinn,cli-fi,DOWNSTREAM,Finished Assemblies,SEA,60,180,TONNES,2400000,GREEN",
  "LANE,,,,,,,,,,own-tartu,cli-de,DOWNSTREAM,Finished Assemblies,ROAD,40,120,TONNES,1600000,GREEN",
].join("\n");

function triggerBrowserDownload(
  filename: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface RouteConnectionPreview {
  fromLabel: string;
  toLabel: string;
  direction: "INBOUND" | "OUTBOUND" | "INTERNAL";
  usesDefaultSite: boolean;
}

interface ParsedPreview {
  format: "csv" | "json" | "xlsx" | "invalid";
  summary: string;
  previewLines: string[];
  error?: string;
  ownSiteCount: number;
  supplierCount: number;
  clientCount: number;
  inboundLaneCount: number;
  outboundLaneCount: number;
  approximateLocationCount: number;
  approximateSiteNames: string[];
  routeConnections: RouteConnectionPreview[];
  usesDefaultOwnSite: boolean;
  defaultSiteRouteCount: number;
}

function parseSimpleCsvLines(rawText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < rawText.length; i += 1) {
    const ch = rawText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (rawText[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && rawText[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function normalizeColKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function buildInputPreview(
  rawText: string,
  existingOwnSites: readonly Facility[],
  defaultSiteLabel: string,
): ParsedPreview | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const facilities = Array.isArray(parsed.facilities)
        ? parsed.facilities
        : [];
      const lanes = Array.isArray(parsed.lanes) ? parsed.lanes : [];
      const previewLines: string[] = [];
      let ownSiteCount = 0;
      let supplierCount = 0;
      let clientCount = 0;
      let approximateLocationCount = 0;
      const approximateSiteNames: string[] = [];
      const nameByRef = new Map<string, string>();
      const roleByRef = new Map<string, string>();

      for (const fac of facilities) {
        const rec = fac as Record<string, unknown>;
        const name = String(rec.name ?? "(unnamed)");
        const role = String(
          rec.relationshipRole ??
            (rec.isOwnFacility
              ? "OWN"
              : rec.kind === "CUSTOMER"
                ? "CLIENT"
                : "SUPPLIER"),
        ).toUpperCase();
        if (role === "OWN") ownSiteCount += 1;
        else if (role === "CLIENT") clientCount += 1;
        else supplierCount += 1;
        if (
          rec.locationPrecision === "HQ_ESTIMATED" ||
          rec.lat == null ||
          rec.lng == null
        ) {
          approximateLocationCount += 1;
          approximateSiteNames.push(name);
        }
        const ref = String(rec.refKey ?? rec.facilityId ?? name);
        nameByRef.set(ref, name);
        nameByRef.set(name.toLowerCase(), name);
        roleByRef.set(ref, role);
      }

      let inboundLaneCount = 0;
      let outboundLaneCount = 0;
      let defaultSiteRouteCount = 0;
      const routeConnections: RouteConnectionPreview[] = [];

      for (const lane of lanes) {
        const rec = lane as Record<string, unknown>;
        const fromRef = String(rec.fromFacilityRef ?? rec.fromFacilityId ?? "?");
        const toRef = String(rec.toFacilityRef ?? rec.toFacilityId ?? "?");
        const usesDefault =
          fromRef === "__OWN_PRIMARY__" || toRef === "__OWN_PRIMARY__";
        if (usesDefault) defaultSiteRouteCount += 1;
        const dirRaw = String(rec.direction ?? "").toUpperCase();
        const isOut =
          dirRaw === "DOWNSTREAM" || roleByRef.get(toRef) === "CLIENT";
        if (isOut) outboundLaneCount += 1;
        else inboundLaneCount += 1;
        routeConnections.push({
          fromLabel:
            fromRef === "__OWN_PRIMARY__"
              ? defaultSiteLabel
              : (nameByRef.get(fromRef) ?? fromRef),
          toLabel:
            toRef === "__OWN_PRIMARY__"
              ? defaultSiteLabel
              : (nameByRef.get(toRef) ?? toRef),
          direction: isOut ? "OUTBOUND" : "INBOUND",
          usesDefaultSite: usesDefault,
        });
      }

      for (const fac of facilities.slice(0, 4)) {
        const rec = fac as Record<string, unknown>;
        previewLines.push(
          `FACILITY: ${String(rec.name ?? "(unnamed)")} (${String(rec.countryCode ?? "??")})`,
        );
      }
      for (const lane of lanes.slice(0, 4)) {
        const rec = lane as Record<string, unknown>;
        previewLines.push(
          `LANE: ${String(rec.fromFacilityRef ?? rec.fromFacilityId ?? "?")} → ${String(rec.toFacilityRef ?? rec.toFacilityId ?? "?")} [${String(rec.materialCategory ?? "?")}]`,
        );
      }
      return {
        format: "json",
        summary: `JSON detected: ${facilities.length} facilit${facilities.length === 1 ? "y" : "ies"}, ${lanes.length} lane${lanes.length === 1 ? "" : "s"}`,
        previewLines,
        ownSiteCount,
        supplierCount,
        clientCount,
        inboundLaneCount,
        outboundLaneCount,
        approximateLocationCount,
        approximateSiteNames,
        routeConnections,
        usesDefaultOwnSite: defaultSiteRouteCount > 0,
        defaultSiteRouteCount,
      };
    } catch {
      return {
        format: "invalid",
        summary: "Invalid JSON syntax",
        previewLines: [],
        error: "Could not parse JSON payload. Check syntax and try again.",
        ownSiteCount: 0,
        supplierCount: 0,
        clientCount: 0,
        inboundLaneCount: 0,
        outboundLaneCount: 0,
        approximateLocationCount: 0,
        approximateSiteNames: [],
        routeConnections: [],
        usesDefaultOwnSite: false,
        defaultSiteRouteCount: 0,
      };
    }
  }

  const matrix = parseSimpleCsvLines(trimmed);
  const headers = (matrix[0] ?? []).map(normalizeColKey);
  const dataRows = matrix.slice(1);
  let ownSiteCount = 0;
  let supplierCount = 0;
  let clientCount = 0;
  let inboundLaneCount = 0;
  let outboundLaneCount = 0;
  let approximateLocationCount = 0;
  let defaultSiteRouteCount = 0;
  const approximateSiteNames: string[] = [];
  const routeConnections: RouteConnectionPreview[] = [];
  const nameByRef = new Map<string, string>();
  const roleByRef = new Map<string, string>();

  for (const own of existingOwnSites) {
    nameByRef.set(own.name.toLowerCase(), own.name);
    roleByRef.set(own.name.toLowerCase(), "OWN");
  }

  for (const cells of dataRows) {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) rec[h] = cells[idx] ?? "";
    });

    if (headers.includes("suppliername") && !rec.recordtype && !rec.type) {
      const name = rec.suppliername || "(unnamed supplier)";
      supplierCount += 1;
      if (!rec.lat || !rec.lng) {
        approximateLocationCount += 1;
        approximateSiteNames.push(name);
      }
      const targetSite =
        rec.ownedsite || rec.tofacility || rec.tofacilityref || "";
      const usesDefault = !targetSite;
      if (usesDefault) defaultSiteRouteCount += 1;
      inboundLaneCount += 1;
      routeConnections.push({
        fromLabel: name,
        toLabel: targetSite || defaultSiteLabel,
        direction: "INBOUND",
        usesDefaultSite: usesDefault,
      });
      continue;
    }

    if (
      (headers.includes("buyername") || headers.includes("clientname")) &&
      !rec.recordtype &&
      !rec.type
    ) {
      const name = rec.buyername || rec.clientname || "(unnamed buyer)";
      clientCount += 1;
      if (!rec.lat || !rec.lng) {
        approximateLocationCount += 1;
        approximateSiteNames.push(name);
      }
      const fromSite =
        rec.ownedsite || rec.fromfacility || rec.fromfacilityref || "";
      const usesDefault = !fromSite;
      if (usesDefault) defaultSiteRouteCount += 1;
      outboundLaneCount += 1;
      routeConnections.push({
        fromLabel: fromSite || defaultSiteLabel,
        toLabel: name,
        direction: "OUTBOUND",
        usesDefaultSite: usesDefault,
      });
      continue;
    }

    const rowType = (rec.recordtype || rec.type || "").toUpperCase();
    const inferred =
      rowType ||
      (rec.fromfacility || rec.fromfacilityref || rec.tofacility || rec.tofacilityref
        ? "LANE"
        : rec.name
          ? "FACILITY"
          : "");

    if (inferred === "FACILITY") {
      const name = rec.name || "(unnamed)";
      const isOwn =
        rec.isownfacility?.toLowerCase() === "true" ||
        rec.relationshiprole?.toUpperCase() === "OWN";
      const isClient =
        rec.relationshiprole?.toUpperCase() === "CLIENT" ||
        rec.kind?.toUpperCase() === "CUSTOMER";
      const role = isOwn ? "OWN" : isClient ? "CLIENT" : "SUPPLIER";
      if (role === "OWN") ownSiteCount += 1;
      else if (role === "CLIENT") clientCount += 1;
      else supplierCount += 1;
      if (
        !rec.lat ||
        !rec.lng ||
        rec.locationprecision?.toUpperCase() === "HQ_ESTIMATED"
      ) {
        approximateLocationCount += 1;
        approximateSiteNames.push(name);
      }
      if (rec.refkey) {
        nameByRef.set(rec.refkey.toLowerCase(), name);
        roleByRef.set(rec.refkey.toLowerCase(), role);
      }
      nameByRef.set(name.toLowerCase(), name);
      roleByRef.set(name.toLowerCase(), role);
    } else if (inferred === "LANE") {
      const fromRef = rec.fromfacilityref || rec.fromfacility || "?";
      const toRef = rec.tofacilityref || rec.tofacility || "?";
      const usesDefault =
        fromRef === "__OWN_PRIMARY__" || toRef === "__OWN_PRIMARY__";
      if (usesDefault) defaultSiteRouteCount += 1;
      const dir = (rec.direction || "").toUpperCase();
      const isOut =
        dir === "DOWNSTREAM" ||
        roleByRef.get(toRef.toLowerCase()) === "CLIENT";
      if (isOut) outboundLaneCount += 1;
      else inboundLaneCount += 1;
      routeConnections.push({
        fromLabel:
          fromRef === "__OWN_PRIMARY__"
            ? defaultSiteLabel
            : (nameByRef.get(fromRef.toLowerCase()) ?? fromRef),
        toLabel:
          toRef === "__OWN_PRIMARY__"
            ? defaultSiteLabel
            : (nameByRef.get(toRef.toLowerCase()) ?? toRef),
        direction: isOut ? "OUTBOUND" : "INBOUND",
        usesDefaultSite: usesDefault,
      });
    }
  }

  return {
    format: "csv",
    summary: `CSV detected: ${dataRows.length} data row${dataRows.length === 1 ? "" : "s"}`,
    previewLines: trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .slice(0, 6),
    ownSiteCount,
    supplierCount,
    clientCount,
    inboundLaneCount,
    outboundLaneCount,
    approximateLocationCount,
    approximateSiteNames,
    routeConnections,
    usesDefaultOwnSite: defaultSiteRouteCount > 0,
    defaultSiteRouteCount,
  };
}

export function ImportExportModal({
  open,
  tab,
  onTabChange,
  organization,
  facilities = [],
  lanes = [],
  inputs = [],
  products = [],
  activeProductId,
  activeInputId,
  financialWindow,
  onClose,
  onImported,
  onOpenMap,
  onOpenHub,
  onOpenProductBuyerLinker,
  onOpenInboundRoute,
}: ImportExportModalProps) {
  const [rawInput, setRawInput] = useState("");
  const [xlsxBase64, setXlsxBase64] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const linkCoverage = useMemo(
    () => summarizeLaneLinkCoverage(lanes, facilities, inputs, products),
    [lanes, facilities, inputs, products],
  );
  const missingInbound = linkCoverage.inboundLinked < linkCoverage.inboundTotal;
  const missingOutbound = linkCoverage.outboundLinked < linkCoverage.outboundTotal;
  const [coverageReady, setCoverageReady] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState<string | null>(
    null,
  );
  const [confirmDefaultSite, setConfirmDefaultSite] = useState(false);
  const [selectedDefaultSiteId, setSelectedDefaultSiteId] = useState("");

  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<BulkImportSummary | null>(
    null,
  );
  const [importError, setImportError] = useState<string | null>(null);

  const [previewRetry, setPreviewRetry] = useState(0);
  const [serverPreview, setServerPreview] = useState<{
    payload: BulkImportJsonRequest;
    summary?: BulkImportSummary;
    error?: unknown;
  } | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const [exportingKind, setExportingKind] = useState<
    "json" | "csv" | null
  >(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [csrdPreviewAttempt, setCsrdPreviewAttempt] = useState(0);
  const { viewMode, windowStart, windowEndExclusive } = financialWindow ?? {};
  const csrdRequest = useMemo(
    () => open && tab === "export"
      ? {
          filters: {
            productId: activeProductId ?? undefined,
            inputId: activeInputId ?? undefined,
            viewMode,
            windowStart,
            windowEndExclusive,
          },
          attempt: csrdPreviewAttempt,
        }
      : null,
    [open, tab, activeProductId, activeInputId, viewMode, windowStart, windowEndExclusive, csrdPreviewAttempt],
  );
  const [csrdResult, setCsrdResult] = useState<{
    request: NonNullable<typeof csrdRequest>;
  } & ({ report: ExecutiveReport; error?: never } | { error: string; report?: never }) | null>(null);
  const currentCsrdResult = csrdResult?.request === csrdRequest ? csrdResult : null;
  const csrdPreview = currentCsrdResult?.report;
  const csrdPreviewError = currentCsrdResult?.error;
  const csrdPreviewLoading = csrdRequest !== null && currentCsrdResult === null;
  const exposure = csrdPreview?.financialExposure;
  const periodExposure = exposure?.viewMode === "PERIOD_WINDOW";

  const existingOwnSites = useMemo(
    () => facilities.filter((f) => resolveFacilityRole(f) === "OWN"),
    [facilities],
  );

  const selectedSite = existingOwnSites.find((site) => site.facilityId === selectedDefaultSiteId);
  const resolvedDefaultSiteLabel = selectedSite?.name ??
    (existingOwnSites.length === 1 ? existingOwnSites[0]!.name :
      existingOwnSites.length > 1 ? "Choose an owned site" : `${organization.name} HQ (approximate)`);

  const preview = useMemo<ParsedPreview | null>(() => {
    if (xlsxBase64 && fileName) {
      return {
        format: "xlsx",
        summary: `Excel (.xlsx) file ready to import: ${fileName}`,
        previewLines: [
          `Excel (.xlsx) file ready to import: ${fileName}`,
        ],
        ownSiteCount: 0,
        supplierCount: 0,
        clientCount: 0,
        inboundLaneCount: 0,
        outboundLaneCount: 0,
        approximateLocationCount: 0,
        approximateSiteNames: [],
        routeConnections: [],
        usesDefaultOwnSite: false,
        defaultSiteRouteCount: 0,
      };
    }
    return buildInputPreview(rawInput, existingOwnSites, resolvedDefaultSiteLabel);
  }, [rawInput, xlsxBase64, fileName, existingOwnSites, resolvedDefaultSiteLabel]);

  const requestPayload = useMemo<BulkImportJsonRequest | null>(() => {
    const trimmed = rawInput.trim();
    const siteOptions = {
      allowDefaultOwnedSite: confirmDefaultSite,
      defaultOwnedSiteId: selectedDefaultSiteId || undefined,
      dryRun: false,
    };
    if (xlsxBase64) return { xlsxBase64, ...siteOptions };
    if (!trimmed || preview?.format === "invalid") return null;
    if (trimmed.startsWith("{")) {
      return { ...(JSON.parse(trimmed) as BulkImportJsonRequest), ...siteOptions };
    }
    return { csv: trimmed, ...siteOptions };
  }, [rawInput, xlsxBase64, preview?.format, confirmDefaultSite, selectedDefaultSiteId]);

  const currentPreview = serverPreview?.payload === requestPayload ? serverPreview : null;
  const previewSummary = currentPreview?.summary;
  const previewFailure = currentPreview?.error;
  const previewError = previewFailure instanceof Error ? previewFailure.message : null;
  const ownedSiteReason = previewFailure instanceof ApiError
    ? (previewFailure.details as { ownedSite?: string } | undefined)?.ownedSite
    : undefined;
  const needsDefaultSiteConfirmation =
    ownedSiteReason === "CONFIRM_HQ" ||
    Boolean(previewSummary?.autoCreatedDefaultSiteName) ||
    confirmDefaultSite;
  const showSiteSelector =
    ownedSiteReason === "SELECT_SITE" || Boolean(selectedDefaultSiteId);
  const previewLoading = Boolean(requestPayload && !currentPreview);

  const importStatusMessage = (() => {
    if (importing) return "Importing…";
    if (!requestPayload) {
      return preview?.format === "invalid"
        ? "Import is disabled: fix the input errors shown above."
        : "Import is disabled: paste CSV/JSON or upload a file first.";
    }
    if (previewLoading) return "Validating preview…";
    if (ownedSiteReason === "SELECT_SITE") {
      return "Import is disabled: choose which owned site the imported routes connect to.";
    }
    if (needsDefaultSiteConfirmation && !confirmDefaultSite) {
      return "Import is disabled: tick the approximate-HQ confirmation above to continue.";
    }
    if (previewError) {
      return `Import is disabled: ${previewError.replace(/[.\s]+$/, "")}. Edit the file or site choice to re-check.`;
    }
    return "Preview validated. Ready to import.";
  })();

  useEffect(() => {
    if (!open || tab !== "import" || !requestPayload) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void previewBulkImportWorkspace(requestPayload).then(
        (summary) => {
          if (!cancelled) setServerPreview({ payload: requestPayload, summary });
        },
        (error: unknown) => {
          if (!cancelled) setServerPreview({ payload: requestPayload, error });
        },
      );
    }, xlsxBase64 ? 50 : 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, tab, requestPayload, xlsxBase64, previewRetry]);

  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    closeButtonRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [open]);

  // Escape key handler (must run unconditionally before early return)
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!csrdRequest) return;
    let cancelled = false;
    void getExecutiveReport(csrdRequest.filters).then(
      (report) => {
        if (!cancelled) setCsrdResult({ request: csrdRequest, report });
      },
      (err: unknown) => {
        if (!cancelled) {
          setCsrdResult({
            request: csrdRequest,
            error: err instanceof Error ? err.message : "Could not load data-quality summary.",
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [csrdRequest]);

  if (!open) {
    return null;
  }

  const safeSlug = organization.slug.replace(/[^a-zA-Z0-9_-]/g, "");

  const handleExportErrorsCsv = (errors: BulkImportSummary["errors"]) => {
    if (errors.length === 0) return;
    const sourceCsv =
      !xlsxBase64 && preview?.format === "csv" ? rawInput : undefined;
    const csv = buildImportErrorsCsv(errors, sourceCsv);
    triggerBrowserDownload(
      `kulgo-import-errors-${safeSlug}.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      e.target.value = "";
      return;
    }
    setFileName(file.name);
    setImportResult(null);
    setImportError(null);
    setConfirmDefaultSite(false);
    setSelectedDefaultSiteId("");
    setXlsxBase64(null);
    setRawInput("");
    const reader = new FileReader();
    if (file.name.toLowerCase().endsWith(".xlsx")) {
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          setRawInput("");
          setXlsxBase64(arrayBufferToBase64(reader.result));
        } else {
          setImportError("Could not read Excel (.xlsx) file.");
        }
      };
      reader.onerror = () => {
        setImportError("Failed to read Excel (.xlsx) file.");
      };
      reader.readAsArrayBuffer(file);
    } else {
      reader.onload = () => {
        setXlsxBase64(null);
        setRawInput(typeof reader.result === "string" ? reader.result : "");
      };
      reader.onerror = () => {
        setImportError("Failed to read file.");
      };
      reader.readAsText(file);
    }
    e.target.value = "";
  };

  const handleDownloadTemplate = async (
    kind: "network" | "suppliers" | "buyers",
    format: "xlsx" | "csv",
  ) => {
    const key = `${kind}-${format}`;
    setDownloadingTemplate(key);
    setImportError(null);
    try {
      await downloadAuthenticatedTemplate(
        `/api/v1/workspace/templates/${kind}.${format}`,
        `kulgo-${kind}-template.${format}`,
      );
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : `Failed to download .${format} ${kind} template.`,
      );
    } finally {
      setDownloadingTemplate(null);
    }
  };

  const handleRunImport = async () => {
    if (!requestPayload || !previewSummary) return;
    setImporting(true);
    setImportError(null);
    setImportResult(null);

    try {
      const result = await bulkImportWorkspace(requestPayload);
      setCoverageReady(await onImported());
      setImportResult(result);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : "Bulk import failed.",
      );
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadJson = async () => {
    setExportingKind("json");
    setExportError(null);
    try {
      const data = await exportWorkspaceJson();
      triggerBrowserDownload(
        `kulgo-network-${safeSlug}.json`,
        JSON.stringify(data, null, 2),
        "application/json",
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Failed to export JSON network.",
      );
    } finally {
      setExportingKind(null);
    }
  };

  const handleDownloadCsv = async () => {
    setExportingKind("csv");
    setExportError(null);
    try {
      const csv = await exportWorkspaceCsv();
      triggerBrowserDownload(
        `kulgo-network-${safeSlug}.csv`,
        csv,
        "text/csv;charset=utf-8",
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Failed to export CSV network.",
      );
    } finally {
      setExportingKind(null);
    }
  };

  const handleDownloadCsrdReport = () => {
    if (!csrdPreview) return;
    setExportError(null);
    try {
      triggerBrowserDownload(
        `kulgo-csrd-report-${safeSlug}.json`,
        JSON.stringify(csrdPreview, null, 2),
        "application/json",
      );
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : "Failed to generate CSRD Executive Report.",
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 dark:bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4"
    >
      <div className="w-full max-w-3xl max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-3 sm:px-5 sm:py-4 border-b border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-sky-50 dark:bg-sky-500/15 border border-sky-200 dark:border-sky-500/35 flex items-center justify-center text-sky-800 dark:text-sky-400 shrink-0">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="import-export-modal-title"
                className="text-sm font-semibold text-[#11181C] dark:text-white truncate"
              >
                Import, Export &amp; CSRD Report
              </h2>
              <p className="text-[11px] text-[#59656C] dark:text-slate-400 truncate">
                Bulk CSV/XLSX/JSON ingestion, network export, and anonymized
                CSRD executive report
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-white hover:bg-[#ECEEEB] dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label="Close import and export modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-3.5 sm:px-5 pt-3 border-b border-[#E2E5E1] dark:border-slate-800 flex items-center gap-2 overflow-x-auto bg-white dark:bg-slate-900/30">
          <button
            type="button"
            onClick={() => onTabChange("import")}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === "import"
                ? "border-emerald-400 text-[#046C4E] dark:text-emerald-200"
                : "border-transparent text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200"
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Bulk Import (CSV / XLSX / JSON)</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange("export")}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === "export"
                ? "border-emerald-400 text-[#046C4E] dark:text-emerald-200"
                : "border-transparent text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200"
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export &amp; CSRD Report</span>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-4">
          {tab === "import" ? (
            <>
              {/* Documented Bulk Path + Declared vs Mapped Explanation */}
              <div className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-900/50 px-3.5 py-2.5 text-[11px] text-[#59656C] dark:text-slate-400 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-[#11181C] dark:text-slate-200">
                  <Info className="h-3.5 w-3.5 text-sky-700 dark:text-sky-400 shrink-0" />
                  <span>Bulk Network Import: Owned Sites, Suppliers, Buyers &amp; Both Route Directions</span>
                </div>
                <p>
                  Bulk import creates <strong>Mapped Facilities</strong> (geolocated sites with inbound &amp; outbound routes for maps, risk, and ESG). Use <strong>Declared Companies</strong> in the Hub only when you want a quick name-only list before mapping sites.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-[#11181C] dark:text-slate-200 cursor-pointer">
                  <Upload className="h-3.5 w-3.5 text-sky-800 dark:text-sky-400" />
                  <span>
                    {fileName
                      ? `File: ${fileName}`
                      : "Choose .csv, .xlsx, or .json file"}
                  </span>
                  <input
                    type="file"
                    accept=".csv,.json,.txt,.xlsx"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  data-testid="load-sample-two-site-csv-btn"
                  onClick={() => {
                    setFileName("two-site-manufacturer-sample.csv");
                    setXlsxBase64(null);
                    setConfirmDefaultSite(false);
                    setSelectedDefaultSiteId("");
                    setRawInput(SAMPLE_TWO_SITE_CSV);
                    setImportResult(null);
                    setImportError(null);
                  }}
                  className="text-xs font-medium text-[#046C4E] dark:text-emerald-400 hover:text-[#065F46] dark:hover:text-emerald-300 cursor-pointer"
                >
                  Load Sample CSV (2-site)
                </button>
              </div>

              {/* Templates: Full Network, Suppliers, Buyers */}
              <div
                data-testid="import-templates-bar"
                className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-3 space-y-2"
              >
                <div className="text-[11px] font-semibold text-[#11181C] dark:text-slate-200">
                  Download Spreadsheet Templates
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="template-network-csv"
                    onClick={() => void handleDownloadTemplate("network", "csv")}
                    disabled={downloadingTemplate !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#B3DFD0] dark:border-emerald-500/40 bg-[#E6F4EF] dark:bg-emerald-500/10 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/20 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-[#046C4E] dark:text-emerald-200 cursor-pointer"
                  >
                    {downloadingTemplate === "network-csv" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    <span>Full Network (Sites + Suppliers + Buyers) .csv</span>
                  </button>
                  <button
                    type="button"
                    data-testid="template-network-xlsx"
                    onClick={() => void handleDownloadTemplate("network", "xlsx")}
                    disabled={downloadingTemplate !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#B3DFD0] dark:border-emerald-500/40 bg-[#E6F4EF] dark:bg-emerald-500/10 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/20 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-[#046C4E] dark:text-emerald-200 cursor-pointer"
                  >
                    {downloadingTemplate === "network-xlsx" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    <span>Full Network .xlsx</span>
                  </button>
                  <button
                    type="button"
                    data-testid="template-suppliers-csv"
                    onClick={() => void handleDownloadTemplate("suppliers", "csv")}
                    disabled={downloadingTemplate !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-[#11181C] dark:text-slate-200 cursor-pointer"
                  >
                    {downloadingTemplate === "suppliers-csv" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3 text-sky-800 dark:text-sky-400" />
                    )}
                    <span>Suppliers (.csv)</span>
                  </button>
                  <button
                    type="button"
                    data-testid="template-suppliers-xlsx"
                    onClick={() => void handleDownloadTemplate("suppliers", "xlsx")}
                    disabled={downloadingTemplate !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-[#11181C] dark:text-slate-200 cursor-pointer"
                  >
                    {downloadingTemplate === "suppliers-xlsx" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3 text-sky-800 dark:text-sky-400" />
                    )}
                    <span>Suppliers (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    data-testid="template-buyers-csv"
                    onClick={() => void handleDownloadTemplate("buyers", "csv")}
                    disabled={downloadingTemplate !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-indigo-800 dark:text-indigo-200 cursor-pointer"
                  >
                    {downloadingTemplate === "buyers-csv" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    <span>Buyers / Clients (.csv)</span>
                  </button>
                  <button
                    type="button"
                    data-testid="template-buyers-xlsx"
                    onClick={() => void handleDownloadTemplate("buyers", "xlsx")}
                    disabled={downloadingTemplate !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-indigo-800 dark:text-indigo-200 cursor-pointer"
                  >
                    {downloadingTemplate === "buyers-xlsx" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    <span>Buyers / Clients (.xlsx)</span>
                  </button>
                </div>
              </div>

              <textarea
                aria-label="Bulk import CSV or JSON data"
                data-testid="bulk-import-textarea"
                value={rawInput}
                onChange={(e) => {
                  setXlsxBase64(null);
                  setRawInput(e.target.value);
                  setConfirmDefaultSite(false);
                  setSelectedDefaultSiteId("");
                  setImportResult(null);
                  setImportError(null);
                }}
                rows={6}
                placeholder="Paste Full Network CSV (recordType=FACILITY/LANE), Suppliers CSV (supplier_name), Buyers CSV (buyer_name), or JSON..."
                className="w-full rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900 p-3 font-mono text-[11px] text-[#11181C] dark:text-slate-200 placeholder:text-slate-600 focus:border-[#047857] dark:focus:border-emerald-500 focus:outline-none"
              />

              {/* Live Preview (Client-Side Format + Server-Side Dry-Run Breakdown) */}
              {preview && !importResult && (
                <div
                  data-testid="import-preview-panel"
                  className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
                      <span>Preview</span>
                      {previewLoading && (
                        <Loader2 className="h-3 w-3 animate-spin text-sky-600 dark:text-sky-400" />
                      )}
                    </span>
                    <span
                      className={`font-mono text-[11px] px-2 py-0.5 rounded ${
                        preview.format === "invalid"
                          ? "bg-[#FDF2F2] dark:bg-red-500/15 text-[#B42318] dark:text-red-300"
                          : "bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300"
                      }`}
                    >
                      {preview.summary}
                    </span>
                  </div>
                  {preview.error ? (
                    <p className="text-xs text-[#B42318] dark:text-red-300">
                      {preview.error}
                    </p>
                  ) : (
                    <>
                      {(preview.ownSiteCount > 0 ||
                        preview.supplierCount > 0 ||
                        preview.clientCount > 0 ||
                        preview.inboundLaneCount > 0 ||
                        preview.outboundLaneCount > 0) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 font-medium">
                            {preview.ownSiteCount} owned site{preview.ownSiteCount === 1 ? "" : "s"}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 font-medium">
                            {preview.supplierCount} supplier{preview.supplierCount === 1 ? "" : "s"}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 font-medium">
                            {preview.clientCount} buyer{preview.clientCount === 1 ? "" : "s"}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300 font-mono">
                            {preview.inboundLaneCount} inbound · {preview.outboundLaneCount} outbound
                          </span>
                        </div>
                      )}

                      {/* Approximate Location Notice */}
                      {preview.approximateLocationCount > 0 && (
                        <div
                          data-testid="import-approx-location-notice"
                          className="rounded-lg border border-[#F2D59B] dark:border-amber-500/35 bg-[#FEF7E6] dark:bg-amber-950/30 px-2.5 py-2 text-[11px] text-[#9A5B00] dark:text-amber-200 flex items-start gap-2"
                        >
                          <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>
                            <strong>
                              {preview.approximateLocationCount} approximate location
                              {preview.approximateLocationCount === 1 ? "" : "s"} (HQ estimated):
                            </strong>{" "}
                            {preview.approximateSiteNames.slice(0, 4).join(", ")}
                            {preview.approximateSiteNames.length > 4
                              ? ` +${preview.approximateSiteNames.length - 4} more`
                              : ""}{" "}
                            will use country centroids until exact coordinates are added.
                          </span>
                        </div>
                      )}

                      {/* Route-to-Owned-Site Connections Preview */}
                      {preview.routeConnections.length > 0 && (
                        <div
                          data-testid="import-route-connections-preview"
                          className="space-y-1"
                        >
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#59656C] dark:text-slate-400">
                            Route Connections Preview
                          </div>
                          <ul className="space-y-1 max-h-28 overflow-y-auto text-[11px]">
                            {preview.routeConnections.slice(0, 8).map((conn, idx) => (
                              <li
                                key={idx}
                                className="flex items-center justify-between gap-2 rounded border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/80 px-2 py-1"
                              >
                                <span className="truncate text-[#11181C] dark:text-slate-200">
                                  {conn.fromLabel} → {conn.toLabel}
                                </span>
                                <span
                                  className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded ${
                                    conn.direction === "OUTBOUND"
                                      ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200"
                                      : "bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-200"
                                  }`}
                                >
                                  {conn.direction}
                                </span>
                              </li>
                            ))}
                            {preview.routeConnections.length > 8 && (
                              <li className="text-[10px] text-[#59656C] dark:text-slate-400 pl-1">
                                +{preview.routeConnections.length - 8} more route(s)
                              </li>
                            )}
                          </ul>
                        </div>
                      )}

                      {previewSummary && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                            <div
                              data-testid="preview-create-count"
                              className="rounded-lg border border-[#B3DFD0] dark:border-emerald-500/30 bg-[#E6F4EF] dark:bg-emerald-500/10 p-2"
                            >
                              <span className="block text-[#046C4E] dark:text-emerald-300 font-semibold">
                                Will create
                              </span>
                              <span className="font-mono text-[#11181C] dark:text-slate-100">
                                {previewSummary.createdFacilities} fac ·{" "}
                                {previewSummary.createdLanes} lanes
                              </span>
                            </div>
                            <div
                              data-testid="preview-update-count"
                              className="rounded-lg border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 p-2"
                            >
                              <span className="block text-sky-800 dark:text-sky-300 font-semibold">
                                Will update
                              </span>
                              <span className="font-mono text-[#11181C] dark:text-slate-100">
                                {previewSummary.updatedFacilities} fac ·{" "}
                                {previewSummary.updatedLanes} lanes
                              </span>
                            </div>
                            <div
                              data-testid="preview-skip-count"
                              className="rounded-lg border border-[#E2E5E1] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-900 p-2"
                            >
                              <span className="block text-[#59656C] dark:text-slate-400 font-semibold">
                                Will skip
                              </span>
                              <span className="font-mono text-[#11181C] dark:text-slate-200">
                                {previewSummary.skippedFacilities} fac ·{" "}
                                {previewSummary.skippedLanes} lanes
                              </span>
                            </div>
                            <div
                              data-testid="preview-reject-count"
                              className={`rounded-lg border p-2 ${
                                previewSummary.rejectedRows > 0
                                  ? "border-[#F2D59B] dark:border-amber-500/35 bg-[#FEF7E6] dark:bg-amber-950/40"
                                  : "border-[#E2E5E1] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-900"
                              }`}
                            >
                              <span
                                className={`block font-semibold ${
                                  previewSummary.rejectedRows > 0
                                    ? "text-[#9A5B00] dark:text-amber-300"
                                    : "text-[#59656C] dark:text-slate-400"
                                }`}
                              >
                                Will reject
                              </span>
                              <span className="font-mono text-[#11181C] dark:text-slate-100">
                                {previewSummary.rejectedRows} row
                                {previewSummary.rejectedRows === 1 ? "" : "s"}
                              </span>
                            </div>
                          </div>

                          {previewSummary.errors.length > 0 && (
                            <div className="rounded-lg border border-[#F2D59B] dark:border-amber-500/30 bg-[#FEF7E6] dark:bg-amber-950/40 p-2.5 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9A5B00] dark:text-amber-300">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  <span>
                                    {previewSummary.errors.length} row
                                    {previewSummary.errors.length === 1
                                      ? ""
                                      : "s"}{" "}
                                    will be rejected:
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  data-testid="preview-export-errors-btn"
                                  onClick={() =>
                                    handleExportErrorsCsv(previewSummary.errors)
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-[#E5BE6A] dark:border-amber-500/40 bg-white dark:bg-slate-900 hover:bg-[#FFFDF6] dark:hover:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-[#9A5B00] dark:text-amber-200 cursor-pointer"
                                >
                                  <Download className="h-3 w-3" />
                                  <span>Export Errors (CSV)</span>
                                </button>
                              </div>
                              <ul className="space-y-0.5 text-[11px] text-[#9A5B00] dark:text-amber-200/90 font-mono max-h-24 overflow-y-auto break-words">
                                {previewSummary.errors.map((err, idx) => (
                                  <li key={`${err.row}-${idx}`}>
                                    Row {err.row} ({err.entity}
                                    {err.field ? `.${err.field}` : ""}):{" "}
                                    {err.message}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                      <pre className="overflow-x-auto text-[10px] font-mono text-[#59656C] dark:text-slate-400 leading-relaxed">
                        {preview.previewLines.join("\n")}
                      </pre>
                    </>
                  )}
                </div>
              )}

              {importError && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#F6C8C4] dark:border-red-500/40 bg-[#FDF2F2] dark:bg-red-500/10 p-3 text-xs text-[#B42318] dark:text-red-200 break-words"
                >
                  {importError}
                </div>
              )}

              {importResult && (
                <div
                  data-testid="import-result-panel"
                  className="rounded-xl border border-[#B3DFD0] dark:border-emerald-500/35 bg-[#E6F4EF] dark:bg-emerald-500/10 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#046C4E] dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 text-[#046C4E] dark:text-emerald-400 shrink-0" />
                    <span>
                      Import complete: {importResult.createdFacilities} facilit
                      {importResult.createdFacilities === 1 ? "y" : "ies"} and{" "}
                      {importResult.createdLanes} lane
                      {importResult.createdLanes === 1 ? "" : "s"} created
                      {importResult.updatedFacilities +
                        importResult.updatedLanes >
                      0
                        ? `, ${importResult.updatedFacilities + importResult.updatedLanes} updated`
                        : ""}
                      {importResult.skippedFacilities +
                        importResult.skippedLanes >
                      0
                        ? `, ${importResult.skippedFacilities + importResult.skippedLanes} unchanged skipped`
                        : ""}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div
                      data-testid="result-create-count"
                      className="rounded-lg border border-[#B3DFD0] dark:border-emerald-500/30 bg-white/80 dark:bg-slate-950/60 p-2"
                    >
                      <span className="block text-[#046C4E] dark:text-emerald-300 font-semibold">
                        Created
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-100">
                        {importResult.createdFacilities} fac ·{" "}
                        {importResult.createdLanes} lanes
                      </span>
                    </div>
                    <div
                      data-testid="result-update-count"
                      className="rounded-lg border border-sky-200 dark:border-sky-500/30 bg-white/80 dark:bg-slate-950/60 p-2"
                    >
                      <span className="block text-sky-800 dark:text-sky-300 font-semibold">
                        Updated
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-100">
                        {importResult.updatedFacilities} fac ·{" "}
                        {importResult.updatedLanes} lanes
                      </span>
                    </div>
                    <div
                      data-testid="result-skip-count"
                      className="rounded-lg border border-[#E2E5E1] dark:border-slate-700 bg-white/80 dark:bg-slate-950/60 p-2"
                    >
                      <span className="block text-[#59656C] dark:text-slate-400 font-semibold">
                        Skipped
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-200">
                        {importResult.skippedFacilities} fac ·{" "}
                        {importResult.skippedLanes} lanes
                      </span>
                    </div>
                    <div
                      data-testid="result-reject-count"
                      className="rounded-lg border border-[#E2E5E1] dark:border-slate-700 bg-white/80 dark:bg-slate-950/60 p-2"
                    >
                      <span className="block text-[#9A5B00] dark:text-amber-300 font-semibold">
                        Rejected
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-100">
                        {importResult.rejectedRows} row
                        {importResult.rejectedRows === 1 ? "" : "s"}
                      </span>
                    </div>
                  </div>

                  <div data-testid="import-success-summary" className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {importResult.createdOwnSites != null && importResult.createdOwnSites > 0 && (
                      <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 text-[#046C4E] dark:text-emerald-300 font-medium">
                        {importResult.createdOwnSites} owned site{importResult.createdOwnSites === 1 ? "" : "s"}
                      </span>
                    )}
                    {importResult.createdSuppliers != null && importResult.createdSuppliers > 0 && (
                      <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 text-sky-800 dark:text-sky-300 font-medium">
                        {importResult.createdSuppliers} supplier{importResult.createdSuppliers === 1 ? "" : "s"}
                      </span>
                    )}
                    {importResult.createdClients != null && importResult.createdClients > 0 && (
                      <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 text-indigo-800 dark:text-indigo-300 font-medium">
                        {importResult.createdClients} buyer{importResult.createdClients === 1 ? "" : "s"}
                      </span>
                    )}
                    {(importResult.createdInboundLanes != null || importResult.createdOutboundLanes != null) && (
                      <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 text-[#2C363C] dark:text-slate-300 font-mono">
                        {importResult.createdInboundLanes ?? 0} inbound · {importResult.createdOutboundLanes ?? 0} outbound
                      </span>
                    )}
                    {importResult.approximateLocationCount != null && importResult.approximateLocationCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-[#FEF7E6] dark:bg-amber-500/15 text-[#9A5B00] dark:text-amber-300 font-medium">
                        {importResult.approximateLocationCount} approximate location{importResult.approximateLocationCount === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                  {!coverageReady && (
                    <p className="text-[11px]">The workspace could not be refreshed. Reload the page to review imported route links.</p>
                  )}
                  {coverageReady && (linkCoverage.inboundTotal > 0 || linkCoverage.outboundTotal > 0) && (
                    <div
                      data-testid="import-link-coverage"
                      className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${
                        missingInbound || missingOutbound
                          ? "border-[#F2D59B] dark:border-amber-500/30 bg-[#FEF7E6] dark:bg-amber-950/30 text-[#9A5B00] dark:text-amber-200"
                          : "border-[#B3DFD0] dark:border-emerald-500/30 bg-[#E6F4EF] dark:bg-emerald-950/20 text-[#046C4E] dark:text-emerald-200"
                      }`}
                    >
                      <p data-testid="import-link-coverage-inbound">
                        {linkCoverage.inboundLinked}/{linkCoverage.inboundTotal} inbound and internal routes in this workspace linked to product inputs
                      </p>
                      <p data-testid="import-link-coverage-outbound">
                        {linkCoverage.outboundLinked}/{linkCoverage.outboundTotal} outbound routes in this workspace linked to products
                      </p>
                      {(missingInbound || missingOutbound) && (
                        <p>Unlinked routes can leave buyer exposure incomplete.</p>
                      )}
                      {onOpenInboundRoute && (
                        <InboundRouteLinks
                          lanes={linkCoverage.unlinkedInboundLanes}
                          facilities={facilities}
                          onOpenRoute={(lane) => {
                            onClose();
                            onOpenInboundRoute(lane);
                          }}
                        />
                      )}
                      {missingOutbound && onOpenProductBuyerLinker && (
                        <button
                          type="button"
                          data-testid="import-link-routes-btn"
                          onClick={() => {
                            onClose();
                            onOpenProductBuyerLinker();
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#F2D59B] dark:border-amber-500/40 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-[#9A5B00] dark:text-amber-200 hover:bg-[#F9FAF8] dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Link outbound buyer lanes in Hub
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                    <span className="text-[#046C4E] dark:text-emerald-200 font-medium">
                      Next step:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenHub?.();
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#B3DFD0] dark:border-emerald-500/40 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-[#046C4E] dark:text-emerald-200 hover:bg-[#F9FAF8] dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Inspect in Network Hub
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    {onOpenMap && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenMap();
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-sky-200 dark:border-sky-500/40 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-sky-800 dark:text-sky-200 hover:bg-sky-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        View on Supply Map
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  {importResult.errors.length > 0 && (
                    <div className="rounded-lg border border-[#F2D59B] dark:border-amber-500/30 bg-[#FEF7E6] dark:bg-amber-950/40 p-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9A5B00] dark:text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {importResult.errors.length} row issue
                            {importResult.errors.length === 1 ? "" : "s"}{" "}
                            rejected:
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid="result-export-errors-btn"
                          onClick={() =>
                            handleExportErrorsCsv(importResult.errors)
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#E5BE6A] dark:border-amber-500/40 bg-white dark:bg-slate-900 hover:bg-[#FFFDF6] dark:hover:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-[#9A5B00] dark:text-amber-200 cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>Export Errors (CSV)</span>
                        </button>
                      </div>
                      <ul className="space-y-0.5 text-[11px] text-[#9A5B00] dark:text-amber-200/90 font-mono max-h-28 overflow-y-auto break-words">
                        {importResult.errors.map((err, idx) => (
                          <li key={`${err.row}-${idx}`}>
                            Row {err.row} ({err.entity}
                            {err.field ? `.${err.field}` : ""}): {err.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="sticky bottom-0 z-10 -mx-3.5 sm:-mx-5 -mb-3.5 sm:-mb-5 px-3.5 sm:px-5 pb-3.5 sm:pb-5 pt-2 space-y-2 bg-white dark:bg-slate-950 border-t border-[#E2E5E1] dark:border-slate-800 max-h-[55dvh] overflow-y-auto">
              {!importResult && (
                <div
                  data-testid="import-decision-panel"
                  className="space-y-2"
                >
                  {(showSiteSelector || needsDefaultSiteConfirmation) && (
                    <div
                      data-testid="import-default-site-warning"
                      className="rounded-lg border border-[#F2D59B] dark:border-amber-500/40 bg-[#FEF7E6] dark:bg-amber-950/35 p-3 space-y-2 text-[11px] text-[#9A5B00] dark:text-amber-200"
                    >
                      {showSiteSelector && (
                        <select
                          aria-label="Default owned site for imported routes"
                          data-testid="default-owned-site-select"
                          value={selectedSite?.facilityId ?? ""}
                          onChange={(e) => {
                            setSelectedDefaultSiteId(e.target.value);
                            setConfirmDefaultSite(false);
                          }}
                          className="w-full rounded-lg border border-[#F2D59B] dark:border-amber-500/40 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                        >
                          <option value="">Choose an owned site</option>
                          {existingOwnSites.map((site) => (
                            <option key={site.facilityId} value={site.facilityId}>
                              {site.name} ({site.countryCode})
                            </option>
                          ))}
                        </select>
                      )}
                      {needsDefaultSiteConfirmation && (
                        <label className="flex items-center gap-2 cursor-pointer font-medium">
                          <input
                            type="checkbox"
                            data-testid="confirm-default-site-checkbox"
                            checked={confirmDefaultSite}
                            onChange={(e) => setConfirmDefaultSite(e.target.checked)}
                            className="accent-amber-600"
                          />
                          <span>
                      Confirm creating "{organization.name} HQ" at an approximate location
                      {preview && preview.defaultSiteRouteCount > 0
                        ? ` — about ${preview.defaultSiteRouteCount} route${preview.defaultSiteRouteCount === 1 ? "" : "s"} will connect to it (estimate; rows the server rejects are excluded)`
                        : preview?.format === "xlsx"
                          ? " — routes in this file without an owned site will connect to it"
                          : ""}
                    </span>
                        </label>
                      )}
                    </div>
                  )}
                  <p
                    id="import-status"
                    data-testid="import-status"
                    role="status"
                    aria-live="polite"
                    className={`text-[11px] ${previewError ? "text-[#B42318] dark:text-red-300" : "text-[#59656C] dark:text-slate-300"}`}
                  >
                    {importStatusMessage}
                  </p>
                  {previewError && !ownedSiteReason && !previewLoading && (
                    <button
                      type="button"
                      data-testid="retry-preview-btn"
                      onClick={() => {
                        setServerPreview(null);
                        setPreviewRetry((n) => n + 1);
                      }}
                      className="rounded-lg border border-[#E2E5E1] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-[#2C363C] dark:text-slate-200 cursor-pointer"
                    >
                      Retry preview
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-[#2C363C] dark:text-slate-300 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  data-testid="run-bulk-import-btn"
                  onClick={handleRunImport}
                  disabled={
                    importing ||
                    !previewSummary
                  }
                  aria-describedby="import-status"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 cursor-pointer"
                >
                  {importing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>Import into Workspace</span>
                </button>
              </div>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/40 px-3.5 py-2.5 text-[11px] text-[#59656C] dark:text-slate-400 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#046C4E] dark:text-emerald-400 shrink-0" />
                <span>
                  Exports include only your organization&apos;s own entered
                  network and strictly anonymized CSRD aggregates — never any
                  hidden Tier-2+ partner identities or coordinates.
                </span>
              </div>

              {exportError && (
                <div className="rounded-lg border border-[#F6C8C4] dark:border-red-500/40 bg-[#FDF2F2] dark:bg-red-500/10 p-3 text-xs text-[#B42318] dark:text-red-200">
                  {exportError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Export JSON */}
                <div className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="h-8 w-8 rounded-lg bg-sky-50 dark:bg-sky-500/15 border border-sky-200 dark:border-sky-500/30 flex items-center justify-center text-sky-800 dark:text-sky-400">
                      <FileJson className="h-4 w-4" />
                    </div>
                    <h3 className="text-xs font-semibold text-[#11181C] dark:text-white">
                      Network Export (JSON)
                    </h3>
                    <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                      Complete structured snapshot of your products, materials,
                      facilities, and supply lanes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    disabled={exportingKind !== null}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-200 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/15 hover:bg-sky-100 dark:hover:bg-sky-500/25 disabled:opacity-60 px-3 py-2 text-xs font-medium text-sky-800 dark:text-sky-200 cursor-pointer"
                  >
                    {exportingKind === "json" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Download JSON</span>
                  </button>
                </div>

                {/* Export CSV */}
                <div className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="h-8 w-8 rounded-lg bg-teal-50 dark:bg-teal-500/15 border border-teal-200 dark:border-teal-500/30 flex items-center justify-center text-teal-800 dark:text-teal-400">
                      <FileSpreadsheet className="h-4 w-4" />
                    </div>
                    <h3 className="text-xs font-semibold text-[#11181C] dark:text-white">
                      Network Export (CSV)
                    </h3>
                    <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                      Spreadsheet-ready CSV of your facilities and lanes. Products, inputs, and their associations require JSON.
                      (round-trip compatible with Bulk Import).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    disabled={exportingKind !== null}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 dark:border-teal-500/40 bg-teal-50 dark:bg-teal-500/15 hover:bg-teal-100 dark:hover:bg-teal-500/25 disabled:opacity-60 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-200 cursor-pointer"
                  >
                    {exportingKind === "csv" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Download CSV</span>
                  </button>
                </div>

                {/* CSRD Executive Report */}
                <div className="rounded-xl border border-[#B3DFD0] dark:border-emerald-500/30 bg-[#E6F4EF] dark:bg-emerald-500/5 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="h-8 w-8 rounded-lg bg-[#E6F4EF] dark:bg-emerald-500/15 border border-[#B3DFD0] dark:border-emerald-500/30 flex items-center justify-center text-[#046C4E] dark:text-emerald-400">
                      <FileText className="h-4 w-4" />
                    </div>
                    <h3 className="text-xs font-semibold text-[#11181C] dark:text-white">
                      CSRD Risk &amp; ESG Report (structured JSON)
                    </h3>
                    <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                      Machine-readable JSON file of Scope 1/2/3 disclosures,
                      verified coverage, and prioritized actions for internal
                      analysis or system integration. For external sharing, use
                      the external PDF in the Executive Dashboard (redacted).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadCsrdReport}
                    disabled={exportingKind !== null || !csrdPreview}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 disabled:opacity-60 px-3 py-2 text-xs font-semibold text-white dark:text-slate-950 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download CSRD Report (JSON)</span>
                  </button>
                </div>
              </div>

              {csrdPreviewLoading && (
                <p className="text-xs text-[#59656C] dark:text-slate-400" role="status">
                  Checking data quality…
                </p>
              )}
              {csrdPreviewError !== undefined && (
                <div className="space-y-1 text-xs text-[#B42318] dark:text-red-200">
                  <p role="alert">Data-quality summary unavailable: {csrdPreviewError}</p>
                  <button
                    type="button"
                    className="cursor-pointer font-semibold underline"
                    onClick={() => setCsrdPreviewAttempt((attempt) => attempt + 1)}
                  >
                    Retry data-quality summary
                  </button>
                </div>
              )}
              {csrdPreview && (
                <div
                  data-testid="csrd-data-quality"
                  className="rounded-xl border border-[#F2D59B] dark:border-amber-500/30 bg-[#FEF7E6] dark:bg-amber-500/5 p-3 text-[11px] space-y-1"
                >
                  <p className="font-semibold text-[#9A5B00] dark:text-amber-200">
                    Data quality before you download
                  </p>
                  <ul className="list-disc pl-4 text-[#11181C] dark:text-slate-200 space-y-0.5">
                    <li>
                      {csrdPreview.csrdDisclosures.scope1Status === "MISSING" ||
                      csrdPreview.csrdDisclosures.scope2Status === "MISSING"
                        ? `Missing organization-reported totals for ${[
                            csrdPreview.csrdDisclosures.scope1Status === "MISSING" ? "Scope 1" : null,
                            csrdPreview.csrdDisclosures.scope2Status === "MISSING" ? "Scope 2" : null,
                          ]
                            .filter(Boolean)
                            .join(" and ")} emissions.`
                        : "Organization totals are reported for Scope 1 and Scope 2 emissions."}
                    </li>
                    <li>
                      {csrdPreview.verifiedPartnerCoverage.totalTier1Suppliers === 0
                        ? "No active direct suppliers in this report."
                        : `Verified coverage: ${csrdPreview.verifiedPartnerCoverage.verifiedTier1Suppliers} of ${csrdPreview.verifiedPartnerCoverage.totalTier1Suppliers} active direct supplier sites verified.`}
                    </li>
                    <li>
                      {csrdPreview.analytics.esg.upstreamScope3Tco2e > 0
                        ? `${csrdPreview.csrdDisclosures.primaryDataSharePct ?? 0}% of Scope 3 purchased goods and services emissions use primary data (PCAF scores 1–2).`
                        : "No Scope 3 purchased goods and services emissions in this report."}
                      {exposure && exposure.baseEur !== null
                        ? ` Financial exposure is ${
                            {
                              CONTRACTED: "based on contracts",
                              IMPORTED: "based on imported figures",
                              HYBRID: "partly contract/imported figures and partly estimated",
                              ESTIMATED: "estimated",
                            }[exposure.confidenceBadge]
                          }.`
                        : ""}
                    </li>
                  </ul>
                </div>
              )}

              {csrdPreview && (
                <div className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#11181C] dark:text-white">
                      CSRD Executive Summary Preview
                    </span>
                    <span className="font-mono text-[11px] text-[#046C4E] dark:text-emerald-300">
                      Resilience {csrdPreview.analytics.resilienceScore}/100 ·{" "}
                      {csrdPreview.csrdDisclosures.totalReportedTco2e} tCO2e
                    </span>
                  </div>
                  {csrdPreview.analytics.esg.includesDemoData && (
                    <p className="text-xs">Demo data included. For illustration only.</p>
                  )}
                  {periodExposure && (
                    <p className="text-xs">
                      Scope 3 activity window {exposure.windowStart} to {exposure.windowEndExclusive} (end excluded).
                      Combined footprint includes annual Scope 1 and 2.
                    </p>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded-lg bg-[#F9FAF8] dark:bg-slate-950 border border-[#E2E5E1] dark:border-slate-800 p-2">
                      <span className="block text-[#59656C] dark:text-slate-500">Org Scope 1/2 totals</span>
                      <span className="font-mono text-[#11181C] dark:text-slate-200">
                        {csrdPreview.csrdDisclosures.scope1Status} /{" "}
                        {csrdPreview.csrdDisclosures.scope2Status}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#F9FAF8] dark:bg-slate-950 border border-[#E2E5E1] dark:border-slate-800 p-2">
                      <span className="block text-[#59656C] dark:text-slate-500">
                        Verified Partners
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-200">
                        {csrdPreview.verifiedPartnerCoverage.totalTier1Suppliers > 0
                          ? `${csrdPreview.verifiedPartnerCoverage.verifiedCoveragePct}% of active direct supplier sites`
                          : "No active direct suppliers"}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#F9FAF8] dark:bg-slate-950 border border-[#E2E5E1] dark:border-slate-800 p-2">
                      <span className="block text-[#59656C] dark:text-slate-500">
                        Scope 3 Total
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-200">
                        {(
                          csrdPreview.analytics.esg.upstreamScope3Tco2e +
                          csrdPreview.analytics.esg.transportScope3Tco2e
                        ).toFixed(1)}{" "}
                        tCO2e
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#F9FAF8] dark:bg-slate-950 border border-[#E2E5E1] dark:border-slate-800 p-2">
                      <span className="block text-[#59656C] dark:text-slate-500">Top Actions</span>
                      <span className="font-mono text-[#11181C] dark:text-slate-200">
                        {csrdPreview.topRecommendedActions.length} prioritized
                      </span>
                    </div>
                  </div>
                  {exposure && (
                    <div className="rounded-lg border border-[#F2D59B] dark:border-amber-500/30 bg-[#FEF7E6] dark:bg-amber-500/5 p-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#9A5B00] dark:text-amber-200">
                        Financial Exposure ({exposure.confidenceBadge})
                      </span>
                      <span className="font-mono text-[#11181C] dark:text-slate-200">
                        {periodExposure ? "Base period loss" : "Base EAL"}:{" "}
                        {exposure.baseEur !== null
                          ? `€${Math.round(exposure.baseEur).toLocaleString("en-US")}${periodExposure ? "" : "/yr"}`
                          : "Unpriced"}{" "}
                        · VaR p90:{" "}
                        {exposure.varP90Eur !== null
                          ? `€${Math.round(exposure.varP90Eur).toLocaleString("en-US")}`
                          : "—"}
                        {exposure.renewalCliffCount > 0
                          ? ` · ${exposure.renewalCliffCount} renewal cliff(s)`
                          : ""}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
