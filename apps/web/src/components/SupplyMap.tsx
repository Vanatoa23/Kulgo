import type { PickingInfo } from "@deck.gl/core";
import {
  PathLayer,
  PolygonLayer,
  ScatterplotLayer,
  TextLayer,
} from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import {
  computeDownstreamBuyerExposure,
  resolveFacilityRole,
  resolveLaneDirection,
  type AnalyticsSummary,
  type Facility,
  type Product,
  type RiskSignal,
  type SupplyInput,
  type SupplyLane,
} from "@kulgo/shared";
import {
  AlertTriangle,
  ArrowRight,
  Crosshair,
  ExternalLink,
  Flame,
  GitBranch,
  Layers,
  Link2,
  ShieldAlert,
  Sliders,
  Users,
  X,
} from "lucide-react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../lib/theme.js";
import {
  extractUrlHostLabel,
  formatRiskSignalSource,
  formatUtcTimestamp,
} from "../lib/labels.js";
import {
  buildCorridorArcs,
  buildFacilityMarkers,
  buildRiskSignalPolygons,
  classifyLaneRiskTier,
  computeFacilitiesBounds,
  formatEur,
  INSTITUTIONAL_BASELINE_PATH_COLOR,
  selectNonOverlappingLabels,
  type CorridorArcDatum,
  type FacilityMarkerDatum,
  type RiskSignalPolygonDatum,
} from "../lib/workspace-utils.js";
import type { MapInteractionMode } from "./FilterBar.js";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

const DARK_BASEMAP_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const LIGHT_BASEMAP_STYLE =
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

const DEFAULT_CENTER: [number, number] = [24.7536, 59.437];
const DEFAULT_ZOOM = 3.6;

type FlowFilterMode = "suppliers" | "both" | "clients";

interface ChokepointMarkerDatum {
  signal: RiskSignal;
  position: [number, number];
  label: string;
}

function computePolygonCentroid(
  polygon: readonly [number, number][],
): [number, number] | null {
  if (polygon.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of polygon) {
    sumLng += lng;
    sumLat += lat;
  }
  return [sumLng / polygon.length, sumLat / polygon.length];
}

export interface SupplyMapProps {
  facilities: readonly Facility[];
  allFacilities?: readonly Facility[];
  lanes: readonly SupplyLane[];
  allLanes?: readonly SupplyLane[];
  inputs: readonly SupplyInput[];
  products?: readonly Product[];
  activeProductId?: string | null;
  riskSignals?: readonly RiskSignal[];
  analytics?: AnalyticsSummary | null;
  selectedFacilityId: string | null;
  selectedLaneId: string | null;
  mapMode: MapInteractionMode;
  refiningFacilityName: string | null;
  fitTrigger: number;
  onSelectFacility: (facilityId: string) => void;
  onSelectLane: (laneId: string) => void;
  onMapPickCoordinates: (coords: { lat: number; lng: number }) => void;
  onCancelMapMode: () => void;
  onAcknowledgeSignal?: (
    signalId: string,
    status: "ACKNOWLEDGED" | "MUTED",
  ) => Promise<void>;
  onToggleLogicalGraph?: () => void;
  onOpenSimulator?: () => void;
  onInspectLaneInHub?: (lane: SupplyLane) => void;
  onOpenProductBuyerLinker?: () => void;
}

type HoverState =
  | { kind: "lane"; x: number; y: number; datum: CorridorArcDatum }
  | { kind: "facility"; x: number; y: number; datum: FacilityMarkerDatum }
  | { kind: "signal"; x: number; y: number; datum: RiskSignalPolygonDatum }
  | null;

export function SupplyMap({
  facilities,
  allFacilities,
  lanes,
  allLanes,
  inputs,
  products = [],
  activeProductId = null,
  riskSignals = [],
  analytics = null,
  selectedFacilityId,
  selectedLaneId,
  mapMode,
  refiningFacilityName,
  fitTrigger,
  onSelectFacility,
  onSelectLane,
  onMapPickCoordinates,
  onCancelMapMode,
  onAcknowledgeSignal,
  onToggleLogicalGraph,
  onOpenSimulator,
  onInspectLaneInHub,
  onOpenProductBuyerLinker,
}: SupplyMapProps) {
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const isLightRef = useRef(isLight);
  isLightRef.current = isLight;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const appliedStyleRef = useRef<string | null>(null);

  const [hover, setHover] = useState<HoverState>(null);
  const [inspectedSignal, setInspectedSignal] = useState<RiskSignal | null>(
    null,
  );
  const [tileError, setTileError] = useState<string | null>(null);
  const [viewportTick, setViewportTick] = useState(0);

  // Map layer & inspection state
  const [flowFilter, setFlowFilter] = useState<FlowFilterMode>("both");
  const [showRiskPolygons, setShowRiskPolygons] = useState(true);
  const [showChokepoints, setShowChokepoints] = useState(true);
  const [showEmissions, setShowEmissions] = useState(false);
  const [localSelectedLaneId, setLocalSelectedLaneId] = useState<string | null>(
    selectedLaneId,
  );
  const [localFocusFacilityId, setLocalFocusFacilityId] = useState<
    string | null
  >(selectedFacilityId);

  useEffect(() => {
    setLocalSelectedLaneId(selectedLaneId);
  }, [selectedLaneId]);

  useEffect(() => {
    setLocalFocusFacilityId(selectedFacilityId);
  }, [selectedFacilityId]);

  const mapModeRef = useRef<MapInteractionMode>(mapMode);
  mapModeRef.current = mapMode;

  const callbacksRef = useRef({
    onSelectFacility,
    onSelectLane,
    onMapPickCoordinates,
  });
  callbacksRef.current = {
    onSelectFacility,
    onSelectLane,
    onMapPickCoordinates,
  };

  const facilitiesById = useMemo(
    () => new Map(facilities.map((f) => [f.facilityId, f])),
    [facilities],
  );
  const inputsById = useMemo(
    () => new Map(inputs.map((i) => [i.inputId, i])),
    [inputs],
  );
  const derivedByLaneId = useMemo(
    () =>
      new Map(
        (analytics?.financialRisk?.laneCommercials ?? []).map((c) => [
          c.laneId,
          c,
        ]),
      ),
    [analytics],
  );

  // Apply [Suppliers | Both | Clients] flow toggle
  const visibleLanes = useMemo(() => {
    return lanes.filter((lane) => {
      const dir = resolveLaneDirection(
        lane,
        facilitiesById.get(lane.fromFacilityId),
        facilitiesById.get(lane.toFacilityId),
      );
      if (flowFilter === "suppliers") return dir !== "DOWNSTREAM";
      if (flowFilter === "clients") return dir === "DOWNSTREAM";
      return true;
    });
  }, [lanes, facilitiesById, flowFilter]);

  const visibleFacilities = useMemo(() => {
    if (flowFilter === "both") return facilities;
    return facilities.filter((f) => {
      const role = resolveFacilityRole(f);
      if (flowFilter === "suppliers") return role === "SUPPLIER" || role === "OWN";
      return role === "CLIENT" || role === "OWN";
    });
  }, [facilities, flowFilter]);

  const arcs = useMemo(
    () => buildCorridorArcs(visibleLanes, facilitiesById, inputsById),
    [visibleLanes, facilitiesById, inputsById],
  );

  const markers = useMemo(
    () => buildFacilityMarkers(visibleFacilities, localFocusFacilityId),
    [visibleFacilities, localFocusFacilityId],
  );

  const riskPolygons = useMemo(
    () => buildRiskSignalPolygons(riskSignals),
    [riskSignals],
  );

  // Focus / Isolation mode: hovered facility takes precedence, else locked focus facility
  const activeFocusId =
    hover?.kind === "facility" ? hover.datum.facilityId : localFocusFacilityId;
  const hoveredLaneId = hover?.kind === "lane" ? hover.datum.laneId : null;

  const focusedConnectedFacilityIds = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    for (const arc of arcs) {
      if (
        arc.lane.fromFacilityId === activeFocusId ||
        arc.lane.toFacilityId === activeFocusId
      ) {
        set.add(arc.lane.fromFacilityId);
        set.add(arc.lane.toFacilityId);
      }
    }
    return set;
  }, [activeFocusId, arcs]);

  // Facilities connected to any elevated/critical corridor remain crisp in labels
  const atRiskFacilityIds = useMemo(() => {
    const set = new Set<string>();
    for (const arc of arcs) {
      if (classifyLaneRiskTier(arc.lane, derivedByLaneId.get(arc.laneId)) !== "BASELINE") {
        set.add(arc.lane.fromFacilityId);
        set.add(arc.lane.toFacilityId);
      }
    }
    return set;
  }, [arcs, derivedByLaneId]);

  // Imperative MapLibre + Deck.gl MapboxOverlay lifecycle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const initialStyle = isLightRef.current
      ? LIGHT_BASEMAP_STYLE
      : DARK_BASEMAP_STYLE;

    const map = new maplibregl.Map({
      container,
      style: initialStyle,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
    });
    appliedStyleRef.current = initialStyle;

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "top-right",
    );

    const overlay = new MapboxOverlay({
      interleaved: false,
      layers: [],
    });
    map.addControl(overlay as unknown as maplibregl.IControl);

    map.on("click", (event) => {
      if (mapModeRef.current !== "inspect") {
        callbacksRef.current.onMapPickCoordinates({
          lat: Number(event.lngLat.lat.toFixed(5)),
          lng: Number(event.lngLat.lng.toFixed(5)),
        });
      }
    });

    const bumpViewport = () => setViewportTick((v) => v + 1);
    map.on("moveend", bumpViewport);
    map.on("resize", bumpViewport);

    map.on("error", () => {
      setTileError(
        "Map basemap tiles could not be loaded (offline or blocked). Corridor overlays remain interactive.",
      );
    });

    mapRef.current = map;
    overlayRef.current = overlay;
    bumpViewport();

    return () => {
      map.off("moveend", bumpViewport);
      map.off("resize", bumpViewport);
      try {
        map.removeControl(overlay as unknown as maplibregl.IControl);
      } catch {
        // Ignore teardown race
      }
      overlay.finalize();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      appliedStyleRef.current = null;
    };
  }, []);

  // Switch MapLibre basemap dynamically when theme changes without recreating the map/overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextStyle = isLight ? LIGHT_BASEMAP_STYLE : DARK_BASEMAP_STYLE;
    if (appliedStyleRef.current === nextStyle) return;
    appliedStyleRef.current = nextStyle;
    setTileError(null);
    map.setStyle(nextStyle);
  }, [isLight]);

  // Update Deck.gl layers
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;

    const isPickingCoords = mapMode !== "inspect";
    const maxCo2 = Math.max(
      1,
      ...arcs.map((a) => a.lane.estimatedLaneCo2e ?? 0),
    );

    const resolvePathColor = (
      d: CorridorArcDatum,
    ): [number, number, number, number] => {
      if (d.laneId === localSelectedLaneId) {
        return isLight ? [17, 24, 28, 255] : [241, 245, 249, 255];
      }

      const isConnectedToFocus =
        activeFocusId !== null &&
        (d.lane.fromFacilityId === activeFocusId ||
          d.lane.toFacilityId === activeFocusId);
      const isHovered = d.laneId === hoveredLaneId;
      const dimmed = activeFocusId !== null && !isConnectedToFocus && !isHovered;

      if (showEmissions) {
        const ratio = Math.min(1, (d.lane.estimatedLaneCo2e ?? 0) / maxCo2);
        const r = isLight
          ? Math.round(14 + ratio * 186)
          : Math.round(71 + ratio * 175);
        const g = isLight
          ? Math.round(125 - ratio * 85)
          : Math.round(165 - ratio * 95);
        const b = isLight
          ? Math.round(165 - ratio * 135)
          : Math.round(215 - ratio * 165);
        return [r, g, b, dimmed ? 35 : 230];
      }

      const riskTier = classifyLaneRiskTier(d.lane, derivedByLaneId.get(d.laneId));

      if (riskTier === "CRITICAL") {
        return isLight
          ? [180, 35, 24, dimmed ? 45 : 240]
          : [239, 68, 68, dimmed ? 40 : 240];
      }

      if (riskTier === "ELEVATED") {
        return isLight
          ? [180, 106, 0, dimmed ? 45 : 230]
          : [245, 158, 11, dimmed ? 36 : 225];
      }

      if (isHovered || isConnectedToFocus) {
        return isLight ? [4, 120, 87, 240] : [16, 185, 129, 230];
      }

      if (dimmed) {
        return isLight ? [148, 163, 184, 50] : [71, 85, 105, 28];
      }
      return isLight
        ? [89, 101, 108, 165]
        : [...INSTITUTIONAL_BASELINE_PATH_COLOR];
    };

    const corridorLayer = new PathLayer<CorridorArcDatum>({
      id: "kulgo-corridors",
      data: arcs,
      pickable: !isPickingCoords,
      autoHighlight: !isPickingCoords,
      highlightColor: isLight ? [17, 24, 28, 120] : [241, 245, 249, 130],
      widthUnits: "pixels",
      widthMinPixels: 1.5,
      widthMaxPixels: 9,
      capRounded: true,
      jointRounded: true,
      getPath: (d) => d.path,
      getColor: (d) => resolvePathColor(d),
      getWidth: (d) => {
        const derived = derivedByLaneId.get(d.laneId);
        const derivedShare = derived?.knownMappedSharePct ?? d.lane.volumeSharePct;
        const isAtRisk = classifyLaneRiskTier(d.lane, derived) !== "BASELINE";
        const isHighlighted =
          d.laneId === localSelectedLaneId ||
          d.laneId === hoveredLaneId ||
          (activeFocusId !== null &&
            (d.lane.fromFacilityId === activeFocusId ||
              d.lane.toFacilityId === activeFocusId));

        // Healthy baseline lines stay thin and understated; at-risk or focused corridors scale up
        const baseWidth = isAtRisk || isHighlighted
          ? Math.max(2.2, Math.min(6.5, 2 + (derivedShare / 100) * 4.2))
          : Math.max(1.5, Math.min(3.4, 1.5 + (derivedShare / 100) * 1.9));
        return d.laneId === localSelectedLaneId ? baseWidth + 2 : baseWidth;
      },
      onHover: (info: PickingInfo<CorridorArcDatum>) => {
        if (info.object) {
          setHover({
            kind: "lane",
            x: info.x,
            y: info.y,
            datum: info.object,
          });
        } else {
          setHover((prev) => (prev?.kind === "lane" ? null : prev));
        }
      },
      onClick: (info: PickingInfo<CorridorArcDatum>) => {
        if (info.object && mapModeRef.current === "inspect") {
          setLocalSelectedLaneId(info.object.laneId);
          setInspectedSignal(null);
          callbacksRef.current.onSelectLane(info.object.laneId);
        }
      },
      updateTriggers: {
        getColor: [
          localSelectedLaneId,
          hoveredLaneId,
          activeFocusId,
          showEmissions,
          derivedByLaneId,
          isLight,
        ],
        getWidth: [localSelectedLaneId, hoveredLaneId, activeFocusId, derivedByLaneId],
      },
    });

    const facilityLayer = new ScatterplotLayer<FacilityMarkerDatum>({
      id: "kulgo-facilities",
      data: markers,
      pickable: !isPickingCoords,
      autoHighlight: !isPickingCoords,
      stroked: true,
      filled: true,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getPosition: (d) => d.position,
      getRadius: (d) =>
        d.facilityId === activeFocusId
          ? d.radiusPixels + 2
          : Math.max(5.5, d.radiusPixels - 1),
      getFillColor: (d) => {
        const dimmed =
          focusedConnectedFacilityIds !== null &&
          !focusedConnectedFacilityIds.has(d.facilityId);
        return [
          d.fillColor[0],
          d.fillColor[1],
          d.fillColor[2],
          dimmed ? 55 : d.fillColor[3],
        ];
      },
      getLineColor: (d) => {
        const dimmed =
          focusedConnectedFacilityIds !== null &&
          !focusedConnectedFacilityIds.has(d.facilityId);
        if (isLight) {
          return [255, 255, 255, dimmed ? 90 : 250];
        }
        return [
          d.lineColor[0],
          d.lineColor[1],
          d.lineColor[2],
          dimmed ? 55 : 230,
        ];
      },
      getLineWidth: (d) =>
        d.facilityId === activeFocusId
          ? 2.5
          : isLight
            ? 2
            : d.facility.locationPrecision === "HQ_ESTIMATED"
              ? 1.5
              : 1.25,
      onHover: (info: PickingInfo<FacilityMarkerDatum>) => {
        if (info.object) {
          setHover({
            kind: "facility",
            x: info.x,
            y: info.y,
            datum: info.object,
          });
        } else {
          setHover((prev) => (prev?.kind === "facility" ? null : prev));
        }
      },
      onClick: (info: PickingInfo<FacilityMarkerDatum>) => {
        if (info.object && mapModeRef.current === "inspect") {
          setLocalFocusFacilityId((prev) =>
            prev === info.object!.facilityId ? null : info.object!.facilityId,
          );
          callbacksRef.current.onSelectFacility(info.object.facilityId);
        }
      },
      updateTriggers: {
        getRadius: [activeFocusId],
        getFillColor: [activeFocusId],
        getLineColor: [activeFocusId, isLight],
        getLineWidth: [activeFocusId, isLight],
      },
    });

    const map = mapRef.current;
    const visibleLabelMarkers = map
      ? selectNonOverlappingLabels(markers, (pos) => map.project(pos), {
          activeFocusId,
          atRiskFacilityIds,
        })
      : markers;

    const labelLayer = new TextLayer<FacilityMarkerDatum>({
      id: "kulgo-facility-labels",
      data: visibleLabelMarkers,
      pickable: false,
      getPosition: (d) => d.position,
      getText: (d) => d.label,
      getSize: (d) =>
        d.facility.isOwnFacility || d.facilityId === activeFocusId ? 11.5 : 10.5,
      sizeUnits: "pixels",
      getPixelOffset: [0, -14],
      getColor: (d) => {
        const dimmed =
          focusedConnectedFacilityIds !== null &&
          !focusedConnectedFacilityIds.has(d.facilityId);
        if (isLight) {
          if (dimmed) return [89, 101, 108, 95];
          if (
            d.facility.isOwnFacility ||
            d.facilityId === activeFocusId ||
            atRiskFacilityIds.has(d.facilityId)
          ) {
            return [17, 24, 28, 255];
          }
          return [44, 54, 60, 235];
        }
        if (dimmed) return [148, 163, 184, 65];
        if (
          d.facility.isOwnFacility ||
          d.facilityId === activeFocusId ||
          atRiskFacilityIds.has(d.facilityId)
        ) {
          return [241, 245, 249, 245];
        }
        return [203, 213, 225, 210];
      },
      getTextAnchor: "middle",
      getAlignmentBaseline: "bottom",
      background: true,
      getBackgroundColor: (d) => {
        const dimmed =
          focusedConnectedFacilityIds !== null &&
          !focusedConnectedFacilityIds.has(d.facilityId);
        if (isLight) {
          return [255, 255, 255, dimmed ? 120 : 235];
        }
        return [9, 13, 22, dimmed ? 80 : 215];
      },
      backgroundPadding: [5, 2],
      fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      fontWeight: 500,
      updateTriggers: {
        getSize: [activeFocusId],
        getColor: [activeFocusId, atRiskFacilityIds, isLight],
        getBackgroundColor: [activeFocusId, isLight],
      },
    });

    const chokepointMarkers: ChokepointMarkerDatum[] = [];
    if (showChokepoints) {
      for (const poly of riskPolygons) {
        if (poly.signal.affectedChokepoints.length === 0) continue;
        const centroid = computePolygonCentroid(poly.polygon);
        if (!centroid) continue;
        chokepointMarkers.push({
          signal: poly.signal,
          position: centroid,
          label: poly.signal.affectedChokepoints[0]!.replace(/_/g, " "),
        });
      }
    }

    const layers: unknown[] = [];

    if (showRiskPolygons) {
      layers.push(
        new PolygonLayer<RiskSignalPolygonDatum>({
          id: "kulgo-risk-signal-polygons",
          data: riskPolygons,
          pickable: !isPickingCoords,
          stroked: true,
          filled: true,
          lineWidthMinPixels: 1.25,
          getPolygon: (d) => d.polygon,
          getFillColor: (d) => d.fillColor,
          getLineColor: (d) => d.lineColor,
          onHover: (info: PickingInfo<RiskSignalPolygonDatum>) => {
            if (info.object) {
              setHover({
                kind: "signal",
                x: info.x,
                y: info.y,
                datum: info.object,
              });
            } else {
              setHover((prev) => (prev?.kind === "signal" ? null : prev));
            }
          },
          onClick: (info: PickingInfo<RiskSignalPolygonDatum>) => {
            if (info.object && mapModeRef.current === "inspect") {
              setInspectedSignal(info.object.signal);
              setLocalSelectedLaneId(null);
            }
          },
        }),
      );
    }

    if (showChokepoints && chokepointMarkers.length > 0) {
      layers.push(
        new ScatterplotLayer<ChokepointMarkerDatum>({
          id: "kulgo-chokepoint-markers",
          data: chokepointMarkers,
          pickable: !isPickingCoords,
          stroked: true,
          filled: true,
          radiusUnits: "pixels",
          getRadius: 9,
          lineWidthMinPixels: 1.5,
          getPosition: (d) => d.position,
          getFillColor: (d) =>
            d.signal.severity === "RED"
              ? isLight
                ? [180, 35, 24, 95]
                : [239, 68, 68, 110]
              : isLight
                ? [180, 106, 0, 95]
                : [245, 158, 11, 110],
          getLineColor: (d) =>
            d.signal.severity === "RED"
              ? isLight
                ? [180, 35, 24, 220]
                : [254, 202, 202, 230]
              : isLight
                ? [154, 91, 0, 220]
                : [253, 230, 138, 230],
          onClick: (info: PickingInfo<ChokepointMarkerDatum>) => {
            if (info.object && mapModeRef.current === "inspect") {
              setInspectedSignal(info.object.signal);
              setLocalSelectedLaneId(null);
            }
          },
          updateTriggers: {
            getFillColor: [isLight],
            getLineColor: [isLight],
          },
        }),
      );
    }

    layers.push(corridorLayer, facilityLayer, labelLayer);
    overlay.setProps({ layers: layers as never });
  }, [
    arcs,
    markers,
    riskPolygons,
    localSelectedLaneId,
    hoveredLaneId,
    activeFocusId,
    focusedConnectedFacilityIds,
    atRiskFacilityIds,
    mapMode,
    showRiskPolygons,
    showChokepoints,
    showEmissions,
    derivedByLaneId,
    viewportTick,
    isLight,
  ]);

  // Fit bounds when requested
  useEffect(() => {
    const map = mapRef.current;
    if (!map || visibleFacilities.length === 0) return;

    const bounds = computeFacilitiesBounds(visibleFacilities);
    if (!bounds) return;

    if (
      Math.abs(bounds.maxLng - bounds.minLng) < 0.01 &&
      Math.abs(bounds.maxLat - bounds.minLat) < 0.01
    ) {
      map.flyTo({
        center: [bounds.minLng, bounds.minLat],
        zoom: 6.5,
        duration: 700,
      });
      return;
    }

    map.fitBounds(
      [
        [bounds.minLng, bounds.minLat],
        [bounds.maxLng, bounds.maxLat],
      ],
      {
        padding: { top: 80, bottom: 135, left: 115, right: 115 },
        maxZoom: 7.5,
        duration: 700,
      },
    );
  }, [fitTrigger, visibleFacilities.length]);

  const inspectedLane = useMemo(
    () => visibleLanes.find((l) => l.laneId === localSelectedLaneId) ?? null,
    [visibleLanes, localSelectedLaneId],
  );
  const inspectedLaneDerived = inspectedLane
    ? derivedByLaneId.get(inspectedLane.laneId)
    : undefined;
  const focusedFacility = localFocusFacilityId
    ? facilitiesById.get(localFocusFacilityId) ?? null
    : null;

  return (
    <div className="relative flex-1 h-full w-full overflow-hidden bg-kulgo-canvas">
      <div
        ref={containerRef}
        className={`h-full w-full ${mapMode !== "inspect" ? "cursor-crosshair" : ""}`}
      />

      {/* Top-Center Flow Direction Filter: [ Suppliers | Both | Clients ] */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 w-max max-w-[calc(100%-1.5rem)]">
        <div className="flex flex-wrap items-center justify-center gap-2 max-w-full">
          <div
            role="group"
            aria-label="Supply flow direction filter"
            data-testid="map-flow-toggle"
            className="inline-flex items-center rounded-lg border border-[#E2E5E1] bg-white/95 dark:border-slate-800 dark:bg-kulgo-surface/95 backdrop-blur-md p-0.5 shadow-lg text-xs"
          >
            {(
              [
                { id: "suppliers", label: "Suppliers" },
                { id: "both", label: "Both" },
                { id: "clients", label: "Clients" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`map-flow-${opt.id}`}
                onClick={() => setFlowFilter(opt.id)}
                className={`px-2.5 sm:px-3 py-1.5 rounded-md font-medium transition cursor-pointer ${
                  flowFilter === opt.id
                    ? "bg-[#E6F4EF] text-[#046C4E] border border-[#B3DFD0] dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700"
                    : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 border border-transparent"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Focused Supply Hub Pill */}
          {focusedFacility && (
            <div
              data-testid="map-focus-pill"
              className="inline-flex items-center gap-2 rounded-lg border border-[#C7CDC5] bg-white/95 text-[#11181C] dark:border-slate-700 dark:bg-kulgo-surface/95 dark:text-slate-200 backdrop-blur-md px-3 py-1.5 text-xs shadow-lg"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#047857] dark:bg-emerald-400 shrink-0" />
              <span className="truncate max-w-[180px] font-medium">
                Hub: {focusedFacility.name}
              </span>
              <button
                type="button"
                aria-label="Clear hub focus"
                onClick={() => setLocalFocusFacilityId(null)}
                className="p-0.5 rounded hover:bg-[#ECEEEB] text-[#59656C] hover:text-[#11181C] dark:hover:bg-slate-800 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Product-Scoped Buyer Coverage Banner (#105): distinguishes "no linked buyer data" from "no buyers exposed" */}
        {activeProductId && (() => {
          const activeProduct = products.find((p) => p.productId === activeProductId);
          if (!activeProduct) return null;
          const fullFacMap = new Map(
            (allFacilities ?? facilities).map((f) => [f.facilityId, f]),
          );
          const allDownstream = (allLanes ?? lanes).filter(
            (l) =>
              resolveLaneDirection(
                l,
                fullFacMap.get(l.fromFacilityId),
                fullFacMap.get(l.toFacilityId),
              ) === "DOWNSTREAM",
          );
          const linkedForProduct = allDownstream.filter(
            (l) => l.productId === activeProductId,
          );
          const visibleBuyerLanes = visibleLanes.filter((lane) => (
            lane.productId === activeProductId &&
            resolveLaneDirection(lane, fullFacMap.get(lane.fromFacilityId), fullFacMap.get(lane.toFacilityId)) === "DOWNSTREAM"
          ));
          const linkedBuyerIds = new Set(visibleBuyerLanes.map((lane) => lane.toFacilityId));

          if (linkedForProduct.length === 0) {
            return (
              <div
                data-testid="map-product-buyer-coverage"
                className="flex flex-wrap items-center gap-2 rounded-xl border border-[#F2D59B] bg-[#FEF7E6]/95 text-[#9A5B00] dark:border-amber-500/40 dark:bg-slate-950/95 dark:text-amber-200 backdrop-blur-md px-3 py-1.5 text-[11px] shadow-lg"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>No linked buyer data</strong> for {activeProduct.name} (0 of{" "}
                  {allDownstream.length} outbound buyer lane
                  {allDownstream.length === 1 ? "" : "s"} linked to this product).
                </span>
                {onOpenProductBuyerLinker && (
                  <button
                    type="button"
                    data-testid="map-link-buyers-cta"
                    onClick={onOpenProductBuyerLinker}
                    className="inline-flex items-center gap-1 rounded-md border border-[#F2D59B] dark:border-amber-500/40 bg-white dark:bg-slate-900 hover:bg-[#F9FAF8] dark:hover:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-[#9A5B00] dark:text-amber-200 cursor-pointer"
                  >
                    <Link2 className="h-3 w-3" />
                    Link buyers in Hub
                  </button>
                )}
              </div>
            );
          }

          if (flowFilter === "clients") {
            return (
              <div
                data-testid="map-product-buyer-coverage"
                className="flex items-center gap-2 rounded-xl border border-[#B3DFD0] bg-[#E6F4EF]/95 text-[#046C4E] dark:border-emerald-500/35 dark:bg-slate-950/95 dark:text-emerald-200 backdrop-blur-md px-3 py-1.5 text-[11px] shadow-lg"
              >
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {activeProduct.name}: showing {linkedBuyerIds.size} linked buyer
                  {linkedBuyerIds.size === 1 ? "" : "s"} ({visibleBuyerLanes.length} of{" "}
                  {allDownstream.length} outbound lanes).
                </span>
              </div>
            );
          }

          return null;
        })()}
      </div>

      {/* Coordinate-Pick Mode Banner */}
      {mapMode !== "inspect" && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 rounded-xl border border-[#B3DFD0] bg-[#E6F4EF]/95 text-[#046C4E] dark:border-emerald-500/40 dark:bg-slate-950/90 dark:text-emerald-200 backdrop-blur-md px-4 py-2 text-xs shadow-xl max-w-[calc(100%-1.5rem)]">
          <Crosshair className="h-4 w-4 text-[#047857] dark:text-emerald-400 shrink-0" />
          <span>
            {mapMode === "refine-site"
              ? `Click on the map to set exact site coordinates for ${refiningFacilityName ?? "this facility"}`
              : "Click anywhere on the map to place your new facility"}
          </span>
          <button
            type="button"
            onClick={onCancelMapMode}
            className="rounded-md bg-white hover:bg-[#F9FAF8] border border-[#C7CDC5] text-[#11181C] dark:border-transparent dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 px-2 py-1 transition cursor-pointer shrink-0"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Offline Basemap Notice */}
      {tileError && (
        <div className="absolute top-16 left-3 sm:left-4 z-10 max-w-[calc(100%-1.5rem)] sm:max-w-sm rounded-lg border border-[#F2D59B] bg-[#FEF7E6]/95 text-[#9A5B00] dark:border-amber-500/30 dark:bg-slate-950/85 dark:text-amber-200 px-3 py-2 text-xs flex items-center gap-2 shadow-sm">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#9A5B00] dark:text-amber-400" />
          <span>{tileError}</span>
        </div>
      )}

      {/* Click-on-Line Tactical HUD Card */}
      {inspectedLane && (
        <div
          data-testid="map-line-hud-card"
          className="absolute top-16 sm:top-4 right-3 left-3 sm:left-auto sm:right-14 z-20 sm:w-84 sm:max-w-[calc(100%-2rem)] rounded-2xl border border-[#E2E5E1] bg-white/95 text-[#11181C] dark:border-slate-700/90 dark:bg-slate-950/95 dark:text-slate-200 backdrop-blur-md p-4 text-xs shadow-2xl space-y-3"
        >
          {(() => {
            const fromFac = facilitiesById.get(inspectedLane.fromFacilityId);
            const toFac = facilitiesById.get(inspectedLane.toFacilityId);
            const linkedInput = inspectedLane.inputId
              ? inputsById.get(inspectedLane.inputId)
              : undefined;
            const dir = resolveLaneDirection(inspectedLane, fromFac, toFac);
            const hasDerived = inspectedLaneDerived !== undefined;
            const isLapsed =
              inspectedLaneDerived?.laneCommercialState === "LAPSED_UNCONTRACTED";
            const activeVol = hasDerived
              ? inspectedLaneDerived.activeVolume
              : inspectedLane.annualVolume;
            const unitLabel = hasDerived
              ? (inspectedLaneDerived.baseUnit ?? inspectedLane.volumeUnit)
              : inspectedLane.volumeUnit;
            const activeSpend = hasDerived
              ? inspectedLaneDerived.activeSpendEur
              : inspectedLane.annualSpendEur;
            const avgPrice = inspectedLaneDerived?.weightedAvgUnitPrice ?? null;
            const isSpendShareProxy =
              inspectedLaneDerived?.weightingBasis === "SPEND_EUR";
            const displayShare = hasDerived
              ? inspectedLaneDerived.knownMappedSharePct
              : inspectedLane.volumeSharePct;
            const isRenewalCliff = (inspectedLaneDerived?.atRiskVolumePct ?? 0) > 30;

            return (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          inspectedLane.riskStatus === "RED"
                            ? "bg-[#FDF2F2] text-[#B42318] border border-[#F6C8C4] dark:bg-red-500/20 dark:text-red-300 dark:border-red-500/40"
                            : inspectedLane.riskStatus === "YELLOW"
                              ? "bg-[#FEF7E6] text-[#9A5B00] border border-[#F2D59B] dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40"
                              : "bg-[#E6F4EF] text-[#046C4E] border border-[#B3DFD0] dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40"
                        }`}
                      >
                        {inspectedLane.riskStatus}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#ECEEEB] text-[#11181C] dark:bg-slate-800 dark:text-slate-300 text-[10px] font-mono">
                        {dir}
                      </span>
                      {isLapsed && (
                        <span className="px-1.5 py-0.5 rounded bg-[#FDF2F2] border border-[#F6C8C4] text-[#B42318] dark:bg-red-500/20 dark:border-red-500/40 dark:text-red-300 text-[10px] font-mono font-bold">
                          LAPSED
                        </span>
                      )}
                      {inspectedLane.allocationSplitPct != null && (
                        <span className="px-1.5 py-0.5 rounded bg-[#E6F4EF] text-[#046C4E] dark:bg-emerald-500/15 dark:text-emerald-300 text-[10px] font-mono">
                          {inspectedLane.allocationSplitPct}% split
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-[#11181C] dark:text-white flex items-center gap-1.5 text-xs">
                      <span className="truncate">{fromFac?.name ?? "Origin"}</span>
                      <ArrowRight className="h-3 w-3 text-[#59656C] dark:text-slate-500 shrink-0" />
                      <span className="truncate">{toFac?.name ?? "Destination"}</span>
                    </div>
                    <div className="text-[11px] text-[#59656C] dark:text-slate-400 truncate">
                      {linkedInput?.name ?? inspectedLane.materialCategory}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close line HUD card"
                    onClick={() => setLocalSelectedLaneId(null)}
                    className="p-1 rounded-md text-[#59656C] hover:text-[#11181C] hover:bg-[#ECEEEB] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Derived Commercial KPIs */}
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg border border-[#E2E5E1] bg-[#F9FAF8] dark:border-slate-800 dark:bg-slate-900/80 p-2">
                    <div className="text-[10px] text-[#59656C] dark:text-slate-500">Active Volume</div>
                    <div className="font-mono font-semibold text-[#11181C] dark:text-white mt-0.5">
                      {activeVol !== null
                        ? `${activeVol.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unitLabel}`
                        : "—"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E2E5E1] bg-[#F9FAF8] dark:border-slate-800 dark:bg-slate-900/80 p-2">
                    <div className="text-[10px] text-[#59656C] dark:text-slate-500">Active Spend</div>
                    <div className="font-mono font-semibold text-[#11181C] dark:text-white mt-0.5">
                      {activeSpend !== null ? formatEur(activeSpend) : "—"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E2E5E1] bg-[#F9FAF8] dark:border-slate-800 dark:bg-slate-900/80 p-2">
                    <div className="text-[10px] text-[#59656C] dark:text-slate-500">
                      {isSpendShareProxy ? "~Spend Share %" : "Volume Share %"}
                    </div>
                    <div className="font-mono font-semibold text-[#046C4E] dark:text-emerald-300 mt-0.5">
                      {displayShare === null
                        ? "—"
                        : isSpendShareProxy
                          ? `~${displayShare}%`
                          : `${displayShare}%`}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E2E5E1] bg-[#F9FAF8] dark:border-slate-800 dark:bg-slate-900/80 p-2">
                    <div className="text-[10px] text-[#59656C] dark:text-slate-500">Weighted Unit €</div>
                    <div className="font-mono font-semibold text-[#11181C] dark:text-white mt-0.5">
                      {avgPrice !== null ? `€${avgPrice.toFixed(2)}` : "—"}
                    </div>
                  </div>
                </div>

                {/* Renewal Cliff Warning */}
                {isRenewalCliff && (
                  <div className="rounded-lg border border-[#F2D59B] bg-[#FEF7E6] text-[#9A5B00] dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 px-2.5 py-1.5 text-[11px] flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>Renewal cliff: &gt;30% volume expiring within 90 days.</span>
                  </div>
                )}

                {/* Physical & ESG Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#59656C] dark:text-slate-400 pt-1 border-t border-[#E2E5E1] dark:border-slate-800">
                  <span>Mode: <strong className="text-[#11181C] dark:text-slate-200">{inspectedLane.transportMode}</strong></span>
                  <span>Lead: <strong className="text-[#11181C] dark:text-slate-200">{inspectedLane.leadTimeDays ?? "—"}d</strong></span>
                  <span>
                    CO2e:{" "}
                    <strong className="text-[#11181C] dark:text-slate-200">
                      {inspectedLane.estimatedLaneCo2e != null
                        ? `${inspectedLane.estimatedLaneCo2e.toFixed(1)}t`
                        : "—"}
                    </strong>
                  </span>
                </div>

                {inspectedLane.riskReason && (
                  <p className="text-[11px] text-[#9A5B00] bg-[#FEF7E6] border border-[#F2D59B] dark:text-amber-200/90 dark:bg-slate-900/90 dark:border-slate-800 rounded-lg p-2 leading-relaxed">
                    {inspectedLane.riskReason}
                  </p>
                )}

                {dir !== "DOWNSTREAM" && (() => {
                  const laneExposure = computeDownstreamBuyerExposure({
                    products,
                    inputs,
                    facilities: allFacilities ?? facilities,
                    lanes: allLanes ?? lanes,
                    productId: activeProductId,
                    disruptedLaneIds: new Set([inspectedLane.laneId]),
                  });
                  if (laneExposure.exposedProducts.length === 0 && laneExposure.status !== "NO_LINKED_BOM_DATA") return null;
                  return (
                    <div
                      data-testid="map-lane-buyer-exposure"
                      className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-900/80 p-2.5 space-y-1.5 text-[11px]"
                    >
                      <div className="font-semibold text-[#11181C] dark:text-slate-100 flex items-center justify-between gap-2">
                        <span>Downstream Exposure</span>
                        <span className="font-mono text-[10px] text-[#59656C] dark:text-slate-400">
                          {laneExposure.linkedDownstreamLanes}/{laneExposure.totalDownstreamLanes} mapped
                        </span>
                      </div>
                      {laneExposure.exposedProducts.length > 0 && (
                        <div className="text-[10px] text-[#59656C] dark:text-slate-400">
                          {laneExposure.exposedProducts.map((product) => product.productName).join(", ")}
                        </div>
                      )}
                      {laneExposure.status === "EXPOSED" ? (
                        <div className="space-y-1">
                          {laneExposure.exposedBuyers.map((b) => (
                            <div
                              key={b.laneId}
                              className="flex items-center justify-between gap-1 text-[10px] text-[#B42318] dark:text-red-300"
                            >
                              <span className="truncate font-medium">
                                {b.buyerName} ({b.countryCode})
                              </span>
                              <span className="font-mono shrink-0">{b.volumeSharePct}%</span>
                            </div>
                          ))}
                        </div>
                      ) : laneExposure.status === "NO_LINKED_BOM_DATA" ? (
                        <p className="text-[#9A5B00] dark:text-amber-300">
                          No linked BOM data. {laneExposure.assumptionNote}
                        </p>
                      ) : laneExposure.status === "NO_LINKED_BUYER_DATA" ? (
                        <div className="space-y-1 text-[10px] text-[#9A5B00] dark:text-amber-300">
                          <div>No linked buyer data for this product yet.</div>
                          {onOpenProductBuyerLinker && (
                            <button
                              type="button"
                              onClick={onOpenProductBuyerLinker}
                              className="underline font-medium cursor-pointer"
                            >
                              Link outbound buyers in Hub
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="text-[10px] text-[#046C4E] dark:text-emerald-300">
                          No buyers exposed.
                        </div>
                      )}
                    </div>
                  );
                })()}

                {onInspectLaneInHub && (
                  <button
                    type="button"
                    onClick={() => onInspectLaneInHub(inspectedLane)}
                    className="w-full rounded-lg border border-[#B3DFD0] bg-[#E6F4EF] hover:bg-[#D5ECE3] text-[#046C4E] dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:text-emerald-200 py-1.5 text-xs font-semibold transition cursor-pointer"
                  >
                    Open Route &amp; Contracts in Hub
                  </button>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Hover Tooltip */}
      {hover && (
        <div
          className="pointer-events-none absolute z-30 max-w-xs rounded-xl border border-[#C7CDC5] bg-white/95 text-[#11181C] dark:border-slate-700/90 dark:bg-slate-950/95 dark:text-slate-200 backdrop-blur-md px-3 py-2 text-xs shadow-2xl"
          style={{
            left: Math.min(hover.x + 14, window.innerWidth - 300),
            top: Math.max(hover.y - 12, 12),
          }}
        >
          {hover.kind === "lane" ? (
            <div className="space-y-1">
              <div className="font-semibold text-[#11181C] dark:text-white">
                {hover.datum.fromFacility.name} → {hover.datum.toFacility.name}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-[#59656C] dark:text-slate-300">
                <span>{hover.datum.inputName ?? hover.datum.lane.materialCategory}</span>
                <span>·</span>
                <span>{hover.datum.lane.transportMode}</span>
                <span>·</span>
                <span>{hover.datum.lane.volumeSharePct}%</span>
              </div>
            </div>
          ) : hover.kind === "signal" ? (
            <div className="space-y-1">
              <div className="font-semibold text-[#11181C] dark:text-white">
                {hover.datum.signal.title}
              </div>
              <div className="text-[11px] text-[#59656C] dark:text-slate-400">
                {hover.datum.signal.severity} · {hover.datum.signal.kind.replace(/_/g, " ")} ·{" "}
                {formatRiskSignalSource(hover.datum.signal.sourceType)}
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="font-semibold text-[#11181C] dark:text-white">
                {hover.datum.facility.name}
              </div>
              <div className="text-[11px] text-[#59656C] dark:text-slate-400">
                {hover.datum.facility.countryCode} ·{" "}
                {resolveFacilityRole(hover.datum.facility)} · Click to isolate hub
              </div>
            </div>
          )}
        </div>
      )}

      {/* Click-to-Inspect Risk Signal Card */}
      {inspectedSignal && (
        <div
          data-testid="map-signal-inspector"
          className="absolute top-4 right-14 z-20 w-80 max-w-[calc(100%-2rem)] rounded-xl border border-[#E2E5E1] bg-white/95 text-[#11181C] dark:border-slate-700 dark:bg-slate-950/95 dark:text-slate-200 backdrop-blur-md p-3.5 text-xs shadow-2xl space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                    inspectedSignal.severity === "RED"
                      ? "bg-[#FDF2F2] text-[#B42318] border border-[#F6C8C4] dark:bg-red-500/20 dark:text-red-300 dark:border-red-500/40"
                      : "bg-[#FEF7E6] text-[#9A5B00] border border-[#F2D59B] dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40"
                  }`}
                >
                  {inspectedSignal.severity} · {inspectedSignal.kind.replace(/_/g, " ")}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                    inspectedSignal.sourceType === "DEMO"
                      ? "bg-purple-50 dark:bg-purple-500/15 text-purple-800 dark:text-purple-200 border-purple-200 dark:border-purple-500/35 border-dashed"
                      : inspectedSignal.sourceType === "MANUAL"
                        ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-500/35"
                        : "bg-cyan-50 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 border-cyan-200 dark:border-cyan-500/35"
                  }`}
                >
                  {formatRiskSignalSource(inspectedSignal.sourceType)}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#ECEEEB] text-[#11181C] dark:bg-slate-800 dark:text-slate-300 text-[10px]">
                  {inspectedSignal.verificationStatus}
                </span>
              </div>
              <h4 className="font-semibold text-[#11181C] dark:text-white leading-snug">
                {inspectedSignal.title}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setInspectedSignal(null)}
              className="rounded-md p-1 text-[#59656C] hover:bg-[#ECEEEB] hover:text-[#11181C] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {inspectedSignal.description && (
            <p className="text-[11px] text-[#59656C] dark:text-slate-300 leading-relaxed">
              {inspectedSignal.description}
            </p>
          )}

          {(inspectedSignal.sourceUrls.length > 0 ||
            inspectedSignal.lastSeenAt ||
            inspectedSignal.publishedAt) && (
            <div className="space-y-1 pt-1 border-t border-[#E2E5E1] dark:border-slate-800">
              {inspectedSignal.sourceUrls.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {inspectedSignal.sourceUrls.slice(0, 3).map((url, idx) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[#047857] hover:text-[#065F46] dark:text-cyan-300 dark:hover:text-cyan-200 underline"
                    >
                      {extractUrlHostLabel(url, idx)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </div>
              )}
              {formatUtcTimestamp(
                inspectedSignal.lastSeenAt ?? inspectedSignal.publishedAt,
              ) && (
                <div className="text-[10px] font-mono text-[#59656C] dark:text-slate-400">
                  {inspectedSignal.lastSeenAt ? "Last checked:" : "Observed:"}{" "}
                  {formatUtcTimestamp(
                    inspectedSignal.lastSeenAt ?? inspectedSignal.publishedAt,
                  )}
                </div>
              )}
            </div>
          )}

          {onAcknowledgeSignal && (
            <div className="flex items-center gap-2 pt-1.5 border-t border-[#E2E5E1] dark:border-slate-800">
              <button
                type="button"
                onClick={() =>
                  void onAcknowledgeSignal(
                    inspectedSignal.signalId,
                    "ACKNOWLEDGED",
                  )
                }
                className="flex-1 rounded-lg bg-[#E6F4EF] hover:bg-[#D5ECE3] border border-[#B3DFD0] text-[#046C4E] dark:bg-emerald-600/20 dark:hover:bg-emerald-600/30 dark:border-emerald-500/40 dark:text-emerald-200 px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer"
              >
                Acknowledge
              </button>
              <button
                type="button"
                onClick={() =>
                  void onAcknowledgeSignal(inspectedSignal.signalId, "MUTED")
                }
                className="flex-1 rounded-lg bg-[#F9FAF8] hover:bg-[#ECEEEB] border border-[#C7CDC5] text-[#11181C] dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-300 px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer"
              >
                Mute
              </button>
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left Unified Legend, Layer Controls & Route Inspector (zero-overlap stack) */}
      <div
        data-testid="map-bottom-dock"
        className="absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-4 sm:right-auto z-20 flex flex-col items-start gap-2 max-w-full sm:max-w-[calc(100%-2rem)]"
      >
        {/* Institutional Cartographic Legend */}
        <div
          data-testid="map-legend"
          className="hidden sm:flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#E2E5E1] bg-white/94 text-[#59656C] dark:border-slate-800 dark:bg-kulgo-surface/92 dark:text-slate-400 backdrop-blur-md px-3 py-1.5 text-[10px] shadow-lg"
        >
          {showEmissions ? (
            <span className="inline-flex items-center gap-1.5">
              <span>Low CO2e</span>
              <span
                className="h-1.5 w-14 rounded-full inline-block"
                style={{
                  background: isLight
                    ? "linear-gradient(90deg, rgb(14, 125, 165) 0%, rgb(200, 40, 30) 100%)"
                    : "linear-gradient(90deg, rgb(71, 165, 215) 0%, rgb(246, 70, 50) 100%)",
                }}
              />
              <span>High CO2e</span>
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-[#59656C] dark:bg-slate-400 inline-block" />
                Baseline
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-[#D97706] dark:bg-amber-400 inline-block" />
                Elevated / Cliff
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-[#B42318] dark:bg-red-500 inline-block" />
                Critical Risk
              </span>
            </>
          )}
          <span className="h-3 w-px bg-[#E2E5E1] dark:bg-slate-800" />
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#047857] dark:bg-emerald-500 inline-block" />
            Own Hub
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-teal-600 dark:bg-teal-400 inline-block" />
            Verified Partner
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-600 dark:bg-amber-500 inline-block" />
            Estimated HQ
          </span>
        </div>

        {/* Layer Controls */}
        <div
          data-testid="map-layer-toggles"
          className="flex flex-wrap items-center gap-1 rounded-lg border border-[#E2E5E1] bg-white/95 dark:border-slate-800 dark:bg-kulgo-surface/95 backdrop-blur-md p-1 shadow-lg text-[11px]"
        >
          <button
            type="button"
            onClick={() => setShowRiskPolygons((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition cursor-pointer ${
              showRiskPolygons
                ? "bg-[#FEF7E6] text-[#9A5B00] border border-[#F2D59B] dark:bg-amber-500/12 dark:text-amber-300 dark:border-amber-500/35"
                : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 border border-transparent"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Risk Polygons
          </button>
          <button
            type="button"
            onClick={() => setShowChokepoints((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition cursor-pointer ${
              showChokepoints
                ? "bg-[#FDF2F2] text-[#B42318] border border-[#F6C8C4] dark:bg-red-500/12 dark:text-red-300 dark:border-red-500/35"
                : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 border border-transparent"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Chokepoints
          </button>
          <button
            type="button"
            onClick={() => setShowEmissions((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition cursor-pointer ${
              showEmissions
                ? "bg-sky-50 text-sky-800 border border-sky-200 dark:bg-sky-500/12 dark:text-sky-300 dark:border-sky-500/35"
                : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 border border-transparent"
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            Emissions
          </button>
          {onToggleLogicalGraph && (
            <button
              type="button"
              onClick={onToggleLogicalGraph}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium text-[#11181C] hover:bg-[#F4F5F3] border border-[#E2E5E1] dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800 dark:border-slate-800 transition cursor-pointer"
            >
              <GitBranch className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-400" />
              Logical Graph
            </button>
          )}
          {onOpenSimulator && (
            <button
              type="button"
              onClick={onOpenSimulator}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium bg-[#E6F4EF] hover:bg-[#D5ECE3] text-[#046C4E] border border-[#B3DFD0] dark:bg-emerald-500/12 dark:hover:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/35 transition cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5" />
              What-If Simulator
            </button>
          )}
        </div>

        {/* Compact Route Inspector Selector (accessible keyboard/E2E way to inspect any visible arc) */}
        {visibleLanes.length > 0 && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E1] bg-white/95 text-[#11181C] dark:border-slate-800 dark:bg-kulgo-surface/95 dark:text-slate-300 backdrop-blur-md px-3 py-1.5 text-[11px] shadow-lg w-full sm:w-fit max-w-full">
            <span className="text-[#59656C] dark:text-slate-500 font-mono tabular-nums shrink-0">
              {visibleLanes.length} route{visibleLanes.length === 1 ? "" : "s"}:
            </span>
            <select
              aria-label="Inspect route on map"
              value={localSelectedLaneId ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                setLocalSelectedLaneId(id);
                if (id) onSelectLane(id);
              }}
              className="bg-transparent text-[#11181C] dark:text-slate-200 focus:outline-none cursor-pointer min-w-0 flex-1 sm:flex-initial sm:max-w-[260px] truncate"
            >
              <option value="" className="bg-kulgo-surface text-kulgo-text-primary">
                Select route to inspect...
              </option>
              {visibleLanes.map((l) => {
                const f = facilitiesById.get(l.fromFacilityId);
                const t = facilitiesById.get(l.toFacilityId);
                return (
                  <option key={l.laneId} value={l.laneId} className="bg-kulgo-surface text-kulgo-text-primary">
                    {f?.name ?? "Origin"} → {t?.name ?? "Dest"} ({l.transportMode})
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </div>
    </div>
  );
}
