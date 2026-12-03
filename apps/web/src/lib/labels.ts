import type {
  CompliancePackId,
  EsgLedgerAttributionMethod,
  FinancialConfidenceBadge,
  LocationPrecision,
  RiskSignalSource,
  Scope3AttributionMethod,
} from "@kulgo/shared";
import type { LiveAlertFeedResponse } from "./api.js";

/**
 * Plain-English labels for backend LocationPrecision enum values.
 */
export function formatLocationPrecision(
  precision: LocationPrecision | string,
): string {
  if (precision === "SITE_VERIFIED") return "Verified Site";
  if (precision === "HQ_ESTIMATED") return "Estimated city center";
  return precision.replace(/_/g, " ");
}

/**
 * Plain-English labels for Graph node badges while preserving Network-Verified.
 */
export function formatGraphNodeBadge(badge: string): string {
  if (badge === "HQ_ESTIMATED") return "Estimated HQ";
  if (badge === "SITE_VERIFIED") return "Verified Site";
  if (badge === "NETWORK-VERIFIED") return "Network-Verified";
  return badge;
}

const COMPLIANCE_PACK_LABELS: Record<CompliancePackId, string> = {
  GLOBAL_GHG_ISSB: "Global GHG + ISSB",
  EU: "EU Pack",
  UK: "UK Pack",
  US: "US Pack",
  APAC: "APAC Pack",
  AFRICA: "Africa Pack",
};

export function formatCompliancePackLabel(
  packId: CompliancePackId | string,
): string {
  return (
    COMPLIANCE_PACK_LABELS[packId as CompliancePackId] ??
    packId.replace(/_/g, " ")
  );
}

const RISK_SIGNAL_SOURCE_LABELS: Record<RiskSignalSource, string> = {
  DEMO: "Demo",
  MANUAL: "Manual",
  EXTERNAL: "Live / External",
};

export function formatRiskSignalSource(
  sourceType: RiskSignalSource | string | undefined,
): string {
  if (!sourceType) return "Live / External";
  return (
    RISK_SIGNAL_SOURCE_LABELS[sourceType as RiskSignalSource] ??
    sourceType.replace(/_/g, " ")
  );
}

export function formatUtcTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  const d = new Date(parsed);
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function extractUrlHostLabel(url: string, fallbackIndex: number): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, "");
    return host || `Source ${fallbackIndex + 1}`;
  } catch {
    return `Source ${fallbackIndex + 1}`;
  }
}

const ATTRIBUTION_METHOD_LABELS: Record<
  EsgLedgerAttributionMethod | Scope3AttributionMethod,
  string
> = {
  PHYSICAL_FACTOR: "Physical emission factor",
  PCF_VOLUME: "Supplier PCF (volume)",
  ECONOMIC_INTENSITY: "Economic intensity",
  ALLOCATION_RATIO: "Allocation ratio",
  SPEND_EEIO: "Spend-based (EEIO)",
  SECTOR_BASELINE: "Sector baseline",
  DIRECT_REPORTED: "Direct reported",
  FACILITY_SCOPE_SPLIT: "Estimated facility emissions split",
  GRID_LOCATION_BASED: "Grid (location-based)",
  GRID_MARKET_BASED: "Grid (market-based)",
  FREIGHT_WTW: "Freight (well-to-wheel)",
};

export function formatAttributionMethod(method: string): string {
  return (
    ATTRIBUTION_METHOD_LABELS[
      method as EsgLedgerAttributionMethod | Scope3AttributionMethod
    ] ?? method.replace(/_/g, " ")
  );
}

const CONFIDENCE_BADGE_LABELS: Record<FinancialConfidenceBadge, string> = {
  CONTRACTED: "Contracted",
  IMPORTED: "Imported",
  HYBRID: "Hybrid",
  ESTIMATED: "Estimated",
};

export function formatConfidenceBadge(badge: FinancialConfidenceBadge | string): string {
  return (
    CONFIDENCE_BADGE_LABELS[badge as FinancialConfidenceBadge] ??
    badge.replace(/_/g, " ")
  );
}

/**
 * Returns the set of signalIds that intersect the organization's mapped
 * facilities, lanes, or verified partner networks.
 */
export function getMatchedSignalIds(
  feed: LiveAlertFeedResponse | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!feed) return ids;
  for (const m of feed.facilityMatches) ids.add(m.signalId);
  for (const m of feed.laneMatches) ids.add(m.signalId);
  for (const a of feed.partnerRegionAlerts) ids.add(a.signalId);
  return ids;
}

/**
 * Counts unread (unacknowledged/unmuted) RED and YELLOW alerts that actually
 * intersect the organization's mapped network. Unmatched global watchlist
 * signals are excluded, and DEMO signals are excluded from operational totals
 * by default unless `includeDemo` is explicitly set to `true`.
 */
export function countUnreadMatchedAlerts(
  feed: LiveAlertFeedResponse | null | undefined,
  options?: { includeDemo?: boolean },
): { unreadRedCount: number; unreadAmberCount: number } {
  if (!feed) return { unreadRedCount: 0, unreadAmberCount: 0 };
  const includeDemo = options?.includeDemo ?? false;
  const matchedIds = getMatchedSignalIds(feed);
  const ackedIds = new Set(feed.acknowledgements.map((a) => a.signalId));
  let unreadRedCount = 0;
  let unreadAmberCount = 0;
  for (const s of feed.signals) {
    if (!matchedIds.has(s.signalId) || ackedIds.has(s.signalId)) continue;
    if (!includeDemo && s.sourceType === "DEMO") continue;
    if (s.severity === "RED") unreadRedCount += 1;
    else if (s.severity === "YELLOW") unreadAmberCount += 1;
  }
  return { unreadRedCount, unreadAmberCount };
}

/**
 * Counts matched DEMO signals separately so the UI can surface sample demo
 * coverage without inflating operational totals.
 */
export function countDemoMatchedAlerts(
  feed: LiveAlertFeedResponse | null | undefined,
): number {
  if (!feed) return 0;
  const matchedIds = getMatchedSignalIds(feed);
  return feed.signals.filter(
    (s) => s.sourceType === "DEMO" && matchedIds.has(s.signalId),
  ).length;
}

export type PeriodWindowPreset = "90D" | "QTD" | "YTD" | "12M";

export const PERIOD_WINDOW_PRESETS: ReadonlyArray<{
  id: PeriodWindowPreset;
  label: string;
  shortLabel: string;
}> = [
  { id: "90D", label: "Next 90 days", shortLabel: "Next 90d" },
  { id: "QTD", label: "Quarter-to-date (QTD)", shortLabel: "QTD" },
  { id: "YTD", label: "Year-to-date (YTD)", shortLabel: "YTD" },
  { id: "12M", label: "Next 12 months", shortLabel: "Next 12M" },
];

function toUtcIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Resolves [windowStart, windowEndExclusive) UTC YYYY-MM-DD bounds for a preset.
 */
export function resolvePeriodWindowBounds(
  preset: PeriodWindowPreset,
  now: Date = new Date(),
): { windowStart: string; windowEndExclusive: string; label: string } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const todayUtc = new Date(Date.UTC(year, month, day));

  if (preset === "QTD") {
    const quarterStartMonth = Math.floor(month / 3) * 3;
    const start = new Date(Date.UTC(year, quarterStartMonth, 1));
    const endExcl = new Date(Date.UTC(year, month, day + 1));
    return {
      windowStart: toUtcIsoDate(start),
      windowEndExclusive: toUtcIsoDate(endExcl),
      label: `QTD (${toUtcIsoDate(start)} – ${toUtcIsoDate(todayUtc)})`,
    };
  }

  if (preset === "YTD") {
    const start = new Date(Date.UTC(year, 0, 1));
    const endExcl = new Date(Date.UTC(year, month, day + 1));
    return {
      windowStart: toUtcIsoDate(start),
      windowEndExclusive: toUtcIsoDate(endExcl),
      label: `YTD (${toUtcIsoDate(start)} – ${toUtcIsoDate(todayUtc)})`,
    };
  }

  if (preset === "12M") {
    const endExcl = new Date(Date.UTC(year + 1, month, day));
    return {
      windowStart: toUtcIsoDate(todayUtc),
      windowEndExclusive: toUtcIsoDate(endExcl),
      label: `Next 12M (${toUtcIsoDate(todayUtc)} – ${toUtcIsoDate(endExcl)})`,
    };
  }

  // Default: 90D
  const endExcl = new Date(Date.UTC(year, month, day + 90));
  return {
    windowStart: toUtcIsoDate(todayUtc),
    windowEndExclusive: toUtcIsoDate(endExcl),
    label: `Next 90d (${toUtcIsoDate(todayUtc)} – ${toUtcIsoDate(endExcl)})`,
  };
}
