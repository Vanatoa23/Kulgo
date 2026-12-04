import {
  TransportModeSchema,
  computeDownstreamBuyerExposure,
  resolveLaneDirection,
  type Facility,
  type FinancialViewMode,
  type Product,
  type SimulateAnalyticsResponse,
  type SimulatedLaneChange,
  type SupplyInput,
  type SupplyLane,
  type TransportMode,
} from "@kulgo/shared";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Link2,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { simulateAnalytics } from "../lib/api.js";
import { summarizeLaneLinkCoverage } from "../lib/workspace-utils.js";
import { InboundRouteLinks } from "./InboundRouteLinks.js";
import { InfoTooltip } from "./InfoTooltip.js";

export interface WhatIfAlternativePreset {
  facilityId: string;
  alternativeName: string;
  countryCode: string;
  riskStatus: string;
  switchPct: number;
  estimatedDistanceKm?: number;
  productEmissionFactorTco2ePerUnit?: number;
  pcfVerified?: boolean;
}

export interface WhatIfSimulatorDrawerProps {
  open: boolean;
  lanes: readonly SupplyLane[];
  allLanes?: readonly SupplyLane[];
  facilities: readonly Facility[];
  inputs: readonly SupplyInput[];
  products?: readonly Product[];
  activeProductId: string | null;
  activeInputId: string | null;
  financialViewMode?: FinancialViewMode;
  initialAlternativePreset?: WhatIfAlternativePreset | null;
  onOpenProductBuyerLinker?: () => void;
  onOpenInboundRoute?: (lane: SupplyLane) => void;
  onClose: () => void;
}

interface DraftLaneOverride {
  volumeSharePct: number;
  transportMode: TransportMode;
  safetyStockDays: number;
  disrupted?: boolean;
}

const TRANSPORT_MODES = TransportModeSchema.options;

function formatEurDelta(value: number | null | undefined): {
  text: string;
  className: string;
} {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { text: "—", className: "text-[#59656C] dark:text-slate-400" };
  }
  const rounded = Math.round(value);
  if (rounded === 0) {
    return { text: "€0", className: "text-[#59656C] dark:text-slate-400" };
  }
  const sign = rounded > 0 ? "+" : "-";
  const abs = Math.abs(rounded);
  const formatted =
    abs >= 1000 ? `${(abs / 1000).toFixed(1)}k` : abs.toLocaleString("en-US");
  return {
    text: `${sign}€${formatted}`,
    className: rounded < 0 ? "text-[#046C4E] dark:text-emerald-400" : "text-[#9A5B00] dark:text-amber-300",
  };
}

function formatDelta(
  value: number,
  unit = "",
  positiveIsGood = false,
): { text: string; className: string } {
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) {
    return { text: `0${unit}`, className: "text-[#59656C] dark:text-slate-400" };
  }
  const sign = rounded > 0 ? "+" : "";
  const isGood = positiveIsGood ? rounded > 0 : rounded < 0;
  return {
    text: `${sign}${rounded}${unit}`,
    className: isGood ? "text-[#046C4E] dark:text-emerald-400" : "text-[#B42318] dark:text-red-400",
  };
}

export function WhatIfSimulatorDrawer({
  open,
  lanes,
  allLanes,
  facilities,
  inputs,
  products = [],
  activeProductId,
  activeInputId,
  financialViewMode,
  initialAlternativePreset = null,
  onOpenProductBuyerLinker,
  onOpenInboundRoute,
  onClose,
}: WhatIfSimulatorDrawerProps) {
  const [drafts, setDrafts] = useState<Record<string, DraftLaneOverride>>({});
  const [result, setResult] = useState<SimulateAnalyticsResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const facilitiesById = useMemo(
    () => new Map(facilities.map((f) => [f.facilityId, f])),
    [facilities],
  );
  const inputsById = useMemo(
    () => new Map(inputs.map((i) => [i.inputId, i])),
    [inputs],
  );

  const [activeAltSwitch, setActiveAltSwitch] = useState<WhatIfAlternativePreset | null>(
    initialAlternativePreset,
  );

  // Reset drafts whenever visible lane set changes, or apply alternative preset
  useEffect(() => {
    setActiveAltSwitch(initialAlternativePreset || null);
    if (open && initialAlternativePreset) {
      const next: Record<string, DraftLaneOverride> = {};
      const clampedSwitch = Math.max(
        30,
        Math.min(100, initialAlternativePreset.switchPct),
      );
      for (const lane of lanes) {
        if (lane.fromFacilityId === initialAlternativePreset.facilityId) {
          const reducedShare = Math.max(
            0,
            Math.round(lane.volumeSharePct * (1 - clampedSwitch / 100)),
          );
          next[lane.laneId] = {
            volumeSharePct:
              reducedShare === lane.volumeSharePct
                ? Math.max(0, lane.volumeSharePct - clampedSwitch)
                : reducedShare,
            transportMode: lane.transportMode,
            safetyStockDays: lane.safetyStockDays ?? 7,
          };
        }
      }
      setDrafts(next);
      setResult(null);
      setError(null);
      return;
    }
    setDrafts({});
    setResult(null);
    setError(null);
  }, [lanes, activeProductId, activeInputId, open, initialAlternativePreset]);

  // Escape key handler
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

  const laneChanges = useMemo<SimulatedLaneChange[]>(() => {
    const changes: SimulatedLaneChange[] = [];
    for (const lane of lanes) {
      const draft = drafts[lane.laneId];
      if (!draft) continue;
      const baseStock = lane.safetyStockDays ?? 7;
      const shareChanged = draft.volumeSharePct !== lane.volumeSharePct;
      const modeChanged = draft.transportMode !== lane.transportMode;
      const stockChanged = draft.safetyStockDays !== baseStock;
      const disruptedChanged = Boolean(draft.disrupted);
      if (!shareChanged && !modeChanged && !stockChanged && !disruptedChanged) continue;
      changes.push({
        laneId: lane.laneId,
        ...(shareChanged ? { volumeSharePct: draft.volumeSharePct } : {}),
        ...(modeChanged ? { transportMode: draft.transportMode } : {}),
        ...(stockChanged ? { safetyStockDays: draft.safetyStockDays } : {}),
        ...(disruptedChanged ? { riskStatus: "RED" as const } : {}),
      });
    }
    return changes;
  }, [drafts, lanes]);

  const effectiveLanesForExposure = allLanes ?? lanes;

  const buyerExposure = useMemo(() => {
    const simulatedDisruptedIds = new Set<string>();
    for (const lane of lanes) {
      const draft = drafts[lane.laneId];
      if (!draft) continue;
      if (draft.disrupted) {
        simulatedDisruptedIds.add(lane.laneId);
      }
    }
    const hasSimulatedDisruption = simulatedDisruptedIds.size > 0;
    return {
      isSimulated: hasSimulatedDisruption,
      data: computeDownstreamBuyerExposure({
        products,
        inputs,
        facilities,
        lanes: effectiveLanesForExposure,
        productId: activeProductId,
        inputId: activeInputId,
        ...(hasSimulatedDisruption
          ? { disruptedLaneIds: simulatedDisruptedIds }
          : { useActiveRiskLanes: true }),
      }),
    };
  }, [lanes, drafts, products, inputs, facilities, effectiveLanesForExposure, activeProductId, activeInputId]);

  const reviewWorkspaceBomLinks =
    buyerExposure.data.status === "NO_LINKED_BOM_DATA" && buyerExposure.data.missingBomLaneIds.length === 0;
  const inboundRoutesToLink = useMemo(() => {
    if (reviewWorkspaceBomLinks) {
      return summarizeLaneLinkCoverage(effectiveLanesForExposure, facilities, inputs, products).unlinkedInboundLanes;
    }
    const missingIds = new Set(buyerExposure.data.missingBomLaneIds);
    const facilityIds = new Set(facilities.map((facility) => facility.facilityId));
    return effectiveLanesForExposure.filter(
      (lane) => missingIds.has(lane.laneId) && facilityIds.has(lane.toFacilityId),
    );
  }, [buyerExposure.data.missingBomLaneIds, facilities, inputs, products, effectiveLanesForExposure, reviewWorkspaceBomLinks]);

  // Run stateless simulation whenever laneChanges updates (debounced 220ms)
  useEffect(() => {
    if (!open) return;
    if (laneChanges.length === 0) {
      setResult(null);
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      setRunning(true);
      setError(null);
      simulateAnalytics({
        ...(activeProductId ? { productId: activeProductId } : {}),
        ...(activeInputId ? { inputId: activeInputId } : {}),
        ...(financialViewMode ? { viewMode: financialViewMode } : {}),
        laneChanges,
        ...(activeAltSwitch
          ? {
              alternativeSwitch: {
                fromFacilityId: activeAltSwitch.facilityId,
                alternativeName: activeAltSwitch.alternativeName,
                countryCode: activeAltSwitch.countryCode,
                riskStatus: (activeAltSwitch.riskStatus === "GREEN" ||
                activeAltSwitch.riskStatus === "YELLOW" ||
                activeAltSwitch.riskStatus === "RED"
                  ? activeAltSwitch.riskStatus
                  : "GREEN") as "GREEN" | "YELLOW" | "RED",
                switchPct: activeAltSwitch.switchPct,
                ...(activeAltSwitch.estimatedDistanceKm !== undefined
                  ? { estimatedDistanceKm: activeAltSwitch.estimatedDistanceKm }
                  : {}),
                ...(activeAltSwitch.productEmissionFactorTco2ePerUnit !== undefined
                  ? {
                      productEmissionFactorTco2ePerUnit:
                        activeAltSwitch.productEmissionFactorTco2ePerUnit,
                    }
                  : {}),
                ...(activeAltSwitch.pcfVerified !== undefined
                  ? { pcfVerified: activeAltSwitch.pcfVerified }
                  : {}),
              },
            }
          : {}),
      })
        .then((res) => {
          if (!cancelled) {
            setResult(res);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError(
              err instanceof Error
                ? err.message
                : "Failed to run what-if simulation.",
            );
          }
        })
        .finally(() => {
          if (!cancelled) {
            setRunning(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, laneChanges, activeProductId, activeInputId, financialViewMode]);

  if (!open) return null;

  const updateDraft = (
    lane: SupplyLane,
    patch: Partial<DraftLaneOverride>,
  ) => {
    setDrafts((prev) => {
      const current = prev[lane.laneId] ?? {
        volumeSharePct: lane.volumeSharePct,
        transportMode: lane.transportMode,
        safetyStockDays: lane.safetyStockDays ?? 7,
      };
      return {
        ...prev,
        [lane.laneId]: { ...current, ...patch },
      };
    });
  };

  const applyDeriskRedPreset = () => {
    const next: Record<string, DraftLaneOverride> = {};
    for (const lane of lanes) {
      if (lane.riskStatus === "RED") {
        next[lane.laneId] = {
          volumeSharePct: 0,
          transportMode: lane.transportMode,
          safetyStockDays: lane.safetyStockDays ?? 7,
        };
      }
    }
    setDrafts(next);
  };

  const applyLowCarbonModePreset = () => {
    const next: Record<string, DraftLaneOverride> = {};
    for (const lane of lanes) {
      if (lane.transportMode === "AIR" || lane.transportMode === "ROAD") {
        next[lane.laneId] = {
          volumeSharePct: lane.volumeSharePct,
          transportMode: lane.transportMode === "AIR" ? "SEA" : "RAIL",
          safetyStockDays: lane.safetyStockDays ?? 7,
        };
      }
    }
    setDrafts(next);
  };

  const applyAdd14DaysStockPreset = () => {
    const next: Record<string, DraftLaneOverride> = {};
    for (const lane of lanes) {
      next[lane.laneId] = {
        volumeSharePct: lane.volumeSharePct,
        transportMode: lane.transportMode,
        safetyStockDays: (lane.safetyStockDays ?? 7) + 14,
      };
    }
    setDrafts(next);
  };

  const resilienceDelta = result
    ? formatDelta(result.deltas.resilienceScoreDelta, " pts", true)
    : null;
  const hhiDelta = result
    ? formatDelta(result.deltas.avgHhiDelta, "", false)
    : null;
  const alertsDelta = result
    ? formatDelta(result.deltas.alertCountDelta, "", false)
    : null;
  const co2Delta = result
    ? formatDelta(result.deltas.transportScope3Tco2eDelta, " tCO2e", false)
    : null;

  return (
    <div
      role="dialog"
      aria-label="What-If Supply Chain Simulator"
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[460px] border-l border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-950/98 shadow-2xl backdrop-blur-xl flex flex-col"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#E2E5E1] dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 flex items-center justify-center text-indigo-800 dark:text-indigo-300 shrink-0">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#11181C] dark:text-white truncate">
              What-If Simulator
            </h2>
            <p className="text-[11px] text-[#59656C] dark:text-slate-400 truncate">
              Stateless scenario preview · workspace data unchanged
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-white hover:bg-[#ECEEEB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label="Close What-If Simulator"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Quick Presets */}
      <div className="px-4 py-2.5 border-b border-[#E2E5E1] dark:border-slate-800/80 bg-white dark:bg-slate-900/50 flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={applyDeriskRedPreset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#F6C8C4] dark:border-red-500/35 bg-[#FDF2F2] dark:bg-red-500/10 hover:bg-[#FCE8E6] dark:hover:bg-red-500/20 text-[#B42318] dark:text-red-200 text-xs font-medium px-2.5 py-1 transition-colors cursor-pointer"
        >
          <Sparkles className="h-3 w-3" />
          De-risk RED Lanes
        </button>
        <button
          type="button"
          onClick={applyLowCarbonModePreset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#B3DFD0] dark:border-emerald-500/35 bg-[#E6F4EF] dark:bg-emerald-500/10 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/20 text-[#046C4E] dark:text-emerald-200 text-xs font-medium px-2.5 py-1 transition-colors cursor-pointer"
        >
          <Sparkles className="h-3 w-3" />
          Shift Road/Air → Rail/Sea
        </button>
        <button
          type="button"
          data-testid="preset-add-14d-stock"
          onClick={applyAdd14DaysStockPreset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#F2D59B] dark:border-amber-500/35 bg-[#FEF7E6] dark:bg-amber-500/10 hover:bg-[#FDF0D5] dark:hover:bg-amber-500/20 text-[#9A5B00] dark:text-amber-200 text-xs font-medium px-2.5 py-1 transition-colors cursor-pointer"
        >
          <Sparkles className="h-3 w-3" />
          +14d Safety Stock
        </button>
        <button
          type="button"
          onClick={() => {
            setDrafts({});
            setResult(null);
            setError(null);
          }}
          disabled={laneChanges.length === 0}
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 disabled:opacity-40 text-[#2C363C] dark:text-slate-300 text-xs px-2.5 py-1 transition-colors cursor-pointer"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
      </div>

      {/* Alternative Switch Banner */}
      {activeAltSwitch && (
        <div
          data-testid="whatif-alt-switch-banner"
          className="mx-4 mt-3 rounded-xl border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-950/30 p-3 space-y-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-indigo-800 dark:text-indigo-200">
              Simulating {activeAltSwitch.switchPct}% switch to {activeAltSwitch.alternativeName} ({activeAltSwitch.countryCode})
            </span>
            <button
              type="button"
              onClick={() => setActiveAltSwitch(null)}
              className="text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#2C363C] dark:text-slate-300">
              <span>Switch %</span>
              <span className="font-mono">{activeAltSwitch.switchPct}%</span>
            </div>
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={activeAltSwitch.switchPct}
              onChange={(e) =>
                setActiveAltSwitch((prev) =>
                  prev ? { ...prev, switchPct: Number(e.target.value) } : null,
                )
              }
              className="w-full accent-indigo-400 cursor-pointer"
            />
          </div>
        </div>
      )}

      {/* Live Delta Preview Strip */}
      <div className="px-4 py-3 border-b border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/30 shrink-0">
        {error && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-[#F6C8C4] dark:border-red-500/40 bg-[#FDF2F2] dark:bg-red-500/10 px-3 py-2 text-xs text-[#B42318] dark:text-red-200">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {running ? (
          <div className="flex items-center justify-center gap-2 py-4 text-xs text-[#59656C] dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-800 dark:text-indigo-400" />
            <span>Simulating HHI, risk, EAL &amp; CO2e deltas...</span>
          </div>
        ) : result ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/90 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#59656C] dark:text-slate-500">
                  Resilience Score
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-mono">
                  <span className="text-[#59656C] dark:text-slate-400">
                    {result.baseline.resilienceScore}
                  </span>
                  <ArrowRight className="h-3 w-3 text-[#59656C] dark:text-slate-600" />
                  <span className="text-[#11181C] dark:text-white font-semibold">
                    {result.simulated.resilienceScore}
                  </span>
                  {resilienceDelta && (
                    <span className={`ml-auto font-semibold ${resilienceDelta.className}`}>
                      {resilienceDelta.text}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/90 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#59656C] dark:text-slate-500 flex items-center gap-1">
                  <span>Avg Material HHI</span>
                  <InfoTooltip
                    label="Herfindahl-Hirschman Index (HHI)"
                    description="Measures supplier concentration (0–10,000). Diversifying volume across suppliers lowers HHI."
                    healthyRange="Healthy: < 1,500"
                  />
                </div>
                <div className="mt-1 flex items-center justify-between text-xs font-mono">
                  <span className="text-[#11181C] dark:text-white font-semibold">
                    {hhiDelta?.text}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] text-[#59656C] dark:text-slate-500">
                    SPOF Δ {result.deltas.spofCountDelta >= 0 ? `+${result.deltas.spofCountDelta}` : result.deltas.spofCountDelta}
                    <InfoTooltip
                      label="Single Point of Failure (SPOF)"
                      description="Materials or nodes with only one active supplier or route and no backup."
                      align="right"
                    />
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/90 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#59656C] dark:text-slate-500">
                  Active Alerts
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-mono">
                  <span className="text-[#59656C] dark:text-slate-400">
                    {result.baseline.alerts.length}
                  </span>
                  <ArrowRight className="h-3 w-3 text-[#59656C] dark:text-slate-600" />
                  <span className="text-[#11181C] dark:text-white font-semibold">
                    {result.simulated.alerts.length}
                  </span>
                  {alertsDelta && (
                    <span className={`ml-auto font-semibold ${alertsDelta.className}`}>
                      {alertsDelta.text}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/90 p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#59656C] dark:text-slate-500">
                  Transport Scope 3
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-mono">
                  <span className="text-[#11181C] dark:text-white font-semibold">
                    {result.simulated.esg.transportScope3Tco2e.toFixed(1)}t
                  </span>
                  {co2Delta && (
                    <span className={`ml-auto font-semibold ${co2Delta.className}`}>
                      {co2Delta.text}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {result.deltas.financialDeltas && (
              <div
                data-testid="whatif-financial-deltas"
                className="rounded-lg border border-[#F2D59B] dark:border-amber-500/30 bg-[#FEF7E6] dark:bg-amber-500/5 p-2.5 space-y-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-wider text-[#9A5B00] dark:text-amber-300 font-semibold inline-flex items-center gap-1">
                    <span>Financial EAL &amp; Buffer ROI</span>
                    <InfoTooltip
                      label="Expected Annual Loss (EAL)"
                      description="Probability-weighted annual disruption loss. Negative EAL Δ means the simulated change reduces expected loss."
                      align="left"
                    />
                  </span>
                  {result.deltas.financialDeltas.workingCapitalRoiPct !== null && (
                    <span className="font-mono text-[10px] font-semibold text-[#046C4E] dark:text-emerald-300">
                      WC ROI: {result.deltas.financialDeltas.workingCapitalRoiPct.toFixed(1)}%/yr
                      {result.deltas.financialDeltas.paybackYears !== null
                        ? ` · Payback ${result.deltas.financialDeltas.paybackYears.toFixed(1)}y`
                        : ""}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                  <div>
                    <div className="text-[9px] text-[#59656C] dark:text-slate-400">EAL Δ/yr</div>
                    <div
                      data-testid="whatif-eal-delta"
                      className={`font-semibold ${formatEurDelta(result.deltas.financialDeltas.baseEalDeltaEur).className}`}
                    >
                      {formatEurDelta(result.deltas.financialDeltas.baseEalDeltaEur).text}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#59656C] dark:text-slate-400">Carry Δ/yr</div>
                    <div
                      className={`font-semibold ${formatEurDelta(result.deltas.financialDeltas.carryingCostDeltaEur).className}`}
                    >
                      {formatEurDelta(result.deltas.financialDeltas.carryingCostDeltaEur).text}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#59656C] dark:text-slate-400">Net Benefit</div>
                    <div className="font-semibold text-[#11181C] dark:text-white">
                      {result.deltas.financialDeltas.netAnnualBenefitEur !== null
                        ? `${result.deltas.financialDeltas.netAnnualBenefitEur >= 0 ? "+" : "-"}€${Math.abs(Math.round(result.deltas.financialDeltas.netAnnualBenefitEur)).toLocaleString("en-US")}`
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-[#59656C] dark:text-slate-400 text-center py-2">
            Adjust any lane volume split, safety stock buffer, transport mode,
            or click <strong>Test Disruption</strong> below to preview HHI, EAL/ROI, and exposed buyers.
          </p>
        )}

        {/* Downstream Product & Buyer Exposure Card (#105) */}
        {(products.length > 0 || lanes.length > 0) && (
          <div
            data-testid="whatif-buyer-exposure"
            className={`mt-2.5 rounded-xl border p-3 space-y-2 text-[11px] ${
              buyerExposure.data.status === "EXPOSED"
                ? "border-[#F6C8C4] dark:border-red-500/35 bg-[#FDF2F2] dark:bg-red-950/20"
                : buyerExposure.data.status !== "NO_BUYERS_EXPOSED"
                  ? "border-[#F2D59B] dark:border-amber-500/35 bg-[#FEF7E6] dark:bg-amber-950/20"
                  : "border-[#B3DFD0] dark:border-emerald-500/30 bg-[#E6F4EF] dark:bg-emerald-950/15"
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-[#11181C] dark:text-slate-100 inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 shrink-0" />
                {buyerExposure.isSimulated
                  ? "Simulated Downstream Buyer Exposure"
                  : "Current Disruption Buyer Exposure"}
              </span>
              <span className="text-[10px] font-mono text-[#59656C] dark:text-slate-400">
                {activeProductId
                  ? `${buyerExposure.data.linkedDownstreamLanes} outbound lanes linked to this product`
                  : `${buyerExposure.data.linkedDownstreamLanes}/${buyerExposure.data.totalDownstreamLanes} outbound lanes linked`}
              </span>
            </div>

            {buyerExposure.data.exposedProducts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                  Exposed Products:
                </span>
                {buyerExposure.data.exposedProducts.map((prod) => (
                  <span
                    key={prod.productId}
                    data-testid={`exposed-product-${prod.productId}`}
                    className="px-1.5 py-0.5 rounded bg-white/90 dark:bg-slate-900 border border-[#E2E5E1] dark:border-slate-700 text-[#11181C] dark:text-slate-100 font-medium text-[10px]"
                  >
                    {prod.productName}
                    {prod.sku ? ` (${prod.sku})` : ""} · via{" "}
                    {prod.triggeringInputs.join(", ")}
                  </span>
                ))}
              </div>
            )}

            {buyerExposure.data.status === "EXPOSED" ? (
              <ul
                data-testid="exposed-buyers-list"
                className="space-y-1 max-h-28 overflow-y-auto"
              >
                {buyerExposure.data.exposedBuyers.map((buyer) => (
                  <li
                    key={buyer.laneId}
                    data-testid={`exposed-buyer-${buyer.buyerFacilityId}`}
                    className="rounded-lg border border-[#F6C8C4] dark:border-red-500/30 bg-white/90 dark:bg-slate-950/80 px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold text-[#11181C] dark:text-white">
                      <span className="truncate">
                        {buyer.buyerName} ({buyer.countryCode})
                      </span>
                      <span className="font-mono text-[10px] text-[#B42318] dark:text-red-300 shrink-0">
                        {buyer.productName} · {buyer.volumeSharePct}%
                      </span>
                    </div>
                    <p className="text-[10px] text-[#59656C] dark:text-slate-400 mt-0.5">
                      {buyer.explanation}
                    </p>
                  </li>
                ))}
              </ul>
            ) : buyerExposure.data.status === "NO_LINKED_BOM_DATA" ? (
              <div data-testid="buyer-exposure-no-bom-data" className="space-y-1.5 text-[#9A5B00] dark:text-amber-200">
                <strong>No linked BOM data.</strong> {buyerExposure.data.assumptionNote}
              </div>
            ) : buyerExposure.data.status === "NO_LINKED_BUYER_DATA" ? (
              <div
                data-testid="buyer-exposure-no-linked-data"
                className="space-y-1.5 text-[#9A5B00] dark:text-amber-200"
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>No linked buyer data</span>
                </div>
                <p className="text-[10px] leading-relaxed">
                  {buyerExposure.data.assumptionNote}
                </p>
                {buyerExposure.data.totalDownstreamLanes === 0 ? (
                  <p>Add a route from your site to a downstream client in Network Hub, then link it to the finished product.</p>
                ) : onOpenProductBuyerLinker && (
                  <button
                    type="button"
                    data-testid="whatif-link-buyers-btn"
                    onClick={onOpenProductBuyerLinker}
                    className="inline-flex items-center gap-1 rounded-md border border-[#F2D59B] dark:border-amber-500/40 bg-white dark:bg-slate-900 hover:bg-[#F9FAF8] dark:hover:bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-[#9A5B00] dark:text-amber-200 cursor-pointer"
                  >
                    <Link2 className="h-3 w-3" />
                    Link outbound buyer lanes in Hub
                  </button>
                )}
              </div>
            ) : (
              <div
                data-testid="buyer-exposure-none"
                className="text-[#046C4E] dark:text-emerald-200 text-[11px]"
              >
                <strong>No buyers exposed.</strong>{" "}
                <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                  {buyerExposure.data.assumptionNote}
                </span>
              </div>
            )}

            {buyerExposure.data.status === "EXPOSED" && (
              <p className="text-[10px] text-[#59656C] dark:text-slate-400">
                {buyerExposure.data.assumptionNote}
              </p>
            )}
            {onOpenInboundRoute && inboundRoutesToLink.length > 0 && (
              <>
                {reviewWorkspaceBomLinks && <p>Unlinked inbound routes in this workspace</p>}
                <InboundRouteLinks lanes={inboundRoutesToLink} facilities={facilities} onOpenRoute={onOpenInboundRoute} />
              </>
            )}
          </div>
        )}
      </div>

      {/* Lane Controls */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {lanes.length === 0 ? (
          <p className="text-xs text-[#59656C] dark:text-slate-500 text-center py-8">
            No visible supply lanes to simulate.
          </p>
        ) : (
          lanes.map((lane) => {
            const baseStock = lane.safetyStockDays ?? 7;
            const draft = drafts[lane.laneId] ?? {
              volumeSharePct: lane.volumeSharePct,
              transportMode: lane.transportMode,
              safetyStockDays: baseStock,
              disrupted: false,
            };
            const isModified =
              draft.volumeSharePct !== lane.volumeSharePct ||
              draft.transportMode !== lane.transportMode ||
              draft.safetyStockDays !== baseStock ||
              Boolean(draft.disrupted);
            const from = facilitiesById.get(lane.fromFacilityId);
            const to = facilitiesById.get(lane.toFacilityId);
            const laneDir = resolveLaneDirection(lane, from, to);
            const input = lane.inputId
              ? inputsById.get(lane.inputId)
              : undefined;
            const fromLabel = `${from?.name ?? "Supplier"} (${from?.countryCode ?? "—"})`;
            const toLabel = to?.name ?? "Destination";
            const fullCorridorTitle = `${fromLabel} → ${toLabel}${to?.countryCode ? ` (${to.countryCode})` : ""}`;

            return (
              <div
                key={lane.laneId}
                className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                  isModified
                    ? "border-indigo-200 dark:border-indigo-500/50 bg-indigo-50 dark:bg-indigo-950/20"
                    : "border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold text-[#11181C] dark:text-white truncate">
                      {input?.name ?? lane.materialCategory}
                    </p>
                    <p
                      data-testid="simulator-lane-corridor"
                      title={fullCorridorTitle}
                      className="text-[11px] text-[#59656C] dark:text-slate-400 leading-snug break-words"
                    >
                      <span>{fromLabel}</span>
                      <span className="mx-1 text-[#59656C] dark:text-slate-500" aria-hidden="true">
                        →
                      </span>
                      <span className="text-[#11181C] dark:text-slate-200 font-medium">
                        {toLabel}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {laneDir !== "DOWNSTREAM" && (
                      <button
                        type="button"
                        data-testid={`simulate-disrupt-lane-${lane.laneId}`}
                        onClick={() =>
                          updateDraft(lane, {
                            disrupted: !draft.disrupted,
                            volumeSharePct: !draft.disrupted ? 0 : lane.volumeSharePct,
                          })
                        }
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium cursor-pointer transition ${
                          draft.disrupted
                            ? "border-[#B42318] bg-[#B42318] text-white dark:border-red-500 dark:bg-red-500 dark:text-slate-950"
                            : "border-[#F6C8C4] dark:border-red-500/35 bg-[#FDF2F2] dark:bg-red-500/10 text-[#B42318] dark:text-red-300 hover:bg-[#FCE8E6] dark:hover:bg-red-500/20"
                        }`}
                      >
                        {draft.disrupted ? "Disrupted" : "Test Disruption"}
                      </button>
                    )}
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                        lane.riskStatus === "RED" || draft.disrupted
                          ? "bg-[#FDF2F2] dark:bg-red-500/20 text-[#B42318] dark:text-red-300"
                          : lane.riskStatus === "YELLOW"
                            ? "bg-[#FEF7E6] dark:bg-amber-500/20 text-[#9A5B00] dark:text-amber-300"
                            : "bg-[#E6F4EF] dark:bg-emerald-500/20 text-[#046C4E] dark:text-emerald-300"
                      }`}
                    >
                      {draft.disrupted ? "RED" : lane.riskStatus}
                    </span>
                  </div>
                </div>

                {/* Volume Share Slider */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#59656C] dark:text-slate-400">Volume Share</span>
                    <span className="font-mono text-[#11181C] dark:text-white">
                      {draft.volumeSharePct}%
                      {draft.volumeSharePct !== lane.volumeSharePct && (
                        <span className="text-[#59656C] dark:text-slate-500 ml-1">
                          (was {lane.volumeSharePct}%)
                        </span>
                      )}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Volume share"
                    min={0}
                    max={100}
                    step={5}
                    value={draft.volumeSharePct}
                    onChange={(e) =>
                      updateDraft(lane, {
                        volumeSharePct: Number(e.target.value),
                      })
                    }
                    className="w-full accent-indigo-400 cursor-pointer"
                  />
                </div>

                {/* Safety Stock Buffer (TTS) Slider */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#59656C] dark:text-slate-400 inline-flex items-center gap-1">
                      <span>Safety Stock (TTS)</span>
                      <InfoTooltip
                        label="Time-to-Survive (TTS)"
                        description="Days your safety stock buffer can keep operations running if a supplier or lane is disrupted."
                        healthyRange="Target: TTS ≥ Time-to-Recover (TTR)"
                        align="left"
                      />
                    </span>
                    <span className="font-mono text-[#11181C] dark:text-white">
                      {draft.safetyStockDays}d
                      {draft.safetyStockDays !== baseStock && (
                        <span className="text-[#59656C] dark:text-slate-500 ml-1">
                          (was {baseStock}d)
                        </span>
                      )}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={1}
                    value={draft.safetyStockDays}
                    onChange={(e) =>
                      updateDraft(lane, {
                        safetyStockDays: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>

                {/* Transport Mode Selector */}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-[#59656C] dark:text-slate-400">
                    Transport Mode
                  </span>
                  <select
                    value={draft.transportMode}
                    onChange={(e) =>
                      updateDraft(lane, {
                        transportMode: e.target.value as TransportMode,
                      })
                    }
                    className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1 text-xs text-[#11181C] dark:text-slate-100"
                  >
                    {TRANSPORT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
