import {
  computeDownstreamBuyerExposure,
  type AlertAckReason,
  type Facility,
  type OrgAlertAck,
  type Product,
  type RiskSignal,
  type SupplyInput,
  type SupplyLane,
  type UserRole,
} from "@kulgo/shared";
import { useState } from "react";
import {
  BellOff,
  CheckCircle2,
  Clock,
  ExternalLink,
  FlaskConical,
  Loader2,
  Radio,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import type { LiveAlertFeedResponse } from "../lib/api.js";
import {
  extractUrlHostLabel,
  formatRiskSignalSource,
  formatUtcTimestamp,
  getMatchedSignalIds,
} from "../lib/labels.js";

export interface LiveAlertsPanelProps {
  feed: LiveAlertFeedResponse | null;
  loading: boolean;
  sweeping: boolean;
  userRole?: UserRole;
  facilities: readonly Facility[];
  lanes: readonly SupplyLane[];
  products?: readonly Product[];
  inputs?: readonly SupplyInput[];
  includeDemoSignals?: boolean;
  togglingDemoSignals?: boolean;
  onToggleDemoSignals?: (next: boolean) => Promise<void>;
  onAcknowledge: (
    signalId: string,
    status: "ACKNOWLEDGED" | "MUTED",
    reason?: AlertAckReason | null,
  ) => Promise<void>;
  onTriggerSweep: () => Promise<void>;
  onOpenSettings: () => void;
  onSelectFacility: (facilityId: string) => void;
  onSelectLane: (laneId: string) => void;
  onOpenProductBuyerLinker?: () => void;
}

function verificationBadgeStyle(status: RiskSignal["verificationStatus"]): string {
  if (status === "CONFIRMED") {
    return "bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 border-[#B3DFD0] dark:border-emerald-500/35";
  }
  if (status === "CORROBORATED") {
    return "bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-500/35";
  }
  return "bg-[#E2E5E1] dark:bg-slate-700/50 text-[#2C363C] dark:text-slate-300 border-[#C7CDC5] dark:border-slate-600/60";
}

function sourceBadgeStyle(sourceType: RiskSignal["sourceType"]): string {
  if (sourceType === "DEMO") {
    return "bg-purple-50 dark:bg-purple-500/15 text-purple-800 dark:text-purple-200 border-purple-200 dark:border-purple-500/35 border-dashed";
  }
  if (sourceType === "MANUAL") {
    return "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-500/35";
  }
  return "bg-cyan-50 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 border-cyan-200 dark:border-cyan-500/35";
}

const ACK_REASON_LABELS: Record<AlertAckReason, string> = {
  HANDLED: "Handled",
  WRONG_ENTITY_OR_SITE: "Wrong entity / site",
  FALSE_OR_OUTDATED_EVENT: "False or outdated event",
  NOT_RELEVANT_TO_LANE: "Not relevant to lane",
};

export function LiveAlertsPanel({
  feed,
  loading,
  sweeping,
  userRole,
  facilities,
  lanes,
  products = [],
  inputs = [],
  includeDemoSignals = false,
  togglingDemoSignals = false,
  onToggleDemoSignals,
  onAcknowledge,
  onTriggerSweep,
  onOpenSettings,
  onSelectFacility,
  onSelectLane,
  onOpenProductBuyerLinker,
}: LiveAlertsPanelProps) {
  const [reasonBySignal, setReasonBySignal] = useState<
    Record<string, AlertAckReason | "">
  >({});
  const signals = feed?.signals ?? [];
  const matchedIds = getMatchedSignalIds(feed);
  const matchedSignals = signals.filter((s) => matchedIds.has(s.signalId));
  const unmatchedSignals = signals.filter((s) => !matchedIds.has(s.signalId));
  const ackBySignalId = new Map<string, OrgAlertAck>(
    (feed?.acknowledgements ?? []).map((a) => [a.signalId, a]),
  );
  const facById = new Map(facilities.map((f) => [f.facilityId, f]));
  const laneById = new Map(lanes.map((l) => [l.laneId, l]));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-[#B42318] dark:text-red-400" />
            Live Disruption Feed
          </h3>
          <p className="text-[11px] text-[#59656C] dark:text-slate-400 mt-0.5">
            3x daily UTC global risk sweeps
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenSettings}
            title="Configure email & webhook alert preferences"
            className="inline-flex items-center gap-1 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] text-[#2C363C] dark:text-slate-300 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 hover:text-[#11181C] dark:hover:text-white transition"
          >
            <Settings2 className="h-3 w-3" />
            Channels
          </button>
          {userRole === "OWNER" && (
            <button
              type="button"
              disabled={sweeping}
              onClick={() => void onTriggerSweep()}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 dark:border-cyan-500/40 bg-cyan-50 dark:bg-cyan-500/10 px-2 py-1 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-100 dark:hover:bg-cyan-500/20 disabled:opacity-50 transition"
            >
              {sweeping ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              Sweep
            </button>
          )}
        </div>
      </div>

      {/* Explicit Demo Risk Corridor Opt-In Control */}
      {onToggleDemoSignals && (
        <div
          data-testid="demo-signals-opt-in-bar"
          className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-900/60 px-3 py-2 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-[#11181C] dark:text-slate-200 flex items-center gap-1.5">
              <FlaskConical className="h-3 w-3 text-purple-700 dark:text-purple-300 shrink-0" />
              <span>Include demo risk corridors</span>
            </div>
            <p className="text-[10px] text-[#59656C] dark:text-slate-400">
              Sample corridors stay marked as Demo and are excluded from operational totals &amp; exports by default.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 shrink-0 cursor-pointer">
            <input
              type="checkbox"
              data-testid="toggle-demo-signals"
              aria-label="Include demo risk corridors"
              checked={includeDemoSignals}
              disabled={togglingDemoSignals}
              onChange={(e) => void onToggleDemoSignals(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[#C7CDC5] dark:border-slate-600 accent-[#047857] dark:accent-emerald-500 cursor-pointer"
            />
          </label>
        </div>
      )}

      {loading && !feed ? (
        <div className="flex items-center justify-center py-8 text-xs text-[#59656C] dark:text-slate-400 gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-cyan-800 dark:text-cyan-400" />
          Loading live risk signals…
        </div>
      ) : (
        <div className="space-y-4">
          {matchedSignals.length === 0 ? (
            <div
              data-testid="alerts-empty-matched"
              className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 text-center text-xs text-[#59656C] dark:text-slate-400"
            >
              No active disruption alerts affect your mapped facilities, lanes, or partners.
            </div>
          ) : (
            <div className="space-y-3">
              {matchedSignals.map((signal) => {
                const ack = ackBySignalId.get(signal.signalId);
                const facHits = (feed?.facilityMatches ?? []).filter(
                  (m) => m.signalId === signal.signalId,
                );
                const laneHits = (feed?.laneMatches ?? []).filter(
                  (m) => m.signalId === signal.signalId,
                );
                const partnerHits = (feed?.partnerRegionAlerts ?? []).filter(
                  (a) => a.signalId === signal.signalId,
                );
                const isMuted = ack?.status === "MUTED";
                const isAcked = ack?.status === "ACKNOWLEDGED";
                const checkedLabel = formatUtcTimestamp(
                  signal.lastSeenAt ?? signal.publishedAt,
                );

                return (
                  <div
                    key={signal.signalId}
                    data-testid={`alert-card-${signal.signalId}`}
                    className={`rounded-xl border p-3 space-y-2 transition ${
                      isMuted
                        ? "border-[#E2E5E1] dark:border-slate-800/70 bg-white dark:bg-slate-900/30 opacity-65"
                        : signal.severity === "RED"
                          ? "border-[#F6C8C4] dark:border-red-500/35 bg-[#FDF2F2] dark:bg-red-950/20"
                          : "border-[#F2D59B] dark:border-amber-500/35 bg-[#FEF7E6] dark:bg-amber-950/15"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              signal.severity === "RED"
                                ? "bg-[#FDF2F2] dark:bg-red-500/20 text-[#B42318] dark:text-red-300 border border-[#F6C8C4] dark:border-red-500/40"
                                : "bg-[#FEF7E6] dark:bg-amber-500/20 text-[#9A5B00] dark:text-amber-300 border border-[#F2D59B] dark:border-amber-500/40"
                            }`}
                          >
                            {signal.severity} · {signal.kind.replace(/_/g, " ")}
                          </span>
                          <span
                            data-testid="signal-source-badge"
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${sourceBadgeStyle(signal.sourceType)}`}
                          >
                            {formatRiskSignalSource(signal.sourceType)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${verificationBadgeStyle(signal.verificationStatus)}`}
                          >
                            {signal.verificationStatus}
                          </span>
                        </div>
                        <h4 className="text-xs font-semibold text-[#11181C] dark:text-white leading-snug">
                          {signal.title}
                        </h4>
                      </div>
                    </div>

                    {signal.sourceType === "DEMO" && (
                      <p className="text-[10px] text-purple-800 dark:text-purple-300 bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-500/25 rounded px-2 py-1">
                        Sample demo corridor — excluded from operational alert counts &amp; exports by default.
                      </p>
                    )}

                    {signal.description && (
                      <p className="text-[11px] text-[#2C363C] dark:text-slate-300 leading-relaxed">
                        {signal.description}
                      </p>
                    )}

                    {/* Affected Network Matches */}
                    {(facHits.length > 0 ||
                      laneHits.length > 0 ||
                      partnerHits.length > 0) && (
                      <div className="space-y-1.5 pt-1 border-t border-[#E2E5E1] dark:border-slate-800/80">
                        {facHits.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                              Facilities:
                            </span>
                            {facHits.map((m) => (
                              <button
                                key={`${m.facilityId}-${m.matchType}`}
                                type="button"
                                onClick={() => onSelectFacility(m.facilityId)}
                                className="rounded bg-[#ECEEEB] dark:bg-slate-800 hover:bg-[#E2E5E1] dark:hover:bg-slate-700 px-1.5 py-0.5 text-[10px] text-cyan-800 dark:text-cyan-200 transition"
                              >
                                {facById.get(m.facilityId)?.name ?? m.facilityId.slice(0, 8)}
                              </button>
                            ))}
                          </div>
                        )}
                        {laneHits.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                              Lanes:
                            </span>
                            {laneHits.map((m) => {
                              const lane = laneById.get(m.laneId);
                              return (
                                <button
                                  key={m.laneId}
                                  type="button"
                                  onClick={() => onSelectLane(m.laneId)}
                                  className="rounded bg-[#ECEEEB] dark:bg-slate-800 hover:bg-[#E2E5E1] dark:hover:bg-slate-700 px-1.5 py-0.5 text-[10px] text-[#9A5B00] dark:text-amber-200 transition"
                                >
                                  {lane?.materialCategory ?? "Lane"} (
                                  {m.matchedChokepoints.join(", ")})
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {partnerHits.length > 0 && (
                          <div className="flex items-center gap-1.5 text-[10px] text-[#B42318] dark:text-rose-300">
                            <ShieldAlert className="h-3 w-3 shrink-0" />
                            <span>
                              Anonymized Tier-2+ partner exposure:{" "}
                              {partnerHits
                                .map((p) => p.countryCode ?? p.regionCode ?? "Regional")
                                .join(", ")}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {(laneHits.length > 0 || facHits.length > 0) && (() => {
                      const exposure = computeDownstreamBuyerExposure({
                        products,
                        inputs,
                        facilities,
                        lanes,
                        disruptedFacilityIds: new Set(facHits.map((m) => m.facilityId)),
                        disruptedLaneIds: new Set(laneHits.map((m) => m.laneId)),
                      });
                      if (exposure.exposedProducts.length === 0 && exposure.status !== "NO_LINKED_BOM_DATA") return null;
                      return (
                        <div
                          data-testid={`alert-buyer-exposure-${signal.signalId}`}
                          className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-white/80 dark:bg-slate-950/60 px-2 py-1.5 text-[10px] space-y-1"
                        >
                          {exposure.exposedProducts.length > 0 && (
                            <div className="text-[#2C363C] dark:text-slate-300">
                              <span className="font-semibold">Exposed products:</span>{" "}
                              {exposure.exposedProducts.map((p) => p.productName).join(", ")}
                            </div>
                          )}
                          {exposure.status === "EXPOSED" ? (
                            <div className="text-[#B42318] dark:text-red-300">
                              <span className="font-semibold">Exposed buyers:</span>{" "}
                              {exposure.exposedBuyers
                                .map((b) => `${b.buyerName} (${b.countryCode})`)
                                .join(", ")}
                            </div>
                          ) : exposure.status === "NO_LINKED_BOM_DATA" ? (
                            <p className="text-[#9A5B00] dark:text-amber-300">
                              No linked BOM data. {exposure.assumptionNote}
                            </p>
                          ) : exposure.status === "NO_LINKED_BUYER_DATA" ? (
                            <div className="text-[#9A5B00] dark:text-amber-300 flex flex-wrap items-center gap-1.5">
                              <span>
                                No linked buyer data ({exposure.linkedDownstreamLanes}/
                                {exposure.totalDownstreamLanes} outbound lanes mapped).
                              </span>
                              {onOpenProductBuyerLinker && (
                                <button
                                  type="button"
                                  onClick={onOpenProductBuyerLinker}
                                  className="underline font-medium cursor-pointer"
                                >
                                  Link buyers
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="text-[#046C4E] dark:text-emerald-300">
                              No buyers exposed.
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {(signal.sourceUrls.length > 0 || checkedLabel) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-[#59656C] dark:text-slate-400">
                        {signal.sourceUrls.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            {signal.sourceUrls.slice(0, 3).map((url, idx) => (
                              <a
                                key={url}
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-cyan-800 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 underline"
                              >
                                {extractUrlHostLabel(url, idx)}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ))}
                          </div>
                        )}
                        {checkedLabel && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                            <Clock className="h-2.5 w-2.5" />
                            {signal.lastSeenAt ? "Last checked:" : "Observed:"} {checkedLabel}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Acknowledge / Mute Controls */}
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E2E5E1] dark:border-slate-800/70">
                      <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                        {isAcked
                          ? "✓ Acknowledged"
                          : isMuted
                            ? "Muted for org"
                            : "Unacknowledged"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Reason"
                          value={
                            reasonBySignal[signal.signalId] ??
                            ackBySignalId.get(signal.signalId)?.reason ??
                            ""
                          }
                          onChange={(e) =>
                            setReasonBySignal((prev) => ({
                              ...prev,
                              [signal.signalId]: e.target.value as
                                | AlertAckReason
                                | "",
                            }))
                          }
                          className="rounded-md border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-1 py-0.5 text-[10px] text-[#2C363C] dark:text-slate-300"
                        >
                          <option value="">Reason (optional)</option>
                          {(Object.keys(ACK_REASON_LABELS) as AlertAckReason[]).map(
                            (r) => (
                              <option key={r} value={r}>
                                {ACK_REASON_LABELS[r]}
                              </option>
                            ),
                          )}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            void onAcknowledge(
                              signal.signalId,
                              "ACKNOWLEDGED",
                              (reasonBySignal[signal.signalId] ?? ackBySignalId.get(signal.signalId)?.reason) || null,
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                            isAcked
                              ? "border-[#B3DFD0] dark:border-emerald-500/50 bg-[#E6F4EF] dark:bg-emerald-500/20 text-[#046C4E] dark:text-emerald-200"
                              : "border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#2C363C] dark:text-slate-300 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 hover:text-[#11181C] dark:hover:text-white"
                          }`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Acknowledge
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void onAcknowledge(
                              signal.signalId,
                              "MUTED",
                              (reasonBySignal[signal.signalId] ?? ackBySignalId.get(signal.signalId)?.reason) || null,
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                            isMuted
                              ? "border-[#F2D59B] dark:border-amber-500/50 bg-[#FEF7E6] dark:bg-amber-500/20 text-[#9A5B00] dark:text-amber-200"
                              : "border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#59656C] dark:text-slate-400 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 hover:text-[#11181C] dark:hover:text-white"
                          }`}
                        >
                          <BellOff className="h-3 w-3" />
                          Mute
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {unmatchedSignals.length > 0 && (
            <div
              data-testid="global-watchlist-section"
              className="space-y-2.5 pt-2 border-t border-[#E2E5E1] dark:border-slate-800/80"
            >
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#59656C] dark:text-slate-400">
                  Global Watchlist (unmatched)
                </h4>
                <p className="text-[10px] text-[#59656C] dark:text-slate-500 mt-0.5">
                  Monitored global corridors not intersecting your current network.
                </p>
              </div>
              <div className="space-y-2">
                {unmatchedSignals.map((signal) => {
                  const checkedLabel = formatUtcTimestamp(
                    signal.lastSeenAt ?? signal.publishedAt,
                  );
                  return (
                    <div
                      key={signal.signalId}
                      data-testid={`watchlist-card-${signal.signalId}`}
                      className="rounded-xl border border-[#E2E5E1] dark:border-slate-800/80 bg-white dark:bg-slate-900/45 p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium uppercase bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300 border border-[#C7CDC5] dark:border-slate-700">
                          {signal.severity} · {signal.kind.replace(/_/g, " ")}
                        </span>
                        <span
                          data-testid="signal-source-badge"
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${sourceBadgeStyle(signal.sourceType)}`}
                        >
                          {formatRiskSignalSource(signal.sourceType)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${verificationBadgeStyle(signal.verificationStatus)}`}
                        >
                          {signal.verificationStatus}
                        </span>
                      </div>
                      <h5 className="text-xs font-medium text-[#11181C] dark:text-slate-200 leading-snug">
                        {signal.title}
                      </h5>
                      {signal.description && (
                        <p className="text-[11px] text-[#59656C] dark:text-slate-400 leading-relaxed">
                          {signal.description}
                        </p>
                      )}
                      {(signal.sourceUrls.length > 0 || checkedLabel) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] text-[#59656C] dark:text-slate-400">
                          {signal.sourceUrls.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2">
                              {signal.sourceUrls.slice(0, 2).map((url, idx) => (
                                <a
                                  key={url}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200 underline"
                                >
                                  {extractUrlHostLabel(url, idx)}
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              ))}
                            </div>
                          )}
                          {checkedLabel && (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                              <Clock className="h-2.5 w-2.5" />
                              {signal.lastSeenAt ? "Last checked:" : "Observed:"} {checkedLabel}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
