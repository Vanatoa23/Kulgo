import {
  resolveFacilityRole,
  resolveLaneDirection,
  type Facility,
  type FacilityRelationshipRole,
  type Product,
  type RiskSignal,
  type RiskStatus,
  type SupplyInput,
  type SupplyLane,
  type WorkspaceNetworkResponse,
} from "@kulgo/shared";

export type RgbColor = readonly [number, number, number];
export type RgbaColor = readonly [number, number, number, number];

export const RISK_COLORS: Record<RiskStatus, RgbColor> = {
  GREEN: [16, 185, 129],
  YELLOW: [245, 158, 11],
  RED: [239, 68, 68],
};

/**
 * Muted steel/slate baseline color for healthy (GREEN) corridors on the map
 * so only at-risk (YELLOW/RED), hovered, or selected corridors draw visual focus.
 */
export const INSTITUTIONAL_BASELINE_PATH_COLOR: RgbaColor = [120, 138, 162, 135];

export type LaneRiskTier = "CRITICAL" | "ELEVATED" | "BASELINE";

export interface LaneCommercialRiskContext {
  atRiskVolumePct?: number | null;
  laneCommercialState?: string | null;
}

/**
 * Single source of truth for classifying a corridor's visual risk tier across
 * map coloring, line width, and at-risk facility label highlighting.
 */
export function classifyLaneRiskTier(
  lane: Pick<SupplyLane, "riskStatus">,
  derived?: LaneCommercialRiskContext | null,
): LaneRiskTier {
  if (
    lane.riskStatus === "RED" ||
    derived?.laneCommercialState === "LAPSED_UNCONTRACTED"
  ) {
    return "CRITICAL";
  }
  if (
    lane.riskStatus === "YELLOW" ||
    (derived?.atRiskVolumePct ?? 0) > 30
  ) {
    return "ELEVATED";
  }
  return "BASELINE";
}

export interface WorkspaceFilterState {
  productId: string | null;
  inputId: string | null;
}

export interface WorkspaceSummaryStats {
  totalSpendEur: number;
  greenLaneCount: number;
  yellowLaneCount: number;
  redLaneCount: number;
  unverifiedHqCount: number;
  verifiedSiteCount: number;
  totalLanes: number;
  totalFacilities: number;
}

export interface FilteredWorkspaceResult {
  inputs: SupplyInput[];
  lanes: SupplyLane[];
  facilities: Facility[];
  stats: WorkspaceSummaryStats;
}

export interface CorridorArcDatum {
  laneId: string;
  lane: SupplyLane;
  fromFacility: Facility;
  toFacility: Facility;
  inputName: string | null;
  sourcePosition: [number, number];
  targetPosition: [number, number];
  /** Smooth 2D curved path in [lng, lat] coordinates for overhead (pitch: 0) readability. */
  path: [number, number][];
  /** Signed lateral bow ratio relative to canonical (minFacilityId -> maxFacilityId) chord. */
  canonicalLateralOffset: number;
  color: [number, number, number];
  width: number;
  parallelIndex: number;
  parallelCount: number;
}

export interface FacilityMarkerDatum {
  facilityId: string;
  facility: Facility;
  position: [number, number];
  fillColor: [number, number, number, number];
  lineColor: [number, number, number, number];
  radiusPixels: number;
  label: string;
}

export interface NetworkBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export function filterWorkspaceNetwork(
  network: WorkspaceNetworkResponse,
  filters: WorkspaceFilterState,
): FilteredWorkspaceResult {
  const { productId, inputId } = filters;

  const visibleInputs = productId
    ? network.inputs.filter((item) => item.productId === productId)
    : network.inputs;

  const allowedInputIds = productId
    ? new Set(visibleInputs.map((item) => item.inputId))
    : null;

  const facilitiesById = new Map(network.facilities.map((facility) => [facility.facilityId, facility]));
  const filteredLanes = network.lanes.filter((lane) => {
    if (productId && resolveLaneDirection(
      lane,
      facilitiesById.get(lane.fromFacilityId),
      facilitiesById.get(lane.toFacilityId),
    ) === "DOWNSTREAM") {
      return inputId === null && lane.productId === productId;
    }
    if (inputId !== null && lane.inputId !== inputId) return false;
    return allowedInputIds === null || Boolean(lane.inputId && allowedInputIds.has(lane.inputId));
  });

  const isFiltering = productId !== null || inputId !== null;
  let filteredFacilities: Facility[];

  if (!isFiltering) {
    filteredFacilities = network.facilities;
  } else {
    const connectedFacilityIds = new Set<string>();
    for (const lane of filteredLanes) {
      connectedFacilityIds.add(lane.fromFacilityId);
      connectedFacilityIds.add(lane.toFacilityId);
    }
    filteredFacilities = network.facilities.filter(
      (facility) =>
        facility.isOwnFacility || connectedFacilityIds.has(facility.facilityId),
    );
  }

  let totalSpendEur = 0;
  let greenLaneCount = 0;
  let yellowLaneCount = 0;
  let redLaneCount = 0;

  for (const lane of filteredLanes) {
    totalSpendEur += lane.annualSpendEur ?? 0;
    if (lane.riskStatus === "GREEN") {
      greenLaneCount += 1;
    } else if (lane.riskStatus === "YELLOW") {
      yellowLaneCount += 1;
    } else {
      redLaneCount += 1;
    }
  }

  let unverifiedHqCount = 0;
  let verifiedSiteCount = 0;
  for (const facility of filteredFacilities) {
    if (facility.locationPrecision === "SITE_VERIFIED") {
      verifiedSiteCount += 1;
    } else {
      unverifiedHqCount += 1;
    }
  }

  return {
    inputs: visibleInputs,
    lanes: filteredLanes,
    facilities: filteredFacilities,
    stats: {
      totalSpendEur,
      greenLaneCount,
      yellowLaneCount,
      redLaneCount,
      unverifiedHqCount,
      verifiedSiteCount,
      totalLanes: filteredLanes.length,
      totalFacilities: filteredFacilities.length,
    },
  };
}

export function computeCorridorWidth(
  volumeSharePct: number,
  annualSpendEur: number | null | undefined,
): number {
  const clampedShare = Math.max(0, Math.min(100, volumeSharePct));
  const shareComponent = 2 + (clampedShare / 100) * 4.5;
  const spendBoost =
    annualSpendEur && annualSpendEur > 0
      ? Math.min(2.5, Math.log10(annualSpendEur / 10000 + 1) * 0.9)
      : 0;
  return Number((shareComponent + spendBoost).toFixed(2));
}

const CORRIDOR_CURVE_SEGMENTS = 24;

/**
 * Generates a smooth 2D quadratic Bezier polyline in [lng, lat] space using a
 * Mercator-corrected perpendicular normal computed from the canonical endpoint
 * pair (canonicalFrom -> canonicalTo). Because the normal is anchored to the
 * canonical direction, parallel and bidirectional lanes bow onto strictly
 * distinct sides regardless of travel direction.
 */
export function buildCurvedCorridorPath(
  source: readonly [number, number],
  target: readonly [number, number],
  canonicalFrom: readonly [number, number],
  canonicalTo: readonly [number, number],
  canonicalLateralOffset: number,
  segments = CORRIDOR_CURVE_SEGMENTS,
): [number, number][] {
  const [sLng, sLat] = source;
  const [tLng, tLat] = target;
  const [cFromLng, cFromLat] = canonicalFrom;
  const [cToLng, cToLat] = canonicalTo;

  const avgLatRad = (((sLat + tLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(avgLatRad));

  const dx = (cToLng - cFromLng) * cosLat;
  const dy = cToLat - cFromLat;
  const chordLen = Math.hypot(dx, dy);

  if (chordLen < 1e-6 || Math.abs(canonicalLateralOffset) < 1e-6) {
    return [
      [sLng, sLat],
      [tLng, tLat],
    ];
  }

  // Unit perpendicular vector in isotropic (lon * cosLat, lat) plane
  const nx = -dy / chordLen;
  const ny = dx / chordLen;

  // For a quadratic Bezier, midpoint displacement = 0.5 * controlPointOffset.
  // Multiply by 2 so the visible midpoint bow equals canonicalLateralOffset * chordLen.
  const controlOffset = chordLen * canonicalLateralOffset * 2;
  const midLng = (sLng + tLng) / 2;
  const midLat = (sLat + tLat) / 2;
  const ctrlLng = midLng + (nx * controlOffset) / cosLat;
  const ctrlLat = midLat + ny * controlOffset;

  const path: [number, number][] = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const inv = 1 - t;
    const lng = inv * inv * sLng + 2 * inv * t * ctrlLng + t * t * tLng;
    const lat = inv * inv * sLat + 2 * inv * t * ctrlLat + t * t * tLat;
    path.push([lng, lat]);
  }
  return path;
}

export function buildCorridorArcs(
  lanes: readonly SupplyLane[],
  facilitiesById: ReadonlyMap<string, Facility>,
  inputsById?: ReadonlyMap<string, SupplyInput>,
): CorridorArcDatum[] {
  interface ValidCorridorEntry {
    lane: SupplyLane;
    fromFacility: Facility;
    toFacility: Facility;
    canonicalFrom: Facility;
    canonicalTo: Facility;
    pairKey: string;
  }

  const groupsByPair = new Map<string, ValidCorridorEntry[]>();

  for (const lane of lanes) {
    const fromFacility = facilitiesById.get(lane.fromFacilityId);
    const toFacility = facilitiesById.get(lane.toFacilityId);
    if (!fromFacility || !toFacility) {
      continue;
    }

    const isForwardCanonical = lane.fromFacilityId <= lane.toFacilityId;
    const canonicalFrom = isForwardCanonical ? fromFacility : toFacility;
    const canonicalTo = isForwardCanonical ? toFacility : fromFacility;
    const pairKey = `${canonicalFrom.facilityId}::${canonicalTo.facilityId}`;

    const group = groupsByPair.get(pairKey) ?? [];
    group.push({
      lane,
      fromFacility,
      toFacility,
      canonicalFrom,
      canonicalTo,
      pairKey,
    });
    groupsByPair.set(pairKey, group);
  }

  // Sort each endpoint pair group deterministically by laneId so curve side
  // never jumps when upstream filters change input array order.
  const layoutByLaneId = new Map<
    string,
    { parallelIndex: number; parallelCount: number; canonicalLateralOffset: number }
  >();

  for (const group of groupsByPair.values()) {
    const sorted = [...group].sort((a, b) =>
      a.lane.laneId.localeCompare(b.lane.laneId),
    );
    const parallelCount = sorted.length;
    for (let idx = 0; idx < parallelCount; idx += 1) {
      const entry = sorted[idx]!;
      let canonicalLateralOffset = 0.04;
      if (parallelCount === 2) {
        canonicalLateralOffset = idx === 0 ? -0.14 : 0.14;
      } else if (parallelCount > 2) {
        const maxSpread = Math.min(0.24, 0.14 + (parallelCount - 2) * 0.04);
        const step = (maxSpread * 2) / (parallelCount - 1);
        canonicalLateralOffset = Number(
          (-maxSpread + idx * step).toFixed(4),
        );
      }
      layoutByLaneId.set(entry.lane.laneId, {
        parallelIndex: idx,
        parallelCount,
        canonicalLateralOffset,
      });
    }
  }

  const arcs: CorridorArcDatum[] = [];

  for (const lane of lanes) {
    const fromFacility = facilitiesById.get(lane.fromFacilityId);
    const toFacility = facilitiesById.get(lane.toFacilityId);
    if (!fromFacility || !toFacility) {
      continue;
    }

    const isForwardCanonical = lane.fromFacilityId <= lane.toFacilityId;
    const canonicalFrom = isForwardCanonical ? fromFacility : toFacility;
    const canonicalTo = isForwardCanonical ? toFacility : fromFacility;
    const layout = layoutByLaneId.get(lane.laneId) ?? {
      parallelIndex: 0,
      parallelCount: 1,
      canonicalLateralOffset: 0.04,
    };

    const sourcePosition: [number, number] = [fromFacility.lng, fromFacility.lat];
    const targetPosition: [number, number] = [toFacility.lng, toFacility.lat];
    const path = buildCurvedCorridorPath(
      sourcePosition,
      targetPosition,
      [canonicalFrom.lng, canonicalFrom.lat],
      [canonicalTo.lng, canonicalTo.lat],
      layout.canonicalLateralOffset,
    );

    const baseRgb = RISK_COLORS[lane.riskStatus];
    const [r, g, b] = baseRgb;
    const linkedInput = lane.inputId ? inputsById?.get(lane.inputId) : undefined;

    arcs.push({
      laneId: lane.laneId,
      lane,
      fromFacility,
      toFacility,
      inputName: linkedInput?.name ?? null,
      sourcePosition,
      targetPosition,
      path,
      canonicalLateralOffset: layout.canonicalLateralOffset,
      color: [r, g, b],
      width: computeCorridorWidth(lane.volumeSharePct, lane.annualSpendEur),
      parallelIndex: layout.parallelIndex,
      parallelCount: layout.parallelCount,
    });
  }

  return arcs;
}

export function buildFacilityMarkers(
  facilities: readonly Facility[],
  selectedFacilityId?: string | null,
): FacilityMarkerDatum[] {
  return facilities.map((facility) => {
    const isSelected = facility.facilityId === selectedFacilityId;
    let fillColor: [number, number, number, number];
    let lineColor: [number, number, number, number];
    let radiusPixels: number;

    if (facility.isOwnFacility) {
      fillColor = [16, 185, 129, 240]; // Emerald own HQ
      lineColor = [236, 253, 245, 255];
      radiusPixels = isSelected ? 12 : 10;
    } else if (facility.isPartnerVerified) {
      fillColor = [20, 184, 166, 240]; // Teal Network-Verified partner
      lineColor = [167, 243, 208, 255];
      radiusPixels = isSelected ? 11 : 9;
    } else if (facility.locationPrecision === "SITE_VERIFIED") {
      fillColor = [6, 182, 212, 230]; // Cyan verified site
      lineColor = [207, 250, 254, 255];
      radiusPixels = isSelected ? 10 : 8;
    } else {
      fillColor = [245, 158, 11, 185]; // Amber HQ estimated
      lineColor = [254, 243, 199, 255];
      radiusPixels = isSelected ? 9 : 7;
    }

    return {
      facilityId: facility.facilityId,
      facility,
      position: [facility.lng, facility.lat],
      fillColor,
      lineColor,
      radiusPixels,
      label: facility.isPartnerVerified
        ? `✓ ${facility.name}`
        : facility.name,
    };
  });
}

export function computeFacilitiesBounds(
  facilities: readonly Facility[],
): NetworkBounds | null {
  const first = facilities[0];
  if (!first) {
    return null;
  }

  let minLng = first.lng;
  let maxLng = first.lng;
  let minLat = first.lat;
  let maxLat = first.lat;

  for (let i = 1; i < facilities.length; i += 1) {
    const item = facilities[i];
    if (!item) continue;
    if (item.lng < minLng) minLng = item.lng;
    if (item.lng > maxLng) maxLng = item.lng;
    if (item.lat < minLat) minLat = item.lat;
    if (item.lat > maxLat) maxLat = item.lat;
  }

  if (maxLng - minLng < 0.25) {
    minLng = Math.max(-180, minLng - 0.5);
    maxLng = Math.min(180, maxLng + 0.5);
  }
  if (maxLat - minLat < 0.25) {
    minLat = Math.max(-85, minLat - 0.5);
    maxLat = Math.min(85, maxLat + 0.5);
  }

  return { minLng, minLat, maxLng, maxLat };
}

export function formatEur(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "—";
  }
  if (amount >= 1_000_000) {
    return `€${(amount / 1_000_000).toFixed(2)}M`;
  }
  if (amount >= 1_000) {
    return `€${Math.round(amount / 1_000)}k`;
  }
  return `€${Math.round(amount).toLocaleString("en-US")}`;
}

export const RISK_HEX_COLORS: Record<RiskStatus, string> = {
  GREEN: "#10b981",
  YELLOW: "#f59e0b",
  RED: "#ef4444",
};

export interface RiskSignalPolygonDatum {
  signalId: string;
  signal: RiskSignal;
  polygon: [number, number][];
  fillColor: [number, number, number, number];
  lineColor: [number, number, number, number];
}

export function parseWktPolygonRing(wkt: string): [number, number][] {
  const match = /POLYGON\s*\(\s*\(([^)]+)\)/i.exec(wkt.trim());
  if (!match?.[1]) {
    return [];
  }
  const coords: [number, number][] = [];
  for (const pair of match[1].split(",")) {
    const parts = pair.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      coords.push([lng, lat]);
    }
  }
  return coords;
}

export function buildRiskSignalPolygons(
  riskSignals: readonly RiskSignal[],
): RiskSignalPolygonDatum[] {
  const polygons: RiskSignalPolygonDatum[] = [];
  for (const signal of riskSignals) {
    if (!signal.active) continue;
    const polygon = parseWktPolygonRing(signal.polygonWkt);
    if (polygon.length < 3) continue;
    const [r, g, b] = RISK_COLORS[signal.severity];
    polygons.push({
      signalId: signal.signalId,
      signal,
      polygon,
      fillColor: [r, g, b, signal.severity === "RED" ? 48 : 38],
      lineColor: [r, g, b, 210],
    });
  }
  return polygons;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * Greedily selects non-overlapping facility labels in screen space, prioritizing
 * the focused/hovered facility, own hubs, and facilities on elevated/critical lanes.
 */
export function selectNonOverlappingLabels(
  markers: readonly FacilityMarkerDatum[],
  project: (position: [number, number]) => ScreenPoint,
  options: {
    activeFocusId: string | null;
    atRiskFacilityIds: ReadonlySet<string>;
    paddingX?: number;
    paddingY?: number;
  },
): FacilityMarkerDatum[] {
  const {
    activeFocusId,
    atRiskFacilityIds,
    paddingX = 8,
    paddingY = 6,
  } = options;

  const getPriority = (m: FacilityMarkerDatum): number => {
    if (m.facilityId === activeFocusId) return 4;
    if (m.facility.isOwnFacility) return 3;
    if (atRiskFacilityIds.has(m.facilityId)) return 2;
    return 1;
  };

  const sorted = [...markers].sort((a, b) => {
    const diff = getPriority(b) - getPriority(a);
    if (diff !== 0) return diff;
    return a.facilityId.localeCompare(b.facilityId);
  });

  interface Rect {
    left: number;
    right: number;
    top: number;
    bottom: number;
  }

  const acceptedBoxes: Rect[] = [];
  const selected: FacilityMarkerDatum[] = [];

  for (const marker of sorted) {
    const pt = project(marker.position);
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;

    const charCount = Math.min(marker.label.length, 32);
    const width = Math.max(56, charCount * 6.6 + 14);
    const height = 20;
    const box: Rect = {
      left: pt.x - width / 2 - paddingX,
      right: pt.x + width / 2 + paddingX,
      top: pt.y - 14 - height - paddingY,
      bottom: pt.y - 14 + paddingY,
    };

    const isFocused = marker.facilityId === activeFocusId;
    const overlaps = acceptedBoxes.some(
      (existing) =>
        box.left < existing.right &&
        box.right > existing.left &&
        box.top < existing.bottom &&
        box.bottom > existing.top,
    );

    if (isFocused || !overlaps) {
      acceptedBoxes.push(box);
      selected.push(marker);
    }
  }

  return selected;
}

export interface LogicalGraphNodeModel {
  id: string;
  kind: "product" | "input" | "facility";
  entityId: string;
  position: { x: number; y: number };
  label: string;
  subtitle: string;
  badge: string;
  riskStatus: RiskStatus;
  facilityRole?: FacilityRelationshipRole;
  isOwnFacility?: boolean;
  isPartnerVerified?: boolean;
  isSpof?: boolean;
  isSelected: boolean;
}

export interface LogicalGraphEdgeModel {
  id: string;
  source: string;
  target: string;
  kind: "bom" | "supply" | "delivery";
  laneId: string | null;
  riskStatus: RiskStatus | null;
  color: string;
  label: string;
  shortLabel?: string;
  labelPositionT?: number;
  animated: boolean;
  isSelected: boolean;
}

export interface LogicalGraphModel {
  nodes: LogicalGraphNodeModel[];
  edges: LogicalGraphEdgeModel[];
}

function abbreviateMode(mode: string): string {
  if (mode === "MULTIMODAL") return "MULTI";
  return mode;
}

export function buildLogicalGraphModel(params: {
  products: readonly Product[];
  inputs: readonly SupplyInput[];
  facilities: readonly Facility[];
  lanes: readonly SupplyLane[];
  activeProductId: string | null;
  activeInputId: string | null;
  selectedFacilityId: string | null;
  selectedLaneId: string | null;
}): LogicalGraphModel {
  const {
    products,
    inputs,
    facilities,
    lanes,
    activeProductId,
    activeInputId,
    selectedFacilityId,
    selectedLaneId,
  } = params;

  const nodes: LogicalGraphNodeModel[] = [];
  const edges: LogicalGraphEdgeModel[] = [];

  const visibleProducts = activeProductId
    ? products.filter((p) => p.productId === activeProductId)
    : products;

  const visibleInputs = activeInputId
    ? inputs.filter((i) => i.inputId === activeInputId)
    : inputs;

  const visibleInputIds = new Set(visibleInputs.map((i) => i.inputId));
  const visibleFacilityIds = new Set(facilities.map((f) => f.facilityId));

  // Worst risk status per input & facility for status indicators
  const riskRank: Record<RiskStatus, number> = { GREEN: 0, YELLOW: 1, RED: 2 };
  const worstRisk = (a: RiskStatus, b: RiskStatus): RiskStatus =>
    riskRank[b] > riskRank[a] ? b : a;

  const inputRiskMap = new Map<string, RiskStatus>();
  const inputSupplierCountMap = new Map<string, Set<string>>();
  const facilityRiskMap = new Map<string, RiskStatus>();

  for (const lane of lanes) {
    if (lane.inputId) {
      inputRiskMap.set(
        lane.inputId,
        worstRisk(inputRiskMap.get(lane.inputId) ?? "GREEN", lane.riskStatus),
      );
      const set = inputSupplierCountMap.get(lane.inputId) ?? new Set<string>();
      set.add(lane.fromFacilityId);
      inputSupplierCountMap.set(lane.inputId, set);
    }
    facilityRiskMap.set(
      lane.fromFacilityId,
      worstRisk(
        facilityRiskMap.get(lane.fromFacilityId) ?? "GREEN",
        lane.riskStatus,
      ),
    );
    facilityRiskMap.set(
      lane.toFacilityId,
      worstRisk(
        facilityRiskMap.get(lane.toFacilityId) ?? "GREEN",
        lane.riskStatus,
      ),
    );
  }

  // Partition facilities into 3 distinct columns: Tier-1 Suppliers -> Own HQ -> Downstream Clients
  const supplierFacilities = facilities.filter(
    (f) => resolveFacilityRole(f) === "SUPPLIER",
  );
  const ownFacilities = facilities.filter(
    (f) => resolveFacilityRole(f) === "OWN",
  );
  const clientFacilities = facilities.filter(
    (f) => resolveFacilityRole(f) === "CLIENT",
  );

  // Generous column spacing (node width = 245px) in natural physical left-to-right order:
  // Tier-1 Suppliers -> Materials (BOM) -> Own HQ & Sites -> Finished Products -> Downstream Clients
  const COL_SUPPLIER_X = 40;
  const COL_INPUT_X = 420;
  const COL_OWN_X = 800;
  const COL_PRODUCT_X = 1180;
  const COL_CLIENT_X = 1560;

  const supplierGapY = 136;
  const inputGapY = 124;
  const ownGapY = 176;
  const productGapY = 148;
  const clientGapY = 160;

  const maxSpan = Math.max(
    Math.max(0, supplierFacilities.length - 1) * supplierGapY,
    Math.max(0, visibleInputs.length - 1) * inputGapY,
    Math.max(0, ownFacilities.length - 1) * ownGapY,
    Math.max(0, visibleProducts.length - 1) * productGapY,
    Math.max(0, clientFacilities.length - 1) * clientGapY,
  );
  const BASE_TOP_Y = 48;
  const centerStartY = (count: number, gap: number): number => {
    if (count <= 1) return BASE_TOP_Y + Math.round(maxSpan / 2);
    const span = (count - 1) * gap;
    return BASE_TOP_Y + Math.round((maxSpan - span) / 2);
  };

  // Column 1: Tier-1 Supplier Facilities
  const supplierStartY = centerStartY(supplierFacilities.length, supplierGapY);
  supplierFacilities.forEach((facility, idx) => {
    nodes.push({
      id: `facility:${facility.facilityId}`,
      kind: "facility",
      entityId: facility.facilityId,
      position: { x: COL_SUPPLIER_X, y: supplierStartY + idx * supplierGapY },
      label: facility.name,
      subtitle: `${facility.countryCode} · ${facility.sector ?? facility.kind}`,
      badge: facility.isPartnerVerified
        ? "NETWORK-VERIFIED"
        : facility.locationPrecision === "SITE_VERIFIED"
          ? "SITE_VERIFIED"
          : "HQ_ESTIMATED",
      riskStatus: facilityRiskMap.get(facility.facilityId) ?? "GREEN",
      facilityRole: "SUPPLIER",
      isOwnFacility: false,
      isPartnerVerified: facility.isPartnerVerified,
      isSelected: selectedFacilityId === facility.facilityId,
    });
  });

  // Column 2: SupplyInputs / Materials (BOM)
  const inputStartY = centerStartY(visibleInputs.length, inputGapY);
  visibleInputs.forEach((input, idx) => {
    const suppliers = inputSupplierCountMap.get(input.inputId);
    const isSpof = suppliers !== undefined && suppliers.size === 1;
    nodes.push({
      id: `input:${input.inputId}`,
      kind: "input",
      entityId: input.inputId,
      position: { x: COL_INPUT_X, y: inputStartY + idx * inputGapY },
      label: input.name,
      subtitle: input.category,
      badge: isSpof ? "SPOF" : input.unit,
      riskStatus: inputRiskMap.get(input.inputId) ?? "GREEN",
      isSpof,
      isSelected: activeInputId === input.inputId,
    });
  });

  // Column 3: Own HQ & Warehouses
  const ownStartY = centerStartY(ownFacilities.length, ownGapY);
  ownFacilities.forEach((facility, idx) => {
    nodes.push({
      id: `facility:${facility.facilityId}`,
      kind: "facility",
      entityId: facility.facilityId,
      position: { x: COL_OWN_X, y: ownStartY + idx * ownGapY },
      label: facility.name,
      subtitle: `${facility.countryCode} · Own ${facility.kind}`,
      badge: "OWN HQ",
      riskStatus: facilityRiskMap.get(facility.facilityId) ?? "GREEN",
      facilityRole: "OWN",
      isOwnFacility: true,
      isSelected: selectedFacilityId === facility.facilityId,
    });
  });

  // Column 4: Finished Products (assembled at Own Sites)
  const visibleProductIds = new Set(visibleProducts.map((p) => p.productId));
  const productStartY = centerStartY(visibleProducts.length, productGapY);
  visibleProducts.forEach((product, idx) => {
    const linkedInputs = visibleInputs.filter(
      (i) => i.productId === product.productId,
    );
    let prodRisk: RiskStatus = "GREEN";
    for (const inp of linkedInputs) {
      prodRisk = worstRisk(prodRisk, inputRiskMap.get(inp.inputId) ?? "GREEN");
    }
    nodes.push({
      id: `product:${product.productId}`,
      kind: "product",
      entityId: product.productId,
      position: { x: COL_PRODUCT_X, y: productStartY + idx * productGapY },
      label: product.name,
      subtitle: product.sku ?? `${linkedInputs.length} materials`,
      badge: "PRODUCT",
      riskStatus: prodRisk,
      isSelected: activeProductId === product.productId,
    });
  });

  // Column 5: Downstream Clients
  const clientStartY = centerStartY(clientFacilities.length, clientGapY);
  clientFacilities.forEach((facility, idx) => {
    nodes.push({
      id: `facility:${facility.facilityId}`,
      kind: "facility",
      entityId: facility.facilityId,
      position: { x: COL_CLIENT_X, y: clientStartY + idx * clientGapY },
      label: facility.name,
      subtitle: `${facility.countryCode} · ${facility.sector ?? "Client"}`,
      badge: facility.isPartnerVerified ? "NETWORK-VERIFIED" : "CLIENT",
      riskStatus: facilityRiskMap.get(facility.facilityId) ?? "GREEN",
      facilityRole: "CLIENT",
      isOwnFacility: false,
      isPartnerVerified: facility.isPartnerVerified,
      isSelected: selectedFacilityId === facility.facilityId,
    });
  });

  const facilitiesById = new Map(facilities.map((f) => [f.facilityId, f]));
  const inputsById = new Map(visibleInputs.map((i) => [i.inputId, i]));
  const ownSiteToProductPairs = new Set<string>();

  // SupplyLane edges (Green / Yellow / Red) in physical left-to-right flow
  for (const lane of lanes) {
    if (
      !visibleFacilityIds.has(lane.fromFacilityId) ||
      !visibleFacilityIds.has(lane.toFacilityId)
    ) {
      continue;
    }

    const fromFac = facilitiesById.get(lane.fromFacilityId);
    const toFac = facilitiesById.get(lane.toFacilityId);
    const fromRole = fromFac ? resolveFacilityRole(fromFac) : "SUPPLIER";
    const toRole = toFac ? resolveFacilityRole(toFac) : "OWN";

    const color = RISK_HEX_COLORS[lane.riskStatus];
    const isSelected = selectedLaneId === lane.laneId;
    const fullLabel = `${lane.volumeSharePct}% · ${lane.transportMode}`;
    const compactLabel = `${lane.volumeSharePct}% · ${abbreviateMode(lane.transportMode)}`;

    if (
      fromRole === "SUPPLIER" &&
      lane.inputId &&
      visibleInputIds.has(lane.inputId)
    ) {
      // Tier-1 Supplier -> Material (BOM) -> Own HQ
      edges.push({
        id: `lane-in:${lane.laneId}`,
        source: `facility:${lane.fromFacilityId}`,
        target: `input:${lane.inputId}`,
        kind: "supply",
        laneId: lane.laneId,
        riskStatus: lane.riskStatus,
        color,
        label: fullLabel,
        shortLabel: compactLabel,
        animated: lane.riskStatus === "RED" || isSelected,
        isSelected,
      });

      edges.push({
        id: `lane-del:${lane.laneId}`,
        source: `input:${lane.inputId}`,
        target: `facility:${lane.toFacilityId}`,
        kind: "delivery",
        laneId: lane.laneId,
        riskStatus: lane.riskStatus,
        color,
        label: `${lane.transportMode}`,
        shortLabel: abbreviateMode(lane.transportMode),
        animated: lane.riskStatus === "RED" || isSelected,
        isSelected,
      });

      const linkedInput = inputsById.get(lane.inputId);
      if (
        toRole === "OWN" &&
        linkedInput?.productId &&
        visibleProductIds.has(linkedInput.productId)
      ) {
        ownSiteToProductPairs.add(`${lane.toFacilityId}::${linkedInput.productId}`);
      }
    } else if (
      toRole === "CLIENT" &&
      lane.productId &&
      visibleProductIds.has(lane.productId)
    ) {
      // Own HQ -> Finished Product (BOM/assembly) -> Downstream Client
      if (fromRole === "OWN") {
        ownSiteToProductPairs.add(`${lane.fromFacilityId}::${lane.productId}`);
      }
      edges.push({
        id: `lane-del:${lane.laneId}`,
        source: `product:${lane.productId}`,
        target: `facility:${lane.toFacilityId}`,
        kind: "delivery",
        laneId: lane.laneId,
        riskStatus: lane.riskStatus,
        color,
        label: fullLabel,
        shortLabel: compactLabel,
        animated: lane.riskStatus === "RED" || isSelected,
        isSelected,
      });
    } else {
      // Direct facility -> facility edge (unlinked supplier -> own, internal, or unlinked own -> client)
      edges.push({
        id: `lane-del:${lane.laneId}`,
        source: `facility:${lane.fromFacilityId}`,
        target: `facility:${lane.toFacilityId}`,
        kind: "delivery",
        laneId: lane.laneId,
        riskStatus: lane.riskStatus,
        color,
        label: fullLabel,
        shortLabel: compactLabel,
        animated: lane.riskStatus === "RED" || isSelected,
        isSelected,
      });
    }
  }

  // Dashed assembly / BOM edges: Own HQ -> Finished Product
  if (visibleProducts.length > 0 && ownFacilities.length > 0) {
    for (const product of visibleProducts) {
      const matchedOwnIds = ownFacilities
        .filter((f) => ownSiteToProductPairs.has(`${f.facilityId}::${product.productId}`))
        .map((f) => f.facilityId);
      const sourceOwnIds =
        matchedOwnIds.length > 0 ? matchedOwnIds : [ownFacilities[0]!.facilityId];
      for (const ownId of sourceOwnIds) {
        edges.push({
          id: `bom:${ownId}->${product.productId}`,
          source: `facility:${ownId}`,
          target: `product:${product.productId}`,
          kind: "bom",
          laneId: null,
          riskStatus: null,
          color: "#475569",
          label: "BOM",
          shortLabel: "BOM",
          animated: false,
          isSelected: false,
        });
      }
    }
  }

  // Stagger edge label positions (t along Bezier curve) per column gap to prevent label collisions
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edgeGroups = new Map<string, LogicalGraphEdgeModel[]>();
  for (const edge of edges) {
    if (!edge.label) continue;
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    const groupKey = `${src?.position.x ?? 0}->${tgt?.position.x ?? 0}`;
    const list = edgeGroups.get(groupKey) ?? [];
    list.push(edge);
    edgeGroups.set(groupKey, list);
  }

  for (const group of edgeGroups.values()) {
    group.sort((a, b) => {
      const aSrc = nodeById.get(a.source)?.position.y ?? 0;
      const aTgt = nodeById.get(a.target)?.position.y ?? 0;
      const bSrc = nodeById.get(b.source)?.position.y ?? 0;
      const bTgt = nodeById.get(b.target)?.position.y ?? 0;
      const diff = aSrc + aTgt - (bSrc + bTgt);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    const slots =
      group.length === 1
        ? [0.5]
        : group.length === 2
          ? [0.35, 0.65]
          : [0.24, 0.5, 0.76];

    group.forEach((edge, idx) => {
      edge.labelPositionT = slots[idx % slots.length]!;
    });
  }

  return { nodes, edges };
}

/**
 * Extracts a partner invite token from a URL query string (e.g. `?invite=abc`).
 */
export function extractInviteTokenFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get("invite")?.trim();
  return raw && raw.length > 0 ? raw : null;
}

/**
 * Splits a comma-separated capability string into deduplicated non-empty items.
 */
export function parseCapabilitiesInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    ),
  );
}

export interface LaneLinkCoverage {
  inboundTotal: number;
  inboundLinked: number;
  outboundTotal: number;
  outboundLinked: number;
  unlinkedInboundLanes: SupplyLane[];
}

/**
 * Counts how many inbound routes are linked to a product BOM input and how many
 * outbound routes are linked to a product. Mirrors computeBuyerExposure: every
 * non-downstream route (including internal) counts as inbound, and an outbound
 * route only counts as linked when its destination facility exists.
 */
export function summarizeLaneLinkCoverage(
  lanes: readonly SupplyLane[],
  facilities: readonly Facility[],
  inputs: readonly SupplyInput[],
  products: readonly Product[],
): LaneLinkCoverage {
  const facilitiesById = new Map(facilities.map((f) => [f.facilityId, f]));
  const inputsById = new Map(inputs.map((i) => [i.inputId, i]));
  const productIds = new Set(products.map((p) => p.productId));
  const coverage: LaneLinkCoverage = {
    inboundTotal: 0,
    inboundLinked: 0,
    outboundTotal: 0,
    outboundLinked: 0,
    unlinkedInboundLanes: [],
  };
  for (const lane of lanes) {
    const direction = resolveLaneDirection(
      lane,
      facilitiesById.get(lane.fromFacilityId),
      facilitiesById.get(lane.toFacilityId),
    );
    if (direction !== "DOWNSTREAM") {
      coverage.inboundTotal += 1;
      const productId = lane.inputId ? inputsById.get(lane.inputId)?.productId : undefined;
      if (productId && productIds.has(productId)) coverage.inboundLinked += 1;
      else if (facilitiesById.has(lane.toFacilityId)) coverage.unlinkedInboundLanes.push(lane);
    } else {
      coverage.outboundTotal += 1;
      if (
        lane.productId &&
        productIds.has(lane.productId) &&
        facilitiesById.has(lane.toFacilityId)
      ) {
        coverage.outboundLinked += 1;
      }
    }
  }
  return coverage;
}
