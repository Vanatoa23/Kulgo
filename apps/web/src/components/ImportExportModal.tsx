import type {
  BulkImportSummary,
  ExecutiveReport,
  FinancialViewMode,
  Organization,
} from "@kulgo/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  bulkImportWorkspace,
  downloadAuthenticatedTemplate,
  exportWorkspaceCsv,
  exportWorkspaceJson,
  getExecutiveReport,
  previewBulkImportWorkspace,
} from "../lib/api.js";
import { buildImportErrorsCsv } from "../lib/import-errors-csv.js";

export interface ImportExportModalProps {
  open: boolean;
  organization: Organization;
  activeProductId: string | null;
  activeInputId: string | null;
  financialWindow?: {
    viewMode: FinancialViewMode;
    windowStart?: string;
    windowEndExclusive?: string;
  };
  onClose: () => void;
  onImported: () => void;
}

type ModalTab = "import" | "export";

const SAMPLE_CSV = [
  "recordType,refKey,name,kind,countryCode,lat,lng,isOwnFacility,sector,esgBadges,estimatedScope12Tco2e,fromFacility,toFacility,materialCategory,transportMode,volumeSharePct,annualVolume,volumeUnit,annualSpendEur,riskStatus",
  "FACILITY,hq-ee,Tallinn Main Assembly,HQ,EE,59.4370,24.7536,true,Electronics,ISO 14001|RE100,180,,,,,,,,,",
  "FACILITY,sup-fi,Helsinki Precision Metals,FACTORY,FI,60.1699,24.9384,false,Metals,EcoVadis Gold,140,,,,,,,,,",
  "LANE,,,,,,,,,,,sup-fi,hq-ee,Aluminum Housings,SEA,100,450,TONNES,620000,GREEN",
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

interface ParsedPreview {
  format: "csv" | "json" | "xlsx" | "invalid";
  summary: string;
  previewLines: string[];
  error?: string;
}

function buildInputPreview(rawText: string): ParsedPreview | null {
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
      };
    } catch {
      return {
        format: "invalid",
        summary: "Invalid JSON syntax",
        previewLines: [],
        error: "Could not parse JSON payload. Check syntax and try again.",
      };
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const dataRowCount = Math.max(0, lines.length - 1);
  return {
    format: "csv",
    summary: `CSV detected: ${dataRowCount} data row${dataRowCount === 1 ? "" : "s"}`,
    previewLines: lines.slice(0, 6),
  };
}

export function ImportExportModal({
  open,
  organization,
  activeProductId,
  activeInputId,
  financialWindow,
  onClose,
  onImported,
}: ImportExportModalProps) {
  const [tab, setTab] = useState<ModalTab>("import");
  const [rawInput, setRawInput] = useState("");
  const [xlsxBase64, setXlsxBase64] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [downloadingTemplate, setDownloadingTemplate] = useState<
    "xlsx" | "csv" | null
  >(null);

  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<BulkImportSummary | null>(
    null,
  );
  const [importError, setImportError] = useState<string | null>(null);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSummary, setPreviewSummary] =
    useState<BulkImportSummary | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewReqSeq = useRef(0);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const [exportingKind, setExportingKind] = useState<
    "json" | "csv" | "csrd" | null
  >(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [csrdPreview, setCsrdPreview] = useState<ExecutiveReport | null>(null);
  const exposure = csrdPreview?.financialExposure;
  const periodExposure = exposure?.viewMode === "PERIOD_WINDOW";

  const preview = useMemo<ParsedPreview | null>(() => {
    if (xlsxBase64 && fileName) {
      return {
        format: "xlsx",
        summary: `Excel (.xlsx) file ready to import: ${fileName}`,
        previewLines: [
          `Excel (.xlsx) file ready to import: ${fileName}`,
        ],
      };
    }
    return buildInputPreview(rawInput);
  }, [rawInput, xlsxBase64, fileName]);

  // Debounced server-side dry-run preview so customers see exact created/updated/skipped/rejected counts before committing
  useEffect(() => {
    if (!open || tab !== "import") {
      return;
    }
    const trimmed = rawInput.trim();
    if (!xlsxBase64 && !trimmed) {
      setPreviewSummary(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    if (preview?.format === "invalid") {
      setPreviewSummary(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    const reqId = ++previewReqSeq.current;
    setPreviewLoading(true);
    setPreviewError(null);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          let summary: BulkImportSummary;
          if (xlsxBase64) {
            summary = await previewBulkImportWorkspace({ xlsxBase64 });
          } else if (trimmed.startsWith("{")) {
            const parsed = JSON.parse(trimmed) as {
              products?: unknown[];
              inputs?: unknown[];
              exportVersion?: "1.0";
              facilities?: unknown[];
              lanes?: unknown[];
              csv?: string;
            };
            summary = await previewBulkImportWorkspace(parsed);
          } else {
            summary = await previewBulkImportWorkspace({ csv: trimmed });
          }
          if (previewReqSeq.current === reqId) {
            setPreviewSummary(summary);
            setPreviewError(null);
          }
        } catch (err) {
          if (previewReqSeq.current === reqId) {
            setPreviewSummary(null);
            setPreviewError(
              err instanceof Error ? err.message : "Failed to preview import.",
            );
          }
        } finally {
          if (previewReqSeq.current === reqId) {
            setPreviewLoading(false);
          }
        }
      })();
    }, xlsxBase64 ? 50 : 350);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, tab, rawInput, xlsxBase64, preview?.format]);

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

  const handleDownloadSupplierTemplate = async (format: "xlsx" | "csv") => {
    setDownloadingTemplate(format);
    setImportError(null);
    try {
      if (format === "xlsx") {
        await downloadAuthenticatedTemplate(
          "/api/v1/workspace/templates/suppliers.xlsx",
          "kulgo-supplier-onboarding-template.xlsx",
        );
      } else {
        await downloadAuthenticatedTemplate(
          "/api/v1/workspace/templates/suppliers.csv",
          "kulgo-supplier-onboarding-template.csv",
        );
      }
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : `Failed to download .${format} supplier template.`,
      );
    } finally {
      setDownloadingTemplate(null);
    }
  };

  const handleRunImport = async () => {
    const trimmed = rawInput.trim();
    if (!xlsxBase64 && !trimmed) {
      setImportError("Upload a CSV/XLSX/JSON file or paste data to import.");
      return;
    }

    setImporting(true);
    setImportError(null);
    setImportResult(null);

    try {
      let result: BulkImportSummary;
      if (xlsxBase64) {
        result = await bulkImportWorkspace({ xlsxBase64 });
      } else if (trimmed.startsWith("{")) {
        const parsed = JSON.parse(trimmed) as {
          facilities?: unknown[];
          lanes?: unknown[];
          csv?: string;
        };
        result = await bulkImportWorkspace(parsed);
      } else {
        result = await bulkImportWorkspace({ csv: trimmed });
      }
      setImportResult(result);
      onImported();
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

  const handleDownloadCsrdReport = async () => {
    setExportingKind("csrd");
    setExportError(null);
    try {
      const report = await getExecutiveReport({
        productId: activeProductId ?? undefined,
        inputId: activeInputId ?? undefined,
        ...financialWindow,
      });
      setCsrdPreview(report);
      triggerBrowserDownload(
        `kulgo-csrd-report-${safeSlug}.json`,
        JSON.stringify(report, null, 2),
        "application/json",
      );
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : "Failed to generate CSRD Executive Report.",
      );
    } finally {
      setExportingKind(null);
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
            onClick={() => setTab("import")}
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
            onClick={() => setTab("export")}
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
                  onClick={() => {
                    setFileName("sample-network.csv");
                    setXlsxBase64(null);
                    setRawInput(SAMPLE_CSV);
                    setImportResult(null);
                    setImportError(null);
                  }}
                  className="text-xs font-medium text-[#046C4E] dark:text-emerald-400 hover:text-[#065F46] dark:hover:text-emerald-300 cursor-pointer"
                >
                  Load Sample CSV
                </button>
              </div>

              {/* Supplier Onboarding Templates */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 px-3 py-2">
                <span className="text-[11px] font-medium text-[#59656C] dark:text-slate-400">
                  Templates:
                </span>
                <button
                  type="button"
                  onClick={() => void handleDownloadSupplierTemplate("xlsx")}
                  disabled={downloadingTemplate !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-[#11181C] dark:text-slate-200 cursor-pointer"
                >
                  {downloadingTemplate === "xlsx" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3 text-[#046C4E] dark:text-emerald-400" />
                  )}
                  <span>Supplier Onboarding Template (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadSupplierTemplate("csv")}
                  disabled={downloadingTemplate !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-[#11181C] dark:text-slate-200 cursor-pointer"
                >
                  {downloadingTemplate === "csv" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3 text-sky-800 dark:text-sky-400" />
                  )}
                  <span>Supplier Onboarding Template (.csv)</span>
                </button>
              </div>

              <textarea
                value={rawInput}
                onChange={(e) => {
                  setXlsxBase64(null);
                  setRawInput(e.target.value);
                  setImportResult(null);
                  setImportError(null);
                }}
                rows={7}
                placeholder="Paste CSV (with recordType=FACILITY / LANE) or JSON ({ facilities: [...], lanes: [...] }), or upload an .xlsx spreadsheet above..."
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
                      {previewError && (
                        <p className="text-[11px] text-[#B42318] dark:text-red-300">
                          {previewError}
                        </p>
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

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E5E1] dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-[#2C363C] dark:text-slate-300 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleRunImport}
                  disabled={
                    importing ||
                    (!xlsxBase64 && !rawInput.trim()) ||
                    preview?.format === "invalid"
                  }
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
                      CSRD Risk &amp; ESG Report
                    </h3>
                    <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                      Executive report combining Scope 1/2/3 disclosures,
                      verified coverage, and prioritized actions.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadCsrdReport}
                    disabled={exportingKind !== null}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 disabled:opacity-60 px-3 py-2 text-xs font-semibold text-white dark:text-slate-950 cursor-pointer"
                  >
                    {exportingKind === "csrd" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Download CSRD Report</span>
                  </button>
                </div>
              </div>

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
                      <span className="block text-[#59656C] dark:text-slate-500">Scope 1/2</span>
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
                        {csrdPreview.verifiedPartnerCoverage.verifiedTier1Suppliers}
                        /
                        {csrdPreview.verifiedPartnerCoverage.totalTier1Suppliers}{" "}
                        ({csrdPreview.verifiedPartnerCoverage.verifiedCoveragePct}
                        %)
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
