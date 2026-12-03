import type {
  AnalyticsSummary,
  Facility,
  FinancialViewMode,
  Organization,
} from "@kulgo/shared";
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  Coins,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Flame,
  Leaf,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { exportEsgLedgerCsv, getExecutiveReport } from "../lib/api.js";
import {
  downloadEsgExecutiveSummaryPdf,
  type PdfExportAudience,
} from "../lib/esgPdfExport.js";
import {
  formatAttributionMethod,
  formatCompliancePackLabel,
  formatConfidenceBadge,
} from "../lib/labels.js";
import { InfoTooltip } from "./InfoTooltip.js";

export type DashboardTab = "overview" | "financial" | "esg" | "compliance";

export interface ExecutiveDashboardPageProps {
  analytics: AnalyticsSummary | null;
  loading: boolean;
  organization: Organization;
  facilities: readonly Facility[];
  mappedRoutesCount?: number;
  activeProductId: string | null;
  activeInputId: string | null;
  financialViewMode: FinancialViewMode;
  periodWindowLabel?: string;
  periodWindowShortLabel?: string;
  windowStart?: string;
  windowEndExclusive?: string;
  activeRedDisruptions: number;
  activeAmberDisruptions: number;
  demoMatchedDisruptions?: number;
  onSelectFacility: (facilityId: string) => void;
  onOpenSimulator: () => void;
  onOpenDirectory: (capability?: string) => void;
  onOpenImportExport: () => void;
  onOpenSettings: () => void;
}

function formatEurCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}€${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}€${(abs / 1_000).toFixed(1)}k`;
  return `${sign}€${Math.round(abs).toLocaleString("en-US")}`;
}

function formatTco2e(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2)}k tCO2e`;
  return `${value.toFixed(1)} tCO2e`;
}

export function ExecutiveDashboardPage({
  analytics,
  loading,
  organization,
  facilities,
  mappedRoutesCount,
  activeProductId,
  activeInputId,
  financialViewMode,
  periodWindowLabel = "Pro-rated Period",
  periodWindowShortLabel,
  windowStart,
  windowEndExclusive,
  activeRedDisruptions,
  activeAmberDisruptions,
  demoMatchedDisruptions = 0,
  onSelectFacility,
  onOpenSimulator,
  onOpenDirectory,
  onOpenImportExport,
  onOpenSettings,
}: ExecutiveDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const facilitiesById = new Map(facilities.map((f) => [f.facilityId, f]));
  const reportFilters = {
    productId: activeProductId ?? undefined,
    inputId: activeInputId ?? undefined,
    viewMode: financialViewMode,
    ...(financialViewMode === "PERIOD_WINDOW" && windowStart && windowEndExclusive
      ? { windowStart, windowEndExclusive }
      : {}),
  };

  const handleDownloadPdf = (audience: PdfExportAudience) => {
    setExportMenuOpen(false);
    if (!analytics) return;
    setExportError(null);
    downloadEsgExecutiveSummaryPdf(organization, analytics, audience);
    setExportNotice(
      audience === "INTERNAL_NAMED"
        ? "Internal (Named) ESG Executive Summary PDF downloaded."
        : "External (Redacted) ESG Executive Summary PDF downloaded.",
    );
  };

  const handleDownloadCsv = async () => {
    setExportMenuOpen(false);
    setExportBusy("csv");
    setExportError(null);
    setExportNotice(null);
    try {
      const csv = await exportEsgLedgerCsv(reportFilters);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kulgo-esg-ledger-${analytics?.esg.factorMatrixVersion ?? "2026.1"}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setExportNotice("Auditor CSV Ledger downloaded.");
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Failed to export CSV ledger.",
      );
    } finally {
      setExportBusy(null);
    }
  };

  const handleDownloadJsonReport = async () => {
    setExportMenuOpen(false);
    setExportBusy("json");
    setExportError(null);
    setExportNotice(null);
    try {
      const report = await getExecutiveReport(reportFilters);
      const blob = new Blob([JSON.stringify(report, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kulgo-executive-report-${organization.slug}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setExportNotice("Structured JSON Executive Report downloaded.");
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Failed to export JSON report.",
      );
    } finally {
      setExportBusy(null);
    }
  };

  if (loading && !analytics) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#F9FAF8] dark:bg-slate-950 text-xs text-[#59656C] dark:text-slate-400 gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#046C4E] dark:text-emerald-400" />
        <span>Computing Resilience, Financial Risk &amp; ESG Dashboard...</span>
      </div>
    );
  }

  const fin = analytics?.financialRisk;
  const esg = analytics?.esg;
  const totalDisruptions = activeRedDisruptions + activeAmberDisruptions;
  const isPeriodWindow = financialViewMode === "PERIOD_WINDOW";
  const shortWindow = periodWindowShortLabel ?? periodWindowLabel.split(" (")[0] ?? "Period";

  const inferredRoutesCount =
    mappedRoutesCount ??
    (fin ? fin.laneCommercials.length : (analytics?.hhiMetrics.length ?? 0));
  const hasMappedRoutes = inferredRoutesCount > 0;
  const hasFinancialBand =
    hasMappedRoutes &&
    fin != null &&
    (fin.lowEur !== null || fin.highEur !== null || fin.baseEur !== null);

  // Overall HHI coverage indicator
  const overallHhi =
    analytics?.hhiMetrics.find((m) => m.dimension === "SUPPLIER") ??
    analytics?.hhiMetrics[0];
  const coverageText = !hasMappedRoutes
    ? "No mapped routes yet — add routes to score resilience"
    : overallHhi?.coveredLanesCount != null && overallHhi?.totalActiveLanesCount != null
      ? `Based on ${overallHhi.coveredLanesCount} of ${overallHhi.totalActiveLanesCount} active lanes`
      : analytics
        ? `${analytics.hhiMetrics.length} concentration scopes`
        : "No active lanes";

  const statusBadgeClass = !hasMappedRoutes
    ? "bg-[#ECEEEB] dark:bg-slate-800 text-[#59656C] dark:text-slate-400 border-[#C7CDC5] dark:border-slate-700"
    : analytics?.overallStatus === "RED"
      ? "bg-[#FDF2F2] dark:bg-red-500/15 text-[#B42318] dark:text-red-300 border-[#F6C8C4] dark:border-red-500/40"
      : analytics?.overallStatus === "YELLOW"
        ? "bg-[#FEF7E6] dark:bg-amber-500/15 text-[#9A5B00] dark:text-amber-300 border-[#F2D59B] dark:border-amber-500/40"
        : "bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 border-[#B3DFD0] dark:border-emerald-500/40";

  const valuationBasisDescription =
    fin?.confidenceBadge === "HYBRID"
      ? "Hybrid basis combines verified contract pricing with modeled sector or lane baselines where contracts are incomplete."
      : fin?.confidenceBadge === "CONTRACTED"
        ? "Contracted basis is derived directly from active supplier contract pricing and terms."
        : "Estimated basis is modeled from lane spend and sector baselines.";

  const tabs: ReadonlyArray<{ id: DashboardTab; label: string }> = [
    { id: "overview", label: "Overview" },
    { id: "financial", label: "Financial Risk" },
    { id: "esg", label: "ESG & Emissions" },
    { id: "compliance", label: "Compliance" },
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-kulgo-canvas p-3 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5 sm:space-y-6">
        {/* Header + Export Reports Dropdown */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-[#11181C] dark:text-slate-100">
              Executive Dashboard
            </h1>
            <p className="text-xs text-[#59656C] dark:text-slate-400">
              Board-ready financial exposure, PCAF-scored carbon footprint, and regional compliance readiness ({financialViewMode === "RUN_RATE" ? "Current Run-Rate · annualized" : `Period Window · ${periodWindowLabel}`}).
            </p>
          </div>

          <div className="relative flex flex-wrap items-center gap-2 sm:static sm:shrink-0">
            <button
              type="button"
              data-testid="dashboard-simulator-btn"
              onClick={onOpenSimulator}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E2E5E1] dark:border-slate-800 bg-kulgo-surface hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3 py-2 text-xs font-medium text-[#11181C] dark:text-slate-200 cursor-pointer transition"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-400 shrink-0" />
              <span>What-If Simulator</span>
            </button>

            {/* Prominent Export Reports Dropdown */}
            <div className="shrink-0 sm:relative">
              <button
                type="button"
                data-testid="export-reports-btn"
                onClick={() => setExportMenuOpen((v) => !v)}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-md bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-3.5 py-2 text-xs font-semibold text-white dark:text-slate-950 shadow-sm cursor-pointer transition"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>{exportBusy ? "Exporting..." : "Export Reports"}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              </button>

              {exportMenuOpen && (
                <div
                  role="menu"
                  data-testid="export-reports-menu"
                  className="absolute top-full left-0 sm:left-auto sm:right-0 mt-2 w-72 max-w-full sm:max-w-none rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-kulgo-surface/98 backdrop-blur-md p-1.5 shadow-2xl z-30 text-xs"
                >
                  <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#59656C] dark:text-slate-400">
                    ESG Executive Summary PDF (Choose Audience)
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="export-pdf-internal-btn"
                    disabled={!analytics || loading}
                    onClick={() => handleDownloadPdf("INTERNAL_NAMED")}
                    className="w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-[#11181C] dark:text-slate-200 hover:bg-[#ECEEEB] dark:hover:bg-slate-800/80 disabled:opacity-40 cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#9A5B00] dark:text-amber-400 shrink-0" />
                    <div>
                      <div className="font-semibold">
                        ESG Executive Summary PDF — Internal (Named)
                      </div>
                      <div className="text-[10px] text-[#59656C] dark:text-slate-400">
                        Includes Tier-1 supplier names · Internal use only
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="export-pdf-external-btn"
                    disabled={!analytics || loading}
                    onClick={() => handleDownloadPdf("EXTERNAL_REDACTED")}
                    className="w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-[#11181C] dark:text-slate-200 hover:bg-[#ECEEEB] dark:hover:bg-slate-800/80 disabled:opacity-40 cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#046C4E] dark:text-emerald-400 shrink-0" />
                    <div>
                      <div className="font-semibold">
                        ESG Executive Summary PDF — External (Redacted)
                      </div>
                      <div className="text-[10px] text-[#59656C] dark:text-slate-400">
                        Tier-1 supplier names omitted · Safe for banks &amp; external sharing
                      </div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-[#E2E5E1] dark:border-slate-800" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleDownloadCsv()}
                    className="w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-[#11181C] dark:text-slate-200 hover:bg-[#ECEEEB] dark:hover:bg-slate-800/80 cursor-pointer"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-sky-800 dark:text-sky-400 shrink-0" />
                    <div>
                      <div className="font-semibold">Auditor CSV Ledger</div>
                      <div className="text-[10px] text-[#59656C] dark:text-slate-400">
                        Factor citations, attribution &amp; PCAF scores
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleDownloadJsonReport()}
                    className="w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-[#11181C] dark:text-slate-200 hover:bg-[#ECEEEB] dark:hover:bg-slate-800/80 cursor-pointer"
                  >
                    <FileJson className="h-4 w-4 text-[#2C363C] dark:text-slate-300 shrink-0" />
                    <div>
                      <div className="font-semibold">Structured JSON Report</div>
                      <div className="text-[10px] text-[#59656C] dark:text-slate-400">
                        CSRD Executive Report payload
                      </div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-[#E2E5E1] dark:border-slate-800" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onOpenImportExport();
                    }}
                    className="w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-[#11181C] dark:text-slate-200 hover:bg-[#ECEEEB] dark:hover:bg-slate-800/80 cursor-pointer"
                  >
                    <Upload className="h-4 w-4 text-[#9A5B00] dark:text-amber-400 shrink-0" />
                    <div>
                      <div className="font-semibold">Bulk Import / Export Workspace</div>
                      <div className="text-[10px] text-[#59656C] dark:text-slate-400">
                        CSV/JSON backup &amp; CSRD preview
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {analytics?.esg.includesDemoData && (
          <p className="text-sm text-amber-800 dark:text-amber-200">
            Includes sample scenario data. Use these results for illustration only.
          </p>
        )}
        {exportNotice && (
          <div className="rounded-lg border border-[#B3DFD0] dark:border-emerald-500/35 bg-[#E6F4EF] dark:bg-emerald-500/10 px-3.5 py-2 text-xs text-[#046C4E] dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{exportNotice}</span>
          </div>
        )}
        {exportError && (
          <div className="rounded-lg border border-[#F6C8C4] dark:border-red-500/35 bg-[#FDF2F2] dark:bg-red-500/10 px-3.5 py-2 text-xs text-[#B42318] dark:text-red-200">
            {exportError}
          </div>
        )}

        {/* Top KPI Strip (4 Institutional Metric Cards) */}
        <div
          data-testid="dashboard-kpi-strip"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
        >
          {/* 1. Resilience Score */}
          <div
            data-testid="kpi-resilience"
            className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-kulgo-surface p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#59656C] dark:text-slate-400">
              <span className="font-medium uppercase tracking-wider flex items-center gap-1.5 min-w-0">
                <ShieldCheck className="h-3.5 w-3.5 text-[#046C4E] dark:text-emerald-400 shrink-0" />
                Resilience Score
              </span>
              {analytics && (
                <span
                  data-testid="kpi-resilience-status"
                  className={`text-[10px] font-semibold uppercase whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded border ${statusBadgeClass}`}
                >
                  {!hasMappedRoutes
                    ? "UNMAPPED"
                    : analytics.overallStatus === "YELLOW"
                      ? "AMBER"
                      : analytics.overallStatus}
                </span>
              )}
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[#11181C] dark:text-slate-100">
              {!analytics ? (
                "—"
              ) : !hasMappedRoutes ? (
                <span className="text-lg font-sans font-semibold text-[#59656C] dark:text-slate-400">
                  Not scored
                </span>
              ) : (
                <>
                  {analytics.resilienceScore}
                  <span className="text-xs font-normal text-[#59656C] dark:text-slate-500"> / 100</span>
                </>
              )}
            </div>
            <div className="text-[11px] text-[#59656C] dark:text-slate-400">{coverageText}</div>
          </div>

          {/* 2. Expected Annual / Period Loss (EAL) */}
          <div
            data-testid="kpi-expected-loss"
            className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-kulgo-surface p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#59656C] dark:text-slate-400">
              <span className="font-medium uppercase tracking-wider flex items-center gap-1.5 min-w-0">
                <Coins className="h-3.5 w-3.5 text-[#9A5B00] dark:text-amber-400 shrink-0" />
                <span className="truncate">
                  {isPeriodWindow ? "Expected Period Loss" : "Expected Annual Loss"}
                </span>
                <InfoTooltip
                  label={
                    isPeriodWindow
                      ? `Expected Period Loss (${shortWindow})`
                      : "Expected Annual Loss (EAL)"
                  }
                  description={`Probability-weighted financial loss from supply disruptions across active lanes${isPeriodWindow ? `, pro-rated to ${periodWindowLabel}` : " (annualized)"}. ${valuationBasisDescription}`}
                  healthyRange="Lower is better; compare against buffer holding cost."
                />
              </span>
              {hasFinancialBand && fin?.confidenceBadge && (
                <span
                  title={valuationBasisDescription}
                  className="inline-flex items-center whitespace-nowrap shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300"
                >
                  {formatConfidenceBadge(fin.confidenceBadge)}
                </span>
              )}
            </div>
            <div
              data-testid="kpi-expected-loss-value"
              className="text-xl font-bold font-mono tabular-nums text-[#11181C] dark:text-slate-100"
            >
              {hasFinancialBand && fin ? (
                `${formatEurCompact(fin.lowEur)} – ${formatEurCompact(fin.highEur)}`
              ) : (
                <span className="text-lg font-sans font-semibold text-[#59656C] dark:text-slate-400">
                  Not modeled
                </span>
              )}
            </div>
            <div
              data-testid="kpi-expected-loss-subtitle"
              className="text-[11px] text-[#59656C] dark:text-slate-400 font-mono tabular-nums"
            >
              {hasFinancialBand && fin ? (
                isPeriodWindow ? (
                  <>
                    Base Loss: {formatEurCompact(fin.baseEur)} ({shortWindow})
                    {fin.annualizedBaseEalEur != null && (
                      <> · Ann. {formatEurCompact(fin.annualizedBaseEalEur)}</>
                    )}
                  </>
                ) : (
                  <>Base EAL: {formatEurCompact(fin.baseEur)} (Annualized Run-Rate)</>
                )
              ) : (
                <span className="font-sans">
                  {!hasMappedRoutes
                    ? "Map supply routes & spend to model loss"
                    : fin?.missingInputsPrompt ?? "Add lane spend or product margin to model € loss"}
                </span>
              )}
            </div>
          </div>

          {/* 3. Total Carbon Footprint + PCAF */}
          <div
            data-testid="kpi-carbon"
            className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-kulgo-surface p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#59656C] dark:text-slate-400">
              <span className="font-medium uppercase tracking-wider flex items-center gap-1.5 min-w-0">
                <Leaf className="h-3.5 w-3.5 text-[#046C4E] dark:text-emerald-400 shrink-0" />
                <span className="truncate">
                  {isPeriodWindow ? "Combined Carbon Footprint" : "Total Carbon Footprint"}
                </span>
              </span>
              {esg?.weightedPcafScore != null && (
                <span
                  data-testid="kpi-pcaf-badge"
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#E6F4EF] dark:bg-emerald-500/12 text-[#046C4E] dark:text-emerald-300 border border-[#B3DFD0] dark:border-emerald-500/30"
                >
                  <span>PCAF {esg.weightedPcafScore.toFixed(1)}</span>
                  <InfoTooltip
                    label="PCAF Data Quality Score (1–5)"
                    description="Partnership for Carbon Accounting Financials score measuring emissions data precision from 1 (verified primary supplier data) to 5 (spend/sector estimates)."
                    healthyRange="Target: ≤ 2.5 (primary or physical-factor data)"
                    align="right"
                  />
                </span>
              )}
            </div>
            <div
              data-testid="kpi-carbon-value"
              className="text-2xl font-bold font-mono tabular-nums text-[#11181C] dark:text-slate-100"
            >
              {esg ? formatTco2e(esg.totalTco2e) : "—"}
            </div>
            <div className="text-[11px] text-[#59656C] dark:text-slate-400">
              {isPeriodWindow
                ? `Scope 3 activity (${shortWindow}) · Scope 1+2 annual`
                : "Scope 1+2+3 (GHG Protocol Cat 1 & 4)"}
            </div>
          </div>

          {/* 4. Active Disruptions */}
          <div
            data-testid="kpi-disruptions"
            className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-kulgo-surface p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#59656C] dark:text-slate-400">
              <span className="font-medium uppercase tracking-wider flex items-center gap-1.5 min-w-0">
                <ShieldAlert className="h-3.5 w-3.5 text-[#B42318] dark:text-red-400 shrink-0" />
                Active Disruptions
              </span>
              <span className="text-[10px] font-mono uppercase text-[#59656C] dark:text-slate-500 whitespace-nowrap shrink-0">
                Live
              </span>
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[#11181C] dark:text-slate-100">
              {totalDisruptions}
            </div>
            <div className="text-[11px] flex flex-wrap items-center gap-2 font-mono tabular-nums">
              <span className="text-[#B42318] dark:text-red-300">
                {activeRedDisruptions} RED
              </span>
              <span className="text-[#59656C] dark:text-slate-600">·</span>
              <span className="text-[#9A5B00] dark:text-amber-300">
                {activeAmberDisruptions} AMBER
              </span>
              {demoMatchedDisruptions > 0 && (
                <span className="text-[10px] font-sans px-1.5 py-0.5 rounded border border-dashed border-purple-200 dark:border-purple-500/35 bg-purple-50 dark:bg-purple-500/15 text-purple-800 dark:text-purple-200">
                  +{demoMatchedDisruptions} Demo
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Clean Sub-Tabs */}
        <div
          role="tablist"
          aria-label="Dashboard sections"
          className="flex flex-wrap gap-1.5 border-b border-[#E2E5E1] dark:border-slate-800 pb-3"
        >
          {tabs.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-active={isSelected ? "true" : "false"}
                data-testid={`dashboard-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#047857] dark:focus-visible:ring-emerald-400 ${
                  isSelected
                    ? "bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 border border-[#B3DFD0] dark:border-emerald-500/35"
                    : "bg-transparent text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200 hover:bg-[#F9FAF8] dark:hover:bg-slate-900 border border-transparent"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {!analytics ? (
          <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-6 text-center text-xs text-[#59656C] dark:text-slate-400">
            Load the Estonia Product X demo or add supply routes in the Network
            Hub to populate Executive Dashboard insights.
          </div>
        ) : (
          <>
            {/* SUB-TAB 1: Overview */}
            {activeTab === "overview" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Top Risk Alerts */}
                <section className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
                      <AlertOctagon className="h-4 w-4 text-[#B42318] dark:text-red-400" />
                      Top Supply Chain Risks ({analytics.alerts.length})
                    </h2>
                  </div>
                  {analytics.alerts.length === 0 ? (
                    <p className="text-xs text-[#046C4E] dark:text-emerald-300">
                      No active concentration, contract, or corridor risk alerts.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {analytics.alerts.slice(0, 6).map((alert) => (
                        <div
                          key={alert.alertId}
                          className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/75 p-3 space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#11181C] dark:text-white">
                              {alert.title}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                alert.severity === "RED"
                                  ? "bg-[#FDF2F2] dark:bg-red-500/20 text-[#B42318] dark:text-red-300"
                                  : "bg-[#FEF7E6] dark:bg-amber-500/20 text-[#9A5B00] dark:text-amber-300"
                              }`}
                            >
                              {alert.severity === "YELLOW" ? "AMBER" : alert.severity}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                            {alert.summary}
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            {alert.affectedTier1FacilityIds[0] && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectFacility(
                                    alert.affectedTier1FacilityIds[0]!,
                                  )
                                }
                                className="text-[11px] text-[#046C4E] dark:text-emerald-300 hover:underline cursor-pointer"
                              >
                                Inspect Supplier
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenDirectory()}
                              className="text-[11px] text-sky-800 dark:text-sky-300 hover:underline cursor-pointer"
                            >
                              Find Alternatives
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* HHI Concentration with Explicit Coverage % */}
                <section className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
                    <BarChart3 className="h-4 w-4 text-sky-800 dark:text-sky-400" />
                    Supplier Concentration (HHI)
                    <InfoTooltip
                      label="Herfindahl-Hirschman Index (HHI)"
                      description="Measures supplier concentration on a 0–10,000 scale based on volume shares. Higher values indicate heavy reliance on one or two suppliers."
                      healthyRange="Healthy: < 1,500 · Moderate: 1,500–2,500 · High: > 2,500"
                    />
                  </h2>
                  {!hasMappedRoutes || analytics.hhiMetrics.length === 0 ? (
                    <div
                      data-testid="dashboard-empty-routes-notice"
                      className="rounded-xl border border-dashed border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950/60 p-4 text-xs text-[#59656C] dark:text-slate-400"
                    >
                      No supply routes mapped yet. Add routes in the Network Hub to compute supplier concentration (HHI), resilience scoring, and financial exposure.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {analytics.hhiMetrics.map((metric) => (
                        <div
                          key={metric.label}
                          className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/75 p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#11181C] dark:text-white truncate">
                              {metric.label}
                            </div>
                            <div className="text-[11px] text-[#59656C] dark:text-slate-400 flex items-center gap-2">
                              <span>{metric.dimension}</span>
                              {metric.coveragePct != null && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300">
                                  Coverage {Math.round(metric.coveragePct)}%
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-[#11181C] dark:text-white">
                              HHI {metric.rawHhi.toLocaleString("en-US")}
                            </div>
                            <div
                              className={`text-[10px] font-semibold ${
                                metric.concentrationLevel === "HIGH" ||
                                metric.concentrationLevel === "SINGLE_SOURCE"
                                  ? "text-[#B42318] dark:text-red-300"
                                  : metric.concentrationLevel === "MODERATE"
                                    ? "text-[#9A5B00] dark:text-amber-300"
                                    : "text-[#046C4E] dark:text-emerald-300"
                              }`}
                            >
                              {metric.concentrationLevel.replace(/_/g, " ")}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* SUB-TAB 2: Financial Risk */}
            {activeTab === "financial" && (
              <div className="space-y-4">
                {!fin || !hasMappedRoutes ? (
                  <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-5 text-xs text-[#59656C] dark:text-slate-400">
                    Financial risk modeling requires active upstream routes with spend or revenue context.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-1">
                        <div className="text-[#59656C] dark:text-slate-400 flex items-center gap-1.5">
                          <span>
                            {isPeriodWindow
                              ? `Expected Period Loss (${shortWindow} · Low / Base / High)`
                              : "Expected Annual Loss (Low / Base / High)"}
                          </span>
                          <InfoTooltip
                            label={isPeriodWindow ? "Expected Period Loss" : "Expected Annual Loss (EAL)"}
                            description="Probability-weighted disruption loss across your supply network under low, base, and high severity assumptions."
                          />
                        </div>
                        <div className="text-lg font-mono font-bold text-[#11181C] dark:text-white">
                          {hasFinancialBand ? (
                            <>
                              {formatEurCompact(fin.lowEur)} /{" "}
                              <span className="text-[#9A5B00] dark:text-amber-300">
                                {formatEurCompact(fin.baseEur)}
                              </span>{" "}
                              / {formatEurCompact(fin.highEur)}
                            </>
                          ) : (
                            <span className="text-sm font-sans font-semibold text-[#59656C] dark:text-slate-400">
                              Not modeled
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-1">
                        <div className="text-[#59656C] dark:text-slate-400 flex items-center gap-1.5">
                          <span>Worst-Case Tail VaR (95%)</span>
                          <InfoTooltip
                            label="Value at Risk — VaR (95%)"
                            description="Severe tail-risk disruption loss exceeded in only 5% of modeled scenarios, capturing correlated corridor outages."
                          />
                        </div>
                        <div className="text-lg font-mono font-bold text-[#B42318] dark:text-red-300">
                          {fin.varP95Eur != null ? formatEurCompact(fin.varP95Eur) : "Not modeled"}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-1">
                        <div className="text-[#59656C] dark:text-slate-400">
                          {isPeriodWindow ? `Window Spend (${shortWindow}) & Renewal Cliffs` : "Active Spend & Renewal Cliffs"}
                        </div>
                        <div className="text-lg font-mono font-bold text-[#046C4E] dark:text-emerald-300">
                          {formatEurCompact(fin.totalActiveSpendEur)}
                          <span className="text-xs font-normal text-[#59656C] dark:text-slate-400 ml-2">
                            ({fin.renewalCliffCount} cliff{fin.renewalCliffCount === 1 ? "" : "s"})
                          </span>
                        </div>
                      </div>
                    </div>

                    {fin.materials.length > 0 && (
                      <section className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-2.5">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
                          <span>Material Exposure, Outage Gaps &amp; Defect Buffers</span>
                          <InfoTooltip
                            label="Time-to-Survive (TTS) vs. Time-to-Recover (TTR)"
                            description="Outage gap = TTR minus TTS. TTS is how long inventory lasts during a disruption; TTR is how long a supplier or lane takes to recover."
                            healthyRange="Healthy: Unprotected gap = 0d (TTS ≥ TTR)"
                          />
                        </h3>
                        <div className="divide-y divide-[#E2E5E1] dark:divide-slate-800">
                          {fin.materials.map((mat) => (
                            <div
                              key={mat.inputId}
                              className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <div className="font-semibold text-[#11181C] dark:text-white">
                                  {mat.inputName}
                                </div>
                                <div className="text-[11px] text-[#59656C] dark:text-slate-400">
                                  Unprotected gap: {mat.unprotectedGapDaysBase.toFixed(1)}d ·
                                  Effective TTR: {mat.effectiveTtrDaysBase.toFixed(1)}d
                                  {mat.defectBuffer && (
                                    <> · Defect buffer: +{mat.defectBuffer.recommendedOrderBufferPct.toFixed(1)}%</>
                                  )}
                                </div>
                              </div>
                              <div className="text-right font-mono">
                                <div className="text-[#9A5B00] dark:text-amber-300 font-bold">
                                  {isPeriodWindow ? "Loss" : "EAL"} {formatEurCompact(mat.baseEur)}
                                </div>
                                {mat.isRenewalCliff && (
                                  <div className="text-[10px] text-[#B42318] dark:text-red-300">
                                    Renewal cliff ({Math.round(mat.atRiskVolumePct)}% at risk)
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}

            {/* SUB-TAB 3: ESG & Emissions */}
            {activeTab === "esg" && esg && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
                    <div className="text-[#59656C] dark:text-slate-400">Scope 1 (Direct)</div>
                    <div className="text-lg font-mono font-bold text-[#11181C] dark:text-white mt-1">
                      {esg.scope1Reported === false ? "Not reported" : formatTco2e(esg.scope1Tco2e)}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
                    <div className="text-[#59656C] dark:text-slate-400">Scope 2 (Location)</div>
                    <div className="text-lg font-mono font-bold text-[#11181C] dark:text-white mt-1">
                      {esg.scope2LocationReported === false ? "Not reported" : formatTco2e(esg.scope2Tco2e)}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
                    <div className="text-[#59656C] dark:text-slate-400">Scope 3 Cat 1 (Purchased)</div>
                    <div className="text-lg font-mono font-bold text-[#046C4E] dark:text-emerald-300 mt-1">
                      {formatTco2e(esg.upstreamScope3Tco2e)}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
                    <div className="text-[#59656C] dark:text-slate-400">Scope 3 Cat 4 (Freight)</div>
                    <div className="text-lg font-mono font-bold text-sky-800 dark:text-sky-300 mt-1">
                      {formatTco2e(esg.transportScope3Tco2e)}
                    </div>
                  </div>
                </div>

                {/* Emission Hotspots */}
                {esg.hotspots && esg.hotspots.length > 0 && (
                  <section className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
                      <Flame className="h-4 w-4 text-[#9A5B00] dark:text-amber-400" />
                      Top Emitting Lanes &amp; Hotspots
                    </h3>
                    <div className="divide-y divide-[#E2E5E1] dark:divide-slate-800 text-xs">
                      {esg.hotspots.slice(0, 6).map((hs) => {
                        const sup = facilitiesById.get(hs.entityId);
                        return (
                          <div
                            key={`${hs.entityId}-${hs.materialCategory}`}
                            className="py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#11181C] dark:text-white truncate">
                                {hs.entityName} — {hs.materialCategory}
                              </div>
                              <div className="text-[11px] text-[#59656C] dark:text-slate-400">
                                {sup ? `${sup.countryCode} · ` : `${hs.countryCode} · `}
                                {formatAttributionMethod(hs.attributionMethod)} · PCAF {hs.pcafScore}
                              </div>
                            </div>
                            <div className="font-mono font-bold text-[#046C4E] dark:text-emerald-300 shrink-0">
                              {formatTco2e(hs.tco2e)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* CBAM Flagged Lanes */}
                {esg.cbamSummary && esg.cbamSummary.flaggedLanes.length > 0 && (
                  <section className="rounded-2xl border border-[#F2D59B] dark:border-amber-500/35 bg-[#FEF7E6] dark:bg-amber-500/10 p-4 space-y-2 text-xs">
                    <div className="font-semibold text-[#9A5B00] dark:text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4" />
                      EU CBAM Flagged Import Corridors (
                      {esg.cbamSummary.flaggedLanes.length})
                    </div>
                    <div className="space-y-1 text-[11px] text-[#9A5B00] dark:text-amber-100/90">
                      {esg.cbamSummary.flaggedLanes.map((lane) => (
                        <div key={lane.laneId}>
                          • {lane.materialCategory} ({lane.originCountryCode}) —{" "}
                          {lane.cbamCategory} ({lane.embeddedTco2e.toFixed(1)} tCO2e)
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {/* SUB-TAB 4: Compliance */}
            {activeTab === "compliance" && (
              <section className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#11181C] dark:text-white">
                      Regional Compliance Readiness Checklist
                    </h2>
                    <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                      Driven by HQ ({organization.countryCode}) and active Target
                      Sales Markets (
                      {(organization.targetMarkets ?? []).join(", ") || "Default"}
                      ).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3 py-1.5 text-xs text-[#11181C] dark:text-slate-200 cursor-pointer"
                  >
                    Configure Markets &amp; Packs
                  </button>
                </div>

                {!esg?.complianceChecklist ||
                esg.complianceChecklist.length === 0 ? (
                  <p className="text-xs text-[#59656C] dark:text-slate-400">
                    No regional compliance checks evaluated yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {esg.complianceChecklist.map((item) => (
                      <div
                        key={item.ruleId}
                        className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/75 p-3.5 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300">
                              {formatCompliancePackLabel(item.packId)}
                            </span>
                            <span className="font-semibold text-[#11181C] dark:text-white">
                              {item.framework}: {item.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                            {item.summary}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${
                            item.status === "PASSED"
                              ? "bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 border-[#B3DFD0] dark:border-emerald-500/35"
                              : item.status === "ACTION_NEEDED"
                                ? "bg-[#FEF7E6] dark:bg-amber-500/15 text-[#9A5B00] dark:text-amber-300 border-[#F2D59B] dark:border-amber-500/35"
                                : "bg-[#ECEEEB] dark:bg-slate-800 text-[#59656C] dark:text-slate-400 border-[#C7CDC5] dark:border-slate-700"
                          }`}
                        >
                          {item.status.replace(/_/g, " ")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
