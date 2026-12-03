import type {
  Facility,
  Product,
  SupplyInput,
  SupplyLane,
} from "@kulgo/shared";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Box,
  Building2,
  CheckCircle2,
  Factory,
  Layers,
  Network,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { InfoTooltip } from "./InfoTooltip.js";
import { formatGraphNodeBadge } from "../lib/labels.js";
import { useTheme } from "../lib/theme.js";
import {
  buildLogicalGraphModel,
  type LogicalGraphNodeModel,
} from "../lib/workspace-utils.js";

export interface LogicalGraphViewProps {
  products: readonly Product[];
  inputs: readonly SupplyInput[];
  facilities: readonly Facility[];
  lanes: readonly SupplyLane[];
  activeProductId: string | null;
  activeInputId: string | null;
  selectedFacilityId: string | null;
  selectedLaneId: string | null;
  onSelectProduct: (productId: string | null) => void;
  onSelectInput: (inputId: string | null) => void;
  onSelectFacility: (facilityId: string) => void;
  onSelectLane: (laneId: string) => void;
  onBackToMap?: () => void;
  onOpenSimulator?: () => void;
}

type KulgoFlowNodeData = LogicalGraphNodeModel & Record<string, unknown>;
type KulgoFlowNode = Node<KulgoFlowNodeData, "kulgoNode">;

interface KulgoFlowEdgeData extends Record<string, unknown> {
  laneId: string | null;
  fullLabel: string;
  shortLabel: string;
  labelPositionT: number;
  isSelected: boolean;
  isHovered: boolean;
  riskStatus: "GREEN" | "YELLOW" | "RED" | null;
}

type KulgoFlowEdge = Edge<KulgoFlowEdgeData, "kulgoEdge">;

function evaluateHorizontalBezierPoint(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  t: number,
  curvature = 0.25,
): { x: number; y: number } {
  const distance = targetX - sourceX;
  const offset =
    distance >= 0
      ? distance * curvature
      : curvature * 25 * Math.sqrt(-distance);
  const c1x = sourceX + offset;
  const c1y = sourceY;
  const c2x = targetX - offset;
  const c2y = targetY;

  const inv = 1 - t;
  const x =
    inv * inv * inv * sourceX +
    3 * inv * inv * t * c1x +
    3 * inv * t * t * c2x +
    t * t * t * targetX;
  const y =
    inv * inv * inv * sourceY +
    3 * inv * inv * t * c1y +
    3 * inv * t * t * c2y +
    t * t * t * targetY;

  return { x, y };
}

function KulgoGraphEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data,
}: EdgeProps<KulgoFlowEdge>) {
  const [edgePath, defaultLabelX, defaultLabelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.25,
  });

  const labelT = data?.labelPositionT ?? 0.5;
  const isHighlighted = Boolean(data?.isSelected || data?.isHovered);
  const displayLabel = isHighlighted
    ? (data?.fullLabel ?? "")
    : (data?.shortLabel ?? data?.fullLabel ?? "");

  const point =
    labelT === 0.5
      ? { x: defaultLabelX, y: defaultLabelY }
      : evaluateHorizontalBezierPoint(sourceX, sourceY, targetX, targetY, labelT);

  const pillBorderClass = isHighlighted
    ? "border-[#11181C] bg-[#11181C] text-white shadow-lg dark:border-slate-300 dark:bg-slate-900 dark:text-white"
    : data?.riskStatus === "RED"
      ? "border-[#F6C8C4] bg-[#FDF2F2] text-[#B42318] dark:border-red-500/50 dark:bg-slate-950/95 dark:text-red-200"
      : data?.riskStatus === "YELLOW"
        ? "border-[#F2D59B] bg-[#FEF7E6] text-[#9A5B00] dark:border-amber-500/50 dark:bg-slate-950/95 dark:text-amber-200"
        : "border-[#C7CDC5] bg-white/95 text-[#11181C] dark:border-slate-700/80 dark:bg-slate-950/95 dark:text-slate-300";

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      {displayLabel && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${point.x}px, ${point.y}px)`,
              zIndex: isHighlighted ? 50 : 10,
              pointerEvents: "none",
            }}
            className={`nodrag nopan rounded border px-1.5 py-0.5 text-[10px] font-mono font-medium leading-none whitespace-nowrap shadow-sm transition-colors ${pillBorderClass}`}
          >
            {displayLabel}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function KulgoGraphNode({ data }: NodeProps<KulgoFlowNode>) {
  const isProduct = data.kind === "product";
  const isInput = data.kind === "input";
  const isOwn = Boolean(data.isOwnFacility || data.facilityRole === "OWN");
  const isClient = data.facilityRole === "CLIENT";
  const isSupplier = data.kind === "facility" && !isOwn && !isClient;
  const isVerifiedPartner = Boolean(data.isPartnerVerified);

  const borderClass = data.isSelected
    ? "border-[#11181C] ring-1 ring-[#11181C]/40 dark:border-slate-200 dark:ring-slate-200/70"
    : data.riskStatus === "RED"
      ? "border-[#F6C8C4] dark:border-red-500/60"
      : data.riskStatus === "YELLOW"
        ? "border-[#F2D59B] dark:border-amber-500/50"
        : isVerifiedPartner
          ? "border-teal-300 dark:border-teal-500/50"
          : isOwn
            ? "border-[#B3DFD0] dark:border-emerald-500/50"
            : isClient
              ? "border-indigo-300 dark:border-indigo-500/50"
              : "border-[#E2E5E1] dark:border-slate-700/90";

  const iconBgClass = isProduct
    ? "bg-[#ECEEEB] text-[#11181C] dark:bg-slate-800 dark:text-slate-200"
    : isInput
      ? "bg-sky-50 text-sky-700 dark:bg-sky-500/12 dark:text-sky-300"
      : isOwn
        ? "bg-[#E6F4EF] text-[#047857] dark:bg-emerald-500/12 dark:text-emerald-300"
        : isClient
          ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
          : isVerifiedPartner
            ? "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300"
            : "bg-[#ECEEEB] text-[#59656C] dark:bg-slate-800 dark:text-slate-300";

  const badgeClass = data.isSpof
    ? "bg-[#FEF7E6] text-[#9A5B00] border-[#F2D59B] dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35"
    : isVerifiedPartner
      ? "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-500/12 dark:text-teal-200 dark:border-teal-500/35"
      : isOwn
        ? "bg-[#E6F4EF] text-[#046C4E] border-[#B3DFD0] dark:bg-emerald-500/12 dark:text-emerald-300 dark:border-emerald-500/35"
        : isClient
          ? "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/12 dark:text-indigo-200 dark:border-indigo-500/35"
          : data.badge === "HQ_ESTIMATED"
            ? "bg-[#FEF7E6] text-[#9A5B00] border-[#F2D59B] dark:bg-amber-500/12 dark:text-amber-300 dark:border-amber-500/30"
            : "bg-[#F4F5F3] text-[#59656C] border-[#E2E5E1] dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";

  const riskDotClass =
    data.riskStatus === "RED"
      ? "bg-[#B42318] dark:bg-red-500"
      : data.riskStatus === "YELLOW"
        ? "bg-[#D97706] dark:bg-amber-400"
        : "bg-[#047857] dark:bg-emerald-400";

  return (
    <div
      className={`w-[245px] rounded-lg border bg-white/95 dark:bg-kulgo-surface/95 px-3 py-2.5 shadow-md dark:shadow-lg transition-all cursor-pointer hover:border-[#C7CDC5] dark:hover:border-slate-500 ${borderClass}`}
    >
      {!isSupplier && (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-2 !w-2 !bg-[#59656C] dark:!bg-slate-400 !border-white dark:!border-kulgo-surface"
        />
      )}

      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 ${iconBgClass}`}
          >
            {isProduct ? (
              <Box className="h-3.5 w-3.5" />
            ) : isInput ? (
              <Layers className="h-3.5 w-3.5" />
            ) : isClient ? (
              <Building2 className="h-3.5 w-3.5" />
            ) : (
              <Factory className="h-3.5 w-3.5" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#11181C] dark:text-slate-100 truncate">
              {data.label}
            </p>
            <p className="text-[10px] text-[#59656C] dark:text-slate-400 truncate">
              {data.subtitle}
            </p>
          </div>
        </div>
        <span
          className={`h-2 w-2 rounded-full shrink-0 mt-1 ${riskDotClass}`}
          title={`Risk status: ${data.riskStatus}`}
        />
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 pt-1.5 border-t border-[#E2E5E1] dark:border-slate-800/80">
        <span className="text-[10px] uppercase tracking-wider text-[#59656C] dark:text-slate-500 font-medium">
          {isClient ? "client" : data.kind}
        </span>
        <span
          className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border ${badgeClass}`}
        >
          {isVerifiedPartner ? (
            <>
              <CheckCircle2 className="h-2.5 w-2.5 shrink-0" />
              Network-Verified
            </>
          ) : (
            <>
              {formatGraphNodeBadge(data.badge)}
              {(data.isSpof || data.badge === "SPOF") && (
                <InfoTooltip
                  label="Single Point of Failure (SPOF)"
                  description="A supplier, facility, or corridor with no active backup — a single disruption halts downstream flow."
                  align="right"
                />
              )}
            </>
          )}
        </span>
      </div>

      {!isClient && (
        <Handle
          type="source"
          position={Position.Right}
          className="!h-2 !w-2 !bg-[#59656C] dark:!bg-slate-400 !border-white dark:!border-kulgo-surface"
        />
      )}
    </div>
  );
}

const NODE_TYPES = {
  kulgoNode: KulgoGraphNode,
};

const EDGE_TYPES = {
  kulgoEdge: KulgoGraphEdge,
};

export function LogicalGraphView({
  products,
  inputs,
  facilities,
  lanes,
  activeProductId,
  activeInputId,
  selectedFacilityId,
  selectedLaneId,
  onSelectProduct,
  onSelectInput,
  onSelectFacility,
  onSelectLane,
  onBackToMap,
  onOpenSimulator,
}: LogicalGraphViewProps) {
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rfInstanceRef = useRef<ReactFlowInstance<KulgoFlowNode, KulgoFlowEdge> | null>(null);

  const model = useMemo(
    () =>
      buildLogicalGraphModel({
        products,
        inputs,
        facilities,
        lanes,
        activeProductId,
        activeInputId,
        selectedFacilityId,
        selectedLaneId,
      }),
    [
      products,
      inputs,
      facilities,
      lanes,
      activeProductId,
      activeInputId,
      selectedFacilityId,
      selectedLaneId,
    ],
  );

  const flowNodes: KulgoFlowNode[] = useMemo(
    () =>
      model.nodes.map((n) => ({
        id: n.id,
        type: "kulgoNode",
        position: n.position,
        initialWidth: 245,
        initialHeight: 96,
        data: { ...n },
      })),
    [model.nodes],
  );

  const nodeStructureKey = useMemo(
    () => model.nodes.map((n) => n.id).join("|"),
    [model.nodes],
  );

  useEffect(() => {
    const inst = rfInstanceRef.current;
    if (!inst || flowNodes.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      void inst.fitView({ padding: 0.2, duration: 0, includeHiddenNodes: false });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [nodeStructureKey, flowNodes.length]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const inst = rfInstanceRef.current;
      if (inst) {
        void inst.fitView({ padding: 0.2, duration: 0, includeHiddenNodes: false });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const flowEdges: KulgoFlowEdge[] = useMemo(
    () =>
      model.edges.map((e) => {
        const isElevated = e.riskStatus === "YELLOW" || e.riskStatus === "RED";
        const isHovered = hoveredEdgeId === e.id;
        const strokeColor =
          e.isSelected || isHovered
            ? isLight
              ? "#11181C"
              : "#f1f5f9"
            : isElevated
              ? e.riskStatus === "RED" && isLight
                ? "#B42318"
                : e.riskStatus === "YELLOW" && isLight
                  ? "#B46A00"
                  : e.color
              : isLight
                ? "#94a3b8"
                : "#64748b";
        return {
          id: e.id,
          type: "kulgoEdge",
          source: e.source,
          target: e.target,
          animated: e.animated && e.riskStatus === "RED",
          zIndex: e.isSelected || isHovered ? 20 : 0,
          data: {
            laneId: e.laneId,
            fullLabel: e.label,
            shortLabel: e.shortLabel ?? e.label,
            labelPositionT: e.labelPositionT ?? 0.5,
            isSelected: e.isSelected,
            isHovered,
            riskStatus: e.riskStatus,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: strokeColor,
            width: 14,
            height: 14,
          },
          style: {
            stroke: strokeColor,
            strokeWidth: e.isSelected || isHovered ? 3 : isElevated ? 2.25 : 1.5,
            strokeDasharray: e.kind === "bom" ? "4 4" : undefined,
          },
        };
      }),
    [model.edges, hoveredEdgeId, isLight],
  );

  if (flowNodes.length === 0) {
    return (
      <div className="relative flex-1 min-h-0 bg-kulgo-canvas dark:bg-slate-950 flex flex-col items-center justify-center text-center p-8">
        <div className="h-12 w-12 rounded-2xl border border-[#E2E5E1] bg-white text-[#59656C] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 flex items-center justify-center mb-3">
          <Network className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold text-[#11181C] dark:text-white">
          No supply graph nodes visible
        </h3>
        <p className="text-xs text-[#59656C] dark:text-slate-400 mt-1 max-w-sm">
          Import your network or load the Estonia Product X demo to inspect the
          logical supply topology.
        </p>
        {(onBackToMap || onOpenSimulator) && (
          <div className="mt-4 flex items-center gap-2">
            {onBackToMap && (
              <button
                type="button"
                onClick={onBackToMap}
                className="rounded-lg border border-[#B3DFD0] bg-[#E6F4EF] hover:bg-[#D5ECE3] text-[#046C4E] dark:border-emerald-500/40 dark:bg-slate-950/90 dark:hover:bg-slate-900 dark:text-emerald-300 px-3 py-1.5 text-xs font-medium shadow-sm dark:shadow-lg cursor-pointer"
              >
                Map View
              </button>
            )}
            {onOpenSimulator && (
              <button
                type="button"
                onClick={onOpenSimulator}
                className="rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 dark:border-sky-500/40 dark:bg-slate-950/90 dark:hover:bg-slate-900 dark:text-sky-300 px-3 py-1.5 text-xs font-medium shadow-sm dark:shadow-lg cursor-pointer"
              >
                What-If Simulator
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="logical-graph-container"
      className="relative flex-1 min-h-0 bg-[#F4F5F3] dark:bg-slate-950 overflow-hidden"
    >
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        minZoom={0.25}
        fitView
        fitViewOptions={{ padding: 0.2, includeHiddenNodes: false }}
        proOptions={{ hideAttribution: true }}
        onInit={(instance) => {
          rfInstanceRef.current = instance;
          window.requestAnimationFrame(() => {
            void instance.fitView({
              padding: 0.2,
              duration: 0,
              includeHiddenNodes: false,
            });
          });
        }}
        onEdgeMouseEnter={(_event, edge) => setHoveredEdgeId(edge.id)}
        onEdgeMouseLeave={() => setHoveredEdgeId(null)}
        onNodeClick={(_event, node) => {
          const nodeData = node.data as KulgoFlowNodeData;
          if (nodeData.kind === "facility") {
            onSelectFacility(nodeData.entityId);
          } else if (nodeData.kind === "input") {
            onSelectInput(
              activeInputId === nodeData.entityId ? null : nodeData.entityId,
            );
          } else if (nodeData.kind === "product") {
            onSelectProduct(
              activeProductId === nodeData.entityId ? null : nodeData.entityId,
            );
          }
        }}
        onEdgeClick={(_event, edge) => {
          const laneId = (edge.data as KulgoFlowEdgeData | undefined)?.laneId;
          if (laneId) {
            onSelectLane(laneId);
          }
        }}
      >
        <Background color={isLight ? "#D1D6CF" : "#1e293b"} gap={20} size={1} />
        <Controls
          position="top-right"
          className="!bg-white !border !border-[#E2E5E1] !text-[#11181C] dark:!bg-slate-900 dark:!border-slate-800 dark:!text-slate-200"
        />
        <MiniMap
          position="bottom-right"
          nodeColor={(node) => {
            const d = node.data as KulgoFlowNodeData | undefined;
            if (d?.riskStatus === "RED") return isLight ? "#B42318" : "#ef4444";
            if (d?.riskStatus === "YELLOW") return isLight ? "#D97706" : "#f59e0b";
            if (d?.kind === "product") return "#6366f1";
            if (d?.kind === "input") return isLight ? "#0284c7" : "#38bdf8";
            if (d?.facilityRole === "CLIENT") return "#818cf8";
            return isLight ? "#047857" : "#10b981";
          }}
          maskColor={isLight ? "rgba(244, 245, 243, 0.72)" : "rgba(2, 6, 23, 0.72)"}
          className="!bg-white !border !border-[#E2E5E1] dark:!bg-slate-950 dark:!border-slate-800"
        />
      </ReactFlow>

      {/* Column Flow Header Legend */}
      <div
        data-testid="logical-graph-breadcrumb"
        className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 max-w-[calc(100%-56px)] rounded-xl border border-[#E2E5E1] bg-white/95 text-[#11181C] dark:border-slate-800/90 dark:bg-slate-950/90 dark:text-slate-300 backdrop-blur-md px-3 py-1.5 text-[11px] shadow-md dark:shadow-lg"
      >
        <span className="text-cyan-700 dark:text-cyan-300 font-medium">Tier-1 Suppliers</span>
        <span className="text-[#C7CDC5] dark:text-slate-600">→</span>
        <span className="text-sky-700 dark:text-sky-300 font-medium">Materials (BOM)</span>
        <span className="text-[#C7CDC5] dark:text-slate-600">→</span>
        <span className="text-[#046C4E] dark:text-emerald-300 font-medium">Own HQ</span>
        <span className="text-[#C7CDC5] dark:text-slate-600">→</span>
        <span className="text-indigo-700 dark:text-indigo-300 font-medium">Finished Products</span>
        <span className="text-[#C7CDC5] dark:text-slate-600">→</span>
        <span className="text-violet-700 dark:text-violet-300 font-medium">Downstream Clients</span>
      </div>

      {/* Unified Bottom-Left Action Bar & Edge Risk Legend (non-overlapping stack) */}
      <div
        data-testid="logical-graph-bottom-dock"
        className="absolute bottom-4 left-4 z-20 flex flex-col items-start gap-2 max-w-[calc(100%-240px)]"
      >
        <div
          data-testid="logical-graph-risk-legend"
          className="rounded-xl border border-[#E2E5E1] bg-white/95 text-[#11181C] dark:border-slate-800/90 dark:bg-slate-950/90 dark:text-slate-300 backdrop-blur-md px-3.5 py-2 text-[11px] flex flex-wrap items-center gap-3 shadow-md dark:shadow-lg"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-[#047857] dark:bg-emerald-500" />
            Green Lane
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-[#D97706] dark:bg-amber-500" />
            Yellow Risk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-[#B42318] dark:bg-red-500" />
            Red Risk
          </span>
          <span className="text-[#59656C] dark:text-slate-500 hidden sm:inline">
            · Click nodes or edges to filter &amp; inspect
          </span>
        </div>

        {(onBackToMap || onOpenSimulator) && (
          <div className="flex items-center gap-2">
            {onBackToMap && (
              <button
                type="button"
                onClick={onBackToMap}
                className="rounded-lg border border-[#B3DFD0] bg-[#E6F4EF] hover:bg-[#D5ECE3] text-[#046C4E] dark:border-emerald-500/40 dark:bg-slate-950/90 dark:hover:bg-slate-900 dark:text-emerald-300 px-3 py-1.5 text-xs font-medium shadow-md dark:shadow-lg cursor-pointer"
              >
                Map View
              </button>
            )}
            {onOpenSimulator && (
              <button
                type="button"
                onClick={onOpenSimulator}
                className="rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 dark:border-sky-500/40 dark:bg-slate-950/90 dark:hover:bg-slate-900 dark:text-sky-300 px-3 py-1.5 text-xs font-medium shadow-md dark:shadow-lg cursor-pointer"
              >
                What-If Simulator
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
