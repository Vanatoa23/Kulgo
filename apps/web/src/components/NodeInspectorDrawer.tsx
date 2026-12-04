import { allocationPreviewPool, allocationPreviewVolume } from "../lib/allocation-preview.js";
import {
  resolveFacilityRole,
  resolveLaneDirection,
  type AnalyticsSummary,
  type Contract,
  type ContractLine,
  type CreateInviteInput,
  type CreateInviteResponse,
  type CreateSupplyInputInput,
  type CreateSupplyLaneInput,
  type Facility,
  type FacilityKind,
  type FacilityRelationshipRole,
  type Invitation,
  type Product,
  type RiskStatus,
  type SupplyInput,
  type SupplyLane,
  type TransportMode,
  type UpdateFacilityInput,
  type UpdateSupplyLaneInput,
  type UserRole,
  type VolumeUnit,
} from "@kulgo/shared";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Mail,
  MapPin,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { getFacilityAlternatives } from "../lib/api.js";
import { formatGraphNodeBadge } from "../lib/labels.js";
import { CountrySelect } from "./CountrySelect.js";
import { LaneContractsDrawerSection } from "./LaneContractsDrawerSection.js";

export const SUGGESTED_MATERIAL_CATEGORIES: readonly string[] = [
  "Metals",
  "Electronics",
  "Chemicals",
  "Packaging",
  "Food & Agriculture",
  "Wood & Timber",
  "Plastics & Polymers",
  "Components",
  "Raw Materials",
];

export interface NodeInspectorDrawerProps {
  facility: Facility;
  allFacilities: readonly Facility[];
  lanes: readonly SupplyLane[];
  inputs: readonly SupplyInput[];
  products?: readonly Product[];
  contracts: readonly Contract[];
  contractLines: readonly ContractLine[];
  invitations: readonly Invitation[];
  analytics: AnalyticsSummary | null;
  userRole: UserRole;
  busy: boolean;
  initialLaneId?: string | null;
  overlayBelowWide?: boolean;
  onClose: () => void;
  onViewOnMap: (facilityId: string) => void;
  onOpenDirectory: (capability?: string) => void;
  onOpenFacilityAlternatives?: (facilityId: string, facilityName: string) => void;
  onUpdateFacility: (
    facilityId: string,
    input: UpdateFacilityInput,
  ) => Promise<boolean>;
  onDeleteFacility: (facilityId: string) => Promise<boolean>;
  onCreateLane: (input: CreateSupplyLaneInput) => Promise<boolean>;
  onUpdateLane: (
    laneId: string,
    input: UpdateSupplyLaneInput,
  ) => Promise<boolean>;
  onCreateSupplyInput?: (
    input: CreateSupplyInputInput,
  ) => Promise<SupplyInput | null>;
  onLinkMaterialToProduct?: (inputId: string, productId: string) => Promise<boolean>;
  onApplyAllocationSplits: (
    splits: ReadonlyArray<{ laneId: string; allocationSplitPct: number }>,
  ) => Promise<boolean>;
  onDeleteLane: (laneId: string) => Promise<boolean>;
  onCreateInvite: (
    input: CreateInviteInput,
  ) => Promise<CreateInviteResponse | null>;
  onContractsChanged: () => Promise<boolean>;
}

const TRANSPORT_MODES: readonly TransportMode[] = [
  "ROAD",
  "SEA",
  "RAIL",
  "AIR",
  "MULTIMODAL",
];

const FACILITY_KINDS: readonly FacilityKind[] = [
  "FACTORY",
  "WAREHOUSE",
  "HQ",
  "PORT",
  "HUB",
  "EXTRACTION",
  "CUSTOMER",
];

const VOLUME_UNITS: readonly VolumeUnit[] = [
  "TONNES",
  "UNITS",
  "KG",
  "LITERS",
  "EUR_VALUE",
];

const SPLIT_BAR_COLORS = [
  "bg-emerald-500",
  "bg-sky-500",
  "bg-indigo-500",
  "bg-amber-500",
  "bg-teal-500",
];

export function NodeInspectorDrawer({
  facility,
  allFacilities,
  lanes,
  inputs,
  products = [],
  contracts,
  contractLines,
  invitations,
  analytics,
  userRole,
  busy,
  initialLaneId,
  overlayBelowWide = false,
  onClose,
  onViewOnMap,
  onOpenDirectory,
  onOpenFacilityAlternatives,
  onUpdateFacility,
  onDeleteFacility,
  onCreateLane,
  onUpdateLane,
  onCreateSupplyInput,
  onLinkMaterialToProduct,
  onApplyAllocationSplits,
  onDeleteLane,
  onCreateInvite,
  onContractsChanged,
}: NodeInspectorDrawerProps) {
  const role = resolveFacilityRole(facility);
  const [alternativesCount, setAlternativesCount] = useState<number | null>(
    null,
  );
  const [alternativesError, setAlternativesError] = useState(false);

  const connectedLanesSig = useMemo(() => {
    return lanes
      .filter(
        (l) =>
          l.fromFacilityId === facility.facilityId ||
          l.toFacilityId === facility.facilityId,
      )
      .map((l) => `${l.laneId}_${l.materialCategory}_${l.volumeUnit}`)
      .join("|");
  }, [lanes, facility.facilityId]);

  useEffect(() => {
    if (role !== "SUPPLIER") {
      setAlternativesCount(null);
      setAlternativesError(false);
      return;
    }
    let cancelled = false;
    setAlternativesCount(null);
    setAlternativesError(false);
    getFacilityAlternatives(facility.facilityId)
      .then((res) => {
        if (!cancelled) setAlternativesCount(res.count);
      })
      .catch(() => {
        if (!cancelled) {
          setAlternativesCount(null);
          setAlternativesError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [facility.facilityId, role, facility.sector, facility.name, connectedLanesSig]);
  const facilitiesById = useMemo(
    () => new Map(allFacilities.map((f) => [f.facilityId, f])),
    [allFacilities],
  );
  const inputsById = useMemo(
    () => new Map(inputs.map((i) => [i.inputId, i])),
    [inputs],
  );
  const productsById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products],
  );

  // Node edit state
  const [editingNode, setEditingNode] = useState(false);
  const [nodeName, setNodeName] = useState(facility.name);
  const [nodeCountry, setNodeCountry] = useState(facility.countryCode);
  const [nodeKind, setNodeKind] = useState<FacilityKind>(facility.kind);
  const [nodeRole, setNodeRole] = useState<FacilityRelationshipRole>(role);
  const [nodeSector, setNodeSector] = useState(facility.sector ?? "");
  const [nodeError, setNodeError] = useState<string | null>(null);

  // Connected lanes
  const outgoingLanes = useMemo(
    () => lanes.filter((l) => l.fromFacilityId === facility.facilityId),
    [lanes, facility.facilityId],
  );
  const incomingLanes = useMemo(
    () => lanes.filter((l) => l.toFacilityId === facility.facilityId),
    [lanes, facility.facilityId],
  );
  const connectedLanes = useMemo(
    () => [...outgoingLanes, ...incomingLanes],
    [outgoingLanes, incomingLanes],
  );

  // Active expanded lane in inspector
  const [expandedLaneId, setExpandedLaneId] = useState<string | null>(
    initialLaneId ?? outgoingLanes[0]?.laneId ?? incomingLanes[0]?.laneId ?? null,
  );
  const initialLaneButtonRef = useRef<HTMLButtonElement>(null);
  const [showAdvancedLane, setShowAdvancedLane] = useState(false);

  // Lane edit state
  const expandedLane = useMemo(
    () => connectedLanes.find((l) => l.laneId === expandedLaneId) ?? null,
    [connectedLanes, expandedLaneId],
  );
  const [laneInputId, setLaneInputId] = useState("");
  const [laneProductId, setLaneProductId] = useState("");
  const [laneMaterialCategory, setLaneMaterialCategory] = useState("");
  const [laneTransport, setLaneTransport] = useState<TransportMode>("ROAD");
  const [laneLeadTime, setLaneLeadTime] = useState("");
  const [laneDistance, setLaneDistance] = useState("");
  const [laneRisk, setLaneRisk] = useState<RiskStatus>("GREEN");
  const [laneRiskReason, setLaneRiskReason] = useState("");
  const [laneSafetyStock, setLaneSafetyStock] = useState("");
  const [laneDefectRate, setLaneDefectRate] = useState("");
  const [laneSaveNotice, setLaneSaveNotice] = useState<string | null>(null);

  // Allocation Split state for sibling outgoing lanes (e.g. 70/30 multi-warehouse or 60/40 client split)
  const splitGroups = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; label: string; lanes: SupplyLane[] }
    >();
    for (const lane of outgoingLanes) {
      const dir = resolveLaneDirection(
        lane,
        facility,
        facilitiesById.get(lane.toFacilityId),
      );
      const groupKey = `${dir}:${lane.inputId ?? lane.materialCategory.toLowerCase()}`;
      const label = lane.inputId
        ? inputsById.get(lane.inputId)?.name ?? lane.materialCategory
        : lane.materialCategory;
      const existing = groups.get(groupKey);
      if (existing) {
        existing.lanes.push(lane);
      } else {
        groups.set(groupKey, { key: groupKey, label, lanes: [lane] });
      }
    }
    return Array.from(groups.values()).filter((g) => g.lanes.length >= 2);
  }, [outgoingLanes, facility, facilitiesById, inputsById]);

  const [splitDrafts, setSplitDrafts] = useState<Record<string, number>>({});
  const [splitSavingKey, setSplitSavingKey] = useState<string | null>(null);
  const [splitNotice, setSplitNotice] = useState<string | null>(null);

  // Add Route form state (draft preserved on failure #47B)
  const [addingRoute, setAddingRoute] = useState(false);
  const [ownRouteDirection, setOwnRouteDirection] = useState<"inbound" | "outbound">("outbound");
  const [routeTargetId, setRouteTargetId] = useState("");
  const [routeInputId, setRouteInputId] = useState("");
  const [routeProductId, setRouteProductId] = useState("");
  const [routeCategory, setRouteCategory] = useState("");
  const [routeMode, setRouteMode] = useState<TransportMode>("ROAD");
  const [routeLeadTime, setRouteLeadTime] = useState("");
  const [routeVolume, setRouteVolume] = useState("");
  const [routeUnit, setRouteUnit] = useState<VolumeUnit>("TONNES");
  const [routeSpend, setRouteSpend] = useState("");
  const [routeError, setRouteError] = useState<string | null>(null);

  // Inline Material Creation state (used inside + Add Route and existing Route Editor, Issue #87)
  const [inlineMatTarget, setInlineMatTarget] = useState<
    "add-route" | "edit-route" | null
  >(null);
  const [inlineMatName, setInlineMatName] = useState("");
  const [inlineMatCategory, setInlineMatCategory] = useState("");
  const [inlineMatUnit, setInlineMatUnit] = useState<VolumeUnit>("TONNES");
  const [inlineMatProductId, setInlineMatProductId] = useState("");
  const [materialBomProductId, setMaterialBomProductId] = useState("");
  const [inlineMatError, setInlineMatError] = useState<string | null>(null);
  const [creatingInlineMat, setCreatingInlineMat] = useState(false);

  // Partner invite state
  const [inviteEmail, setInviteEmail] = useState("");
  const [generatedInviteLink, setGeneratedInviteLink] = useState<string | null>(
    null,
  );
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);

  // Sync when facility changes
  useEffect(() => {
    setNodeName(facility.name);
    setNodeCountry(facility.countryCode);
    setNodeKind(facility.kind);
    setNodeRole(resolveFacilityRole(facility));
    setNodeSector(facility.sector ?? "");
    setEditingNode(false);
    setNodeError(null);
    setAddingRoute(false);
    setOwnRouteDirection("outbound");
    setRouteTargetId("");
    setRouteProductId("");
    setRouteError(null);
    setInlineMatTarget(null);
    setInlineMatError(null);
    setSplitNotice(null);
    setGeneratedInviteLink(null);
    setCopiedInviteLink(false);
    setExpandedLaneId(
      initialLaneId ??
        lanes.find((l) => l.fromFacilityId === facility.facilityId)?.laneId ??
        lanes.find((l) => l.toFacilityId === facility.facilityId)?.laneId ??
        null,
    );
  }, [facility.facilityId, initialLaneId]);

  useEffect(() => {
    if (initialLaneId && initialLaneId === expandedLaneId) {
      initialLaneButtonRef.current?.focus();
    }
  }, [initialLaneId, expandedLaneId]);

  // Sync split drafts when outgoing lanes change
  useEffect(() => {
    const next: Record<string, number> = {};
    for (const group of splitGroups) {
      for (const lane of group.lanes) {
        next[lane.laneId] =
          lane.allocationSplitPct ?? lane.volumeSharePct ?? Math.round(100 / group.lanes.length);
      }
    }
    setSplitDrafts(next);
  }, [splitGroups]);

  // Close drawer on Escape when rendered as an overlay
  useEffect(() => {
    if (!overlayBelowWide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlayBelowWide, onClose]);

  // Sync expanded lane edit form when switching routes
  useEffect(() => {
    if (!expandedLane) return;
    setLaneInputId(expandedLane.inputId ?? "");
    setLaneProductId(expandedLane.productId ?? "");
    setLaneMaterialCategory(expandedLane.materialCategory);
    setLaneTransport(expandedLane.transportMode);
    setLaneLeadTime(
      expandedLane.leadTimeDays !== null ? String(expandedLane.leadTimeDays) : "",
    );
    setLaneDistance(
      expandedLane.distanceKm !== null ? String(expandedLane.distanceKm) : "",
    );
    setLaneRisk(expandedLane.riskStatus);
    setLaneRiskReason(expandedLane.riskReason ?? "");
    setLaneSafetyStock(
      expandedLane.safetyStockDays != null ? String(expandedLane.safetyStockDays) : "",
    );
    setLaneDefectRate(
      expandedLane.defectRatePct != null ? String(expandedLane.defectRatePct) : "",
    );
    setLaneSaveNotice(null);
    setInlineMatTarget((prev) => (prev === "edit-route" ? null : prev));
  }, [expandedLane?.laneId]);

  // Keep material/product fields in sync if the active lane updates externally without wiping save notice
  useEffect(() => {
    if (!expandedLane) return;
    setLaneInputId(expandedLane.inputId ?? "");
    setLaneProductId(expandedLane.productId ?? "");
    setLaneMaterialCategory(expandedLane.materialCategory);
    setMaterialBomProductId("");
  }, [expandedLane?.inputId, expandedLane?.productId, expandedLane?.materialCategory]);

  const isInboundRouteForm =
    role === "CLIENT" || (role === "OWN" && ownRouteDirection === "inbound");

  const routeDestinationCandidates = useMemo(() => {
    return allFacilities.filter((f) => {
      if (f.facilityId === facility.facilityId) return false;
      const candidateRole = resolveFacilityRole(f);
      if (role === "SUPPLIER") return candidateRole === "OWN";
      if (role === "OWN") {
        return ownRouteDirection === "inbound"
          ? candidateRole === "SUPPLIER" || candidateRole === "OWN"
          : candidateRole === "CLIENT" || candidateRole === "OWN";
      }
      // For CLIENT, allow linking from an OWN facility
      return candidateRole === "OWN";
    });
  }, [allFacilities, facility.facilityId, role, ownRouteDirection]);

  const handleSaveNode = async (e: FormEvent) => {
    e.preventDefault();
    setNodeError(null);
    if (!nodeName.trim()) {
      setNodeError("Facility name is required.");
      return;
    }
    if (!/^[A-Za-z]{2}$/.test(nodeCountry.trim())) {
      setNodeError("Country code must be 2 letters (e.g., EE, FI, DE).");
      return;
    }
    const ok = await onUpdateFacility(facility.facilityId, {
      name: nodeName.trim(),
      countryCode: nodeCountry.trim().toUpperCase(),
      kind: nodeKind,
      relationshipRole: nodeRole,
      isOwnFacility: nodeRole === "OWN",
      sector: nodeSector.trim() || null,
    });
    if (ok) {
      setEditingNode(false);
    }
  };

  const handleCreateInlineMaterial = async (
    target: "add-route" | "edit-route",
  ) => {
    if (!onCreateSupplyInput) return;
    setInlineMatError(null);
    const trimmedName = inlineMatName.trim();
    const trimmedCat = inlineMatCategory.trim();
    if (!trimmedName) {
      setInlineMatError("Material name is required.");
      return;
    }
    if (!trimmedCat) {
      setInlineMatError("Material category is required.");
      return;
    }
    setCreatingInlineMat(true);
    try {
      const created = await onCreateSupplyInput({
        name: trimmedName,
        category: trimmedCat,
        unit: inlineMatUnit,
        ...(target === "edit-route" && inlineMatProductId ? { productId: inlineMatProductId } : {}),
      });
      if (!created) {
        setInlineMatError("Could not create material. Please try again.");
        return;
      }
      if (target === "add-route") {
        setRouteInputId(created.inputId);
        setRouteCategory(created.category);
        setRouteUnit(created.unit);
      } else {
        setLaneInputId(created.inputId);
        setLaneMaterialCategory(created.category);
      }
      setInlineMatName("");
      setInlineMatCategory("");
      setInlineMatTarget(null);
    } finally {
      setCreatingInlineMat(false);
    }
  };

  const handleSaveLaneDetails = async (e: FormEvent) => {
    e.preventDefault();
    if (!expandedLane) return;
    setLaneSaveNotice(null);
    const parsedLead = laneLeadTime.trim() ? Number(laneLeadTime) : null;
    const parsedDist = laneDistance.trim() ? Number(laneDistance) : null;
    const parsedSafety = laneSafetyStock.trim() ? Number(laneSafetyStock) : null;
    const parsedDefect = laneDefectRate.trim() ? Number(laneDefectRate) : null;
    const linkedInput = laneInputId ? inputsById.get(laneInputId) : undefined;
    const nextCategory =
      laneMaterialCategory.trim() ||
      linkedInput?.category ||
      expandedLane.materialCategory;

    const ok = await onUpdateLane(expandedLane.laneId, {
      inputId: laneInputId || null,
      productId: laneProductId || null,
      materialCategory: nextCategory,
      transportMode: laneTransport,
      leadTimeDays:
        parsedLead !== null && Number.isFinite(parsedLead) && parsedLead >= 0
          ? Math.round(parsedLead)
          : null,
      distanceKm:
        parsedDist !== null && Number.isFinite(parsedDist) && parsedDist >= 0
          ? parsedDist
          : null,
      riskStatus: laneRisk,
      riskReason: laneRiskReason.trim() || null,
      safetyStockDays:
        parsedSafety !== null && Number.isFinite(parsedSafety) && parsedSafety >= 0
          ? parsedSafety
          : null,
      defectRatePct:
        parsedDefect !== null && Number.isFinite(parsedDefect) && parsedDefect >= 0
          ? parsedDefect
          : null,
    });
    if (ok) {
      setLaneSaveNotice("Route attributes saved.");
    }
  };

  const handleSaveSplitGroup = async (
    groupKey: string,
    groupLanes: readonly SupplyLane[],
  ) => {
    const total = groupLanes.reduce(
      (sum, l) => sum + (Number(splitDrafts[l.laneId]) || 0),
      0,
    );
    if (Math.abs(total - 100) > 0.01) return;

    setSplitSavingKey(groupKey);
    setSplitNotice(null);
    const ok = await onApplyAllocationSplits(
      groupLanes.map((lane) => ({
        laneId: lane.laneId,
        allocationSplitPct: Number(splitDrafts[lane.laneId]) || 0,
      })),
    );
    setSplitSavingKey(null);
    if (ok) {
      setSplitNotice("Destination allocation split updated to 100%.");
    }
  };

  const handleCreateRoute = async (e: FormEvent) => {
    e.preventDefault();
    setRouteError(null);
    if (!routeTargetId) {
      setRouteError("Select a connected facility.");
      return;
    }
    const linkedInput = routeInputId ? inputsById.get(routeInputId) : undefined;
    const linkedProduct = routeProductId
      ? productsById.get(routeProductId)
      : undefined;
    const fromFacilityId = isInboundRouteForm
      ? routeTargetId
      : facility.facilityId;
    const toFacilityId = isInboundRouteForm
      ? facility.facilityId
      : routeTargetId;
    const targetFac = facilitiesById.get(routeTargetId);
    const fromFac = isInboundRouteForm ? targetFac : facility;
    const toFac = isInboundRouteForm ? facility : targetFac;
    const direction = resolveLaneDirection({}, fromFac, toFac);

    const category =
      routeCategory.trim() ||
      linkedInput?.category ||
      (linkedProduct ? `${linkedProduct.name} Delivery` : "") ||
      (direction === "DOWNSTREAM" ? "Finished Goods Delivery" : "General Materials");

    const parsedVol = routeVolume.trim() ? Number(routeVolume) : null;
    if (parsedVol !== null && (!Number.isFinite(parsedVol) || parsedVol < 0)) {
      setRouteError("Annual volume must be a non-negative number.");
      return;
    }
    const parsedSpend = routeSpend.trim() ? Number(routeSpend) : null;
    if (
      parsedSpend !== null &&
      (!Number.isFinite(parsedSpend) || parsedSpend < 0)
    ) {
      setRouteError("Annual spend must be a non-negative number.");
      return;
    }
    const parsedLead = routeLeadTime.trim() ? Number(routeLeadTime) : null;
    if (parsedLead !== null && (!Number.isFinite(parsedLead) || parsedLead < 0)) {
      setRouteError("Lead time must be a non-negative integer.");
      return;
    }

    const ok = await onCreateLane({
      fromFacilityId,
      toFacilityId,
      direction,
      inputId: direction === "DOWNSTREAM" ? null : routeInputId || null,
      productId: direction === "DOWNSTREAM" ? routeProductId || null : null,
      materialCategory: category,
      transportMode: routeMode,
      volumeSharePct: 100,
      annualVolume: parsedVol,
      volumeUnit: routeUnit,
      annualSpendEur: parsedSpend,
      leadTimeDays: parsedLead !== null ? Math.round(parsedLead) : null,
      riskStatus: "GREEN",
    });

    // Preserve entered fields if save fails (#47B)
    if (ok) {
      setRouteTargetId("");
      setRouteInputId("");
      setRouteProductId("");
      setRouteCategory("");
      setRouteLeadTime("");
      setRouteVolume("");
      setRouteSpend("");
      setAddingRoute(false);
    }
  };

  const handleSendInvite = async (e: FormEvent) => {
    e.preventDefault();
    setGeneratedInviteLink(null);
    setCopiedInviteLink(false);
    if (!inviteEmail.trim()) return;
    const result = await onCreateInvite({
      targetFacilityId: facility.facilityId,
      inviteeEmail: inviteEmail.trim(),
    });
    if (result) {
      setInviteEmail("");
      setGeneratedInviteLink(result.inviteLink);
    }
  };

  const pendingInvite = invitations.find(
    (inv) =>
      inv.targetFacilityId === facility.facilityId && inv.status === "PENDING",
  );

  const derivedByLaneId = useMemo(() => {
    const map = new Map(
      (analytics?.financialRisk?.laneCommercials ?? []).map((item) => [
        item.laneId,
        item,
      ]),
    );
    return map;
  }, [analytics]);

  const roleBadgeClass =
    role === "OWN"
      ? "bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 border-[#B3DFD0] dark:border-emerald-500/35"
      : role === "CLIENT"
        ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/35"
        : "bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-500/35";

  return (
    <aside
      aria-label={`Inspector for ${facility.name}`}
      data-testid="node-inspector-drawer"
      className={`w-full max-w-[360px] 2xl:max-w-[420px] shrink-0 border-l border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col h-full overflow-hidden shadow-2xl ${
        overlayBelowWide
          ? "max-xl:absolute max-xl:inset-y-0 max-xl:right-0 max-xl:z-30 max-xl:shadow-[-12px_0_32px_rgba(0,0,0,0.55)]"
          : ""
      }`}
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-[#E2E5E1] dark:border-slate-800 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${roleBadgeClass}`}
            >
              {role === "OWN" ? "Own Facility" : role}
            </span>
            <span className="text-[10px] font-mono text-[#59656C] dark:text-slate-400">
              {facility.countryCode} · {facility.kind}
            </span>
            {facility.isPartnerVerified && (
              <span className="inline-flex items-center gap-1 text-[10px] text-[#046C4E] dark:text-emerald-300 bg-[#E6F4EF] dark:bg-emerald-500/10 border border-[#B3DFD0] dark:border-emerald-500/30 px-1.5 py-0.5 rounded">
                <CheckCircle2 className="h-3 w-3" />
                Verified
              </span>
            )}
          </div>
          <h2 className="text-sm font-bold text-[#11181C] dark:text-white truncate mt-1">
            {facility.name}
          </h2>
          {facility.sector && (
            <p className="text-[11px] text-[#59656C] dark:text-slate-400 truncate">
              {facility.sector}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="Close inspector"
          onClick={onClose}
          className="p-1.5 rounded-lg text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-white hover:bg-[#ECEEEB] dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Quick Action Bar */}
      <div className="px-4 py-2 border-b border-[#E2E5E1] dark:border-slate-800/80 flex items-center gap-2 flex-wrap bg-white dark:bg-slate-900/40">
        <button
          type="button"
          onClick={() => onViewOnMap(facility.facilityId)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-2.5 py-1 text-[11px] text-[#11181C] dark:text-slate-200 cursor-pointer"
        >
          <Compass className="h-3.5 w-3.5 text-[#046C4E] dark:text-emerald-400" />
          Focus on Map
        </button>
        <button
          type="button"
          onClick={() => setEditingNode((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-2.5 py-1 text-[11px] text-[#11181C] dark:text-slate-200 cursor-pointer"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-sky-800 dark:text-sky-400" />
          {editingNode ? "Cancel Edit" : "Edit Details"}
        </button>
        {role === "SUPPLIER" && (
          <button
            type="button"
            data-testid="see-alternatives-btn"
            onClick={() =>
              onOpenFacilityAlternatives
                ? onOpenFacilityAlternatives(facility.facilityId, facility.name)
                : onOpenDirectory(facility.sector ?? undefined)
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 dark:border-sky-500/35 bg-sky-50 dark:bg-sky-500/10 hover:bg-sky-100 dark:hover:bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-800 dark:text-sky-200 cursor-pointer"
          >
            <Search className="h-3.5 w-3.5" />
            {alternativesError
              ? "See alternatives"
              : alternativesCount !== null
                ? `See alternatives (${alternativesCount})`
                : "See alternatives (...)"}
          </button>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        <datalist id="kulgo-inspector-material-categories">
          {SUGGESTED_MATERIAL_CATEGORIES.map((cat) => (
            <option key={cat} value={cat} />
          ))}
        </datalist>

        {/* Edit Facility Form */}
        {editingNode && (
          <form
            onSubmit={(e) => void handleSaveNode(e)}
            className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 space-y-2.5"
          >
            <div className="text-xs font-semibold text-[#11181C] dark:text-slate-200">
              Edit Node Profile
            </div>
            {nodeError && (
              <div className="text-[11px] text-[#B42318] dark:text-red-300 bg-[#FDF2F2] dark:bg-red-500/10 border border-[#F6C8C4] dark:border-red-500/30 rounded px-2 py-1">
                {nodeError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                aria-label="Edit facility name"
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                className="col-span-2 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              />
              <CountrySelect
                ariaLabel="Edit country code"
                value={nodeCountry}
                onChange={setNodeCountry}
                required
                className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              />
              <select
                aria-label="Edit facility role"
                value={nodeRole}
                onChange={(e) =>
                  setNodeRole(e.target.value as FacilityRelationshipRole)
                }
                className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              >
                <option value="SUPPLIER">Supplier</option>
                <option value="OWN">Own Facility</option>
                <option value="CLIENT">Client</option>
              </select>
              <select
                aria-label="Edit facility kind"
                value={nodeKind}
                onChange={(e) => setNodeKind(e.target.value as FacilityKind)}
                className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              >
                {FACILITY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Edit sector"
                value={nodeSector}
                onChange={(e) => setNodeSector(e.target.value)}
                placeholder="Sector (optional)"
                className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await onDeleteFacility(facility.facilityId);
                  if (ok) onClose();
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#F6C8C4] dark:border-red-500/35 bg-[#FDF2F2] dark:bg-red-500/10 hover:bg-[#FCE8E6] dark:hover:bg-red-500/20 px-2.5 py-1 text-[11px] text-[#B42318] dark:text-red-300 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                Delete Node
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-3 py-1 text-xs font-semibold text-white dark:text-slate-950 cursor-pointer disabled:opacity-50"
              >
                Save Node
              </button>
            </div>
          </form>
        )}

        {/* Interactive Destination Allocation Split Bars (e.g., 70/30 Multi-Warehouse) */}
        {splitGroups.length > 0 && (
          <section
            data-testid="allocation-splits-section"
            className="rounded-xl border border-[#B3DFD0] dark:border-emerald-500/30 bg-white dark:bg-slate-900/70 p-3 space-y-3"
          >
            <div>
              <h3 className="text-xs font-semibold text-[#046C4E] dark:text-emerald-300">
                Destination Allocation Splits
              </h3>
              <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                Distribute shipments across destinations. Splits must total 100%.
              </p>
            </div>
            {splitNotice && (
              <div className="text-[11px] text-[#046C4E] dark:text-emerald-300 bg-[#E6F4EF] dark:bg-emerald-500/10 border border-[#B3DFD0] dark:border-emerald-500/30 rounded px-2 py-1">
                {splitNotice}
              </div>
            )}
            {splitGroups.map((group) => {
              const totalPct = group.lanes.reduce(
                (sum, l) => sum + (Number(splitDrafts[l.laneId]) || 0),
                0,
              );
              const isValid = Math.abs(totalPct - 100) <= 0.01;
              const previewPool = allocationPreviewPool(group.lanes, derivedByLaneId, splitDrafts);

              return (
                <div
                  key={group.key}
                  className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/80 p-2.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#11181C] dark:text-slate-200 truncate">
                      {group.label}
                    </span>
                    <span
                      data-testid="split-total-badge"
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                        isValid
                          ? "bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300"
                          : "bg-[#FDF2F2] dark:bg-red-500/15 text-[#B42318] dark:text-red-300"
                      }`}
                    >
                      Total: {Math.round(totalPct)}%
                    </span>
                  </div>

                  {/* Visual stacked bar */}
                  <div className="h-2.5 w-full rounded-full bg-[#ECEEEB] dark:bg-slate-800 overflow-hidden flex">
                    {group.lanes.map((lane, idx) => {
                      const pct = Math.max(
                        0,
                        Math.min(100, Number(splitDrafts[lane.laneId]) || 0),
                      );
                      return (
                        <div
                          key={lane.laneId}
                          style={{ width: `${pct}%` }}
                          className={`${SPLIT_BAR_COLORS[idx % SPLIT_BAR_COLORS.length]} transition-all`}
                        />
                      );
                    })}
                  </div>

                  {/* Per-destination split inputs */}
                  <div className="space-y-1.5">
                    {group.lanes.map((lane, idx) => {
                      const dest = facilitiesById.get(lane.toFacilityId);
                      const pct = Number(splitDrafts[lane.laneId]) || 0;
                      const derivedVol = allocationPreviewVolume(previewPool, pct, lane.volumeUnit, lane.laneId);
                      return (
                        <div
                          key={lane.laneId}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${SPLIT_BAR_COLORS[idx % SPLIT_BAR_COLORS.length]}`}
                            />
                            <span className="text-[#11181C] dark:text-slate-200 truncate">
                              {dest?.name ?? "Destination"}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {derivedVol && (
                              <span className="text-[10px] font-mono text-[#59656C] dark:text-slate-400">
                                {derivedVol} {lane.volumeUnit}
                              </span>
                            )}
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={1}
                              aria-label={`Split percentage for ${dest?.name ?? lane.laneId}`}
                              value={splitDrafts[lane.laneId] ?? 0}
                              onChange={(e) =>
                                setSplitDrafts((prev) => ({
                                  ...prev,
                                  [lane.laneId]: Number(e.target.value),
                                }))
                              }
                              className="w-14 rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-right font-mono text-xs text-[#11181C] dark:text-white"
                            />
                            <span className="text-[#59656C] dark:text-slate-400">%</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    {!isValid ? (
                      <span className="text-[10px] text-[#B42318] dark:text-red-300">
                        Adjust values to sum to 100%.
                      </span>
                    ) : (
                      <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                        Auto-updates per-lane derived volumes.
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={!isValid || busy || splitSavingKey === group.key}
                      onClick={() => void handleSaveSplitGroup(group.key, group.lanes)}
                      className="rounded-md bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 disabled:opacity-40 px-2.5 py-1 text-[11px] font-semibold text-white dark:text-slate-950 cursor-pointer"
                    >
                      {splitSavingKey === group.key ? "Saving..." : "Save Split"}
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* Connected Routes & Commercial Contracts */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#11181C] dark:text-slate-200">
              Connected Routes ({connectedLanes.length})
            </h3>
            <button
              type="button"
              data-testid="add-route-btn"
              onClick={() => setAddingRoute((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md border border-[#B3DFD0] dark:border-emerald-500/40 bg-[#E6F4EF] dark:bg-emerald-500/10 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/20 px-2 py-1 text-[11px] font-medium text-[#046C4E] dark:text-emerald-300 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              Add Route
            </button>
          </div>

          {/* Add Route Form (preserves draft on failure #47B) */}
          {addingRoute && (
            <form
              onSubmit={(e) => void handleCreateRoute(e)}
              className="rounded-xl border border-[#B3DFD0] dark:border-emerald-500/35 bg-white dark:bg-slate-900/90 p-3 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-semibold text-[#046C4E] dark:text-emerald-300 text-[11px]">
                  {role === "CLIENT"
                    ? "Link Supplying Own Facility"
                    : role === "OWN" && ownRouteDirection === "inbound"
                      ? "Add Inbound Route (from Supplier)"
                      : "Add Outgoing Route"}
                </div>
                {role === "OWN" && (
                  <div
                    role="group"
                    aria-label="Route direction"
                    data-testid="route-direction-toggle"
                    className="inline-flex rounded-md border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 p-0.5 text-[10px]"
                  >
                    <button
                      type="button"
                      data-testid="route-dir-inbound"
                      aria-pressed={ownRouteDirection === "inbound"}
                      onClick={() => {
                        setOwnRouteDirection("inbound");
                        setRouteTargetId("");
                        setRouteProductId("");
                      }}
                      className={`px-2 py-0.5 rounded font-medium transition cursor-pointer ${
                        ownRouteDirection === "inbound"
                          ? "bg-[#E6F4EF] dark:bg-emerald-500/20 text-[#046C4E] dark:text-emerald-200"
                          : "text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200"
                      }`}
                    >
                      Inbound
                    </button>
                    <button
                      type="button"
                      data-testid="route-dir-outbound"
                      aria-pressed={ownRouteDirection === "outbound"}
                      onClick={() => {
                        setOwnRouteDirection("outbound");
                        setRouteTargetId("");
                      }}
                      className={`px-2 py-0.5 rounded font-medium transition cursor-pointer ${
                        ownRouteDirection === "outbound"
                          ? "bg-[#E6F4EF] dark:bg-emerald-500/20 text-[#046C4E] dark:text-emerald-200"
                          : "text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200"
                      }`}
                    >
                      Outbound
                    </button>
                  </div>
                )}
              </div>
              {routeError && (
                <div className="text-[11px] text-[#B42318] dark:text-red-300 bg-[#FDF2F2] dark:bg-red-500/10 border border-[#F6C8C4] dark:border-red-500/30 rounded px-2 py-1">
                  {routeError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Route connected facility"
                  value={routeTargetId}
                  onChange={(e) => setRouteTargetId(e.target.value)}
                  className="col-span-2 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                >
                  <option value="">
                    {role === "CLIENT"
                      ? "Select supplying warehouse/plant..."
                      : role === "OWN" && ownRouteDirection === "inbound"
                        ? "Select upstream supplier or own site..."
                        : "Select destination facility..."}
                  </option>
                  {routeDestinationCandidates.map((cand) => (
                    <option key={cand.facilityId} value={cand.facilityId}>
                      {cand.name} ({cand.countryCode})
                    </option>
                  ))}
                </select>
                {(role === "CLIENT" ||
                  (role === "OWN" && ownRouteDirection === "outbound")) &&
                  products.length > 0 && (
                    <select
                      aria-label="Route finished product"
                      data-testid="add-route-product-select"
                      value={routeProductId}
                      onChange={(e) => {
                        setRouteProductId(e.target.value);
                        const prod = productsById.get(e.target.value);
                        if (prod && !routeCategory.trim()) {
                          setRouteCategory(`${prod.name} Delivery`);
                        }
                      }}
                      className="col-span-2 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                    >
                      <option value="">Finished Product / SKU (optional)</option>
                      {products.map((p) => (
                        <option key={p.productId} value={p.productId}>
                          {p.name}
                          {p.sku ? ` (${p.sku})` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                {(role === "SUPPLIER" ||
                  (role === "OWN" && ownRouteDirection === "inbound")) && (
                  <div className="col-span-2 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Route material input"
                        data-testid="add-route-material-select"
                        value={routeInputId}
                        onChange={(e) => {
                          setRouteInputId(e.target.value);
                          const inp = inputsById.get(e.target.value);
                          if (inp) setRouteCategory(inp.category);
                        }}
                        className="flex-1 min-w-0 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                      >
                        <option value="">Material / Input (optional)</option>
                        {inputs.map((inp) => (
                          <option key={inp.inputId} value={inp.inputId}>
                            {inp.name} — {inp.category}
                          </option>
                        ))}
                      </select>
                      {onCreateSupplyInput && (
                        <button
                          type="button"
                          data-testid="inline-new-material-btn"
                          onClick={() => {
                            setInlineMatError(null);
                            setInlineMatUnit(routeUnit);
                            setInlineMatTarget((prev) =>
                              prev === "add-route" ? null : "add-route",
                            );
                          }}
                          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-sky-200 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/10 hover:bg-sky-100 dark:hover:bg-sky-500/20 px-2 py-1.5 text-[11px] font-medium text-sky-800 dark:text-sky-200 cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                          New
                        </button>
                      )}
                    </div>

                    {inlineMatTarget === "add-route" && onCreateSupplyInput && (
                      <div
                        data-testid="inline-material-creator"
                        className="rounded-lg border border-sky-200 dark:border-sky-500/35 bg-[#F9FAF8] dark:bg-slate-950/95 p-2.5 space-y-2"
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-800 dark:text-sky-300">
                          Create &amp; Link New Material
                        </div>
                        {inlineMatError && (
                          <div
                            role="alert"
                            className="text-[11px] text-[#B42318] dark:text-red-300 bg-[#FDF2F2] dark:bg-red-500/10 border border-[#F6C8C4] dark:border-red-500/30 rounded px-2 py-1"
                          >
                            {inlineMatError}
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            aria-label="Inline new material name"
                            value={inlineMatName}
                            onChange={(e) => setInlineMatName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleCreateInlineMaterial("add-route");
                              }
                            }}
                            placeholder="Material name *"
                            className="col-span-2 rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                          />
                          <input
                            type="text"
                            list="kulgo-inspector-material-categories"
                            aria-label="Inline new material category"
                            value={inlineMatCategory}
                            onChange={(e) =>
                              setInlineMatCategory(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleCreateInlineMaterial("add-route");
                              }
                            }}
                            placeholder="Category * (e.g., Metals)"
                            className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                          />
                          <select
                            aria-label="Inline new material unit"
                            value={inlineMatUnit}
                            onChange={(e) =>
                              setInlineMatUnit(e.target.value as VolumeUnit)
                            }
                            className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                          >
                            {VOLUME_UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setInlineMatTarget(null);
                              setInlineMatError(null);
                            }}
                            className="rounded border border-[#C7CDC5] dark:border-slate-700 px-2 py-0.5 text-[10px] text-[#2C363C] dark:text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            data-testid="inline-create-material-submit"
                            disabled={creatingInlineMat || busy}
                            onClick={() =>
                              void handleCreateInlineMaterial("add-route")
                            }
                            className="rounded bg-sky-700 hover:bg-sky-800 dark:bg-sky-500 dark:hover:bg-sky-400 px-2.5 py-0.5 text-[10px] font-semibold text-white cursor-pointer disabled:opacity-50"
                          >
                            {creatingInlineMat
                              ? "Creating..."
                              : "Create & Select"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <input
                  type="text"
                  list="kulgo-inspector-material-categories"
                  aria-label="Route material category"
                  value={routeCategory}
                  onChange={(e) => setRouteCategory(e.target.value)}
                  placeholder="Material / product category"
                  className="col-span-2 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                />
                <select
                  aria-label="Route transport mode"
                  value={routeMode}
                  onChange={(e) => setRouteMode(e.target.value as TransportMode)}
                  className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                >
                  {TRANSPORT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  aria-label="Route lead time days"
                  value={routeLeadTime}
                  onChange={(e) => setRouteLeadTime(e.target.value)}
                  placeholder="Lead time (days)"
                  className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                />
                <input
                  type="number"
                  step="any"
                  min={0}
                  aria-label="Route annual volume"
                  value={routeVolume}
                  onChange={(e) => setRouteVolume(e.target.value)}
                  placeholder="Annual volume (optional)"
                  className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                />
                <select
                  aria-label="Route volume unit"
                  value={routeUnit}
                  onChange={(e) => setRouteUnit(e.target.value as VolumeUnit)}
                  className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                >
                  {VOLUME_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  min={0}
                  aria-label="Route annual spend EUR"
                  value={routeSpend}
                  onChange={(e) => setRouteSpend(e.target.value)}
                  placeholder="Annual spend € (optional)"
                  className="col-span-2 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddingRoute(false)}
                  className="rounded-md border border-[#C7CDC5] dark:border-slate-700 px-2.5 py-1 text-[11px] text-[#2C363C] dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-3 py-1 text-[11px] font-semibold text-white dark:text-slate-950 cursor-pointer disabled:opacity-50"
                >
                  Save Route
                </button>
              </div>
            </form>
          )}

          {connectedLanes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E2E5E1] dark:border-slate-800 p-4 text-center text-xs text-[#59656C] dark:text-slate-400">
              No routes connected yet. Click <strong>Add Route</strong> to link
              this facility to your network.
            </div>
          ) : (
            <div className="space-y-2">
              {connectedLanes.map((lane) => {
                const isExpanded = lane.laneId === expandedLaneId;
                const fromFac = facilitiesById.get(lane.fromFacilityId);
                const toFac = facilitiesById.get(lane.toFacilityId);
                const linkedInput = lane.inputId
                  ? inputsById.get(lane.inputId)
                  : undefined;
                const linkedProduct = lane.productId
                  ? productsById.get(lane.productId)
                  : undefined;
                const laneDir = resolveLaneDirection(lane, fromFac, toFac);
                const derived = derivedByLaneId.get(lane.laneId);
                const riskDot =
                  lane.riskStatus === "RED"
                    ? "bg-red-500"
                    : lane.riskStatus === "YELLOW"
                      ? "bg-amber-400"
                      : "bg-emerald-400";

                return (
                  <div
                    key={lane.laneId}
                    className={`rounded-xl border transition ${
                      isExpanded
                        ? "border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900/90"
                        : "border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/40 hover:border-[#C7CDC5] dark:hover:border-slate-700"
                    }`}
                  >
                    <button
                      type="button"
                      ref={lane.laneId === initialLaneId ? initialLaneButtonRef : undefined}
                      aria-expanded={isExpanded}
                      aria-label={`Toggle route ${fromFac?.name ?? "Origin"} to ${toFac?.name ?? "Destination"}`}
                      onClick={() =>
                        setExpandedLaneId(isExpanded ? null : lane.laneId)
                      }
                      className="w-full p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-[#11181C] dark:text-white">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${riskDot}`} />
                          <span className="truncate">
                            {fromFac?.name ?? "Origin"}
                          </span>
                          <ArrowRight className="h-3 w-3 text-[#59656C] dark:text-slate-500 shrink-0" />
                          <span className="truncate">
                            {toFac?.name ?? "Destination"}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#59656C] dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span>{linkedInput?.name ?? lane.materialCategory}</span>
                          {linkedProduct && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 text-[10px] font-medium">
                              SKU: {linkedProduct.name}
                            </span>
                          )}
                          <span>· {lane.transportMode}</span>
                          {lane.allocationSplitPct != null && (
                            <span className="text-[#046C4E] dark:text-emerald-300 font-mono">
                              {lane.allocationSplitPct}% split
                            </span>
                          )}
                          {lane.annualVolume != null && (
                            <span className="font-mono">
                              {lane.annualVolume} {lane.volumeUnit}
                            </span>
                          )}
                        </div>
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-[#59656C] dark:text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-[#59656C] dark:text-slate-400 shrink-0" />
                      )}
                    </button>

                    {isExpanded && (
                      <div className="px-3 pb-3 pt-1 border-t border-[#E2E5E1] dark:border-slate-800/80 space-y-3">
                        {/* Physical & Operational Attributes */}
                        <form
                          onSubmit={(e) => void handleSaveLaneDetails(e)}
                          className="space-y-2 text-xs"
                        >
                          {/* Linked Finished Product / SKU on Outbound Lanes (#105) */}
                          {laneDir === "DOWNSTREAM" && products.length > 0 && (
                            <div className="space-y-1">
                              <label
                                htmlFor={`edit-route-product-${lane.laneId}`}
                                className="block text-[10px] text-[#59656C] dark:text-slate-400"
                              >
                                Linked Finished Product / SKU (for disruption exposure)
                              </label>
                              <select
                                id={`edit-route-product-${lane.laneId}`}
                                aria-label="Edit route finished product"
                                data-testid="edit-route-product-select"
                                value={laneProductId}
                                onChange={(e) => setLaneProductId(e.target.value)}
                                className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-1.5 py-1 text-xs text-[#11181C] dark:text-white"
                              >
                                <option value="">Not linked to a product</option>
                                {products.map((p) => (
                                  <option key={p.productId} value={p.productId}>
                                    {p.name}
                                    {p.sku ? ` (${p.sku})` : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          {/* Material / Input Assignment (Issue #87) */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                Material / Input
                              </span>
                              {onCreateSupplyInput && (
                                <button
                                  type="button"
                                  data-testid="edit-route-new-material-btn"
                                  onClick={() => {
                                    setInlineMatError(null);
                                    setInlineMatUnit(lane.volumeUnit);
                                    setInlineMatProductId("");
                                    setInlineMatTarget((prev) =>
                                      prev === "edit-route"
                                        ? null
                                        : "edit-route",
                                    );
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[10px] text-sky-800 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 cursor-pointer"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                  New Material
                                </button>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <select
                                aria-label="Edit route material"
                                data-testid="edit-route-material-select"
                                value={laneInputId}
                                onChange={(e) => {
                                  const nextId = e.target.value;
                                  setLaneInputId(nextId);
                                  const inp = nextId
                                    ? inputsById.get(nextId)
                                    : undefined;
                                  if (inp) {
                                    setLaneMaterialCategory(inp.category);
                                  }
                                }}
                                className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-1.5 py-1 text-xs text-[#11181C] dark:text-white"
                              >
                                <option value="">
                                  Unlinked (category only)
                                </option>
                                {inputs.map((inp) => (
                                  <option key={inp.inputId} value={inp.inputId}>
                                    {inp.name} ({inp.category})
                                    {laneDir !== "DOWNSTREAM" && inp.productId && productsById.has(inp.productId)
                                      ? ` · ${productsById.get(inp.productId)?.name}`
                                      : ""}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                list="kulgo-inspector-material-categories"
                                aria-label="Edit route material category"
                                data-testid="edit-route-category-input"
                                value={laneMaterialCategory}
                                onChange={(e) =>
                                  setLaneMaterialCategory(e.target.value)
                                }
                                placeholder="Category *"
                                className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                              />
                            </div>

                            {laneDir !== "DOWNSTREAM" && (
                              <p className="text-[10px] text-[#59656C] dark:text-slate-400">
                                {products.length === 0
                                  ? "Add a finished product in Hub → Products to set up BOM links."
                                  : "For buyer exposure, select a material linked to the finished product and save the route."}
                              </p>
                            )}
                            {laneDir !== "DOWNSTREAM" && linkedInput && laneInputId === linkedInput.inputId &&
                              (!linkedInput.productId || !productsById.has(linkedInput.productId)) &&
                              products.length > 0 && onLinkMaterialToProduct && (
                              <div className="space-y-1">
                                <p className="text-[10px]">Link this material to a finished product. This applies to every route using the material.</p>
                                <div className="flex flex-wrap gap-1">
                                  <select
                                    aria-label="BOM product for existing material"
                                    value={materialBomProductId}
                                    onChange={(e) => setMaterialBomProductId(e.target.value)}
                                    className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-1.5 py-1"
                                  >
                                    <option value="">Select finished product</option>
                                    {products.map((product) => (
                                      <option key={product.productId} value={product.productId}>{product.name}</option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={busy || !materialBomProductId}
                                    onClick={() => void onLinkMaterialToProduct(linkedInput.inputId, materialBomProductId)}
                                    className="rounded border border-[#C7CDC5] dark:border-slate-700 px-2 py-1 disabled:opacity-50 cursor-pointer"
                                  >
                                    Save BOM product
                                  </button>
                                </div>
                              </div>
                            )}

                            {inlineMatTarget === "edit-route" &&
                              onCreateSupplyInput && (
                                <div
                                  data-testid="edit-route-inline-material-creator"
                                  className="rounded-lg border border-sky-200 dark:border-sky-500/35 bg-[#F9FAF8] dark:bg-slate-950/95 p-2 space-y-1.5"
                                >
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-800 dark:text-sky-300">
                                    Create &amp; Assign Material
                                  </div>
                                  {inlineMatError && (
                                    <div
                                      role="alert"
                                      className="text-[10px] text-[#B42318] dark:text-red-300 bg-[#FDF2F2] dark:bg-red-500/10 border border-[#F6C8C4] dark:border-red-500/30 rounded px-2 py-1"
                                    >
                                      {inlineMatError}
                                    </div>
                                  )}
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <input
                                      type="text"
                                      aria-label="Inline new material name"
                                      value={inlineMatName}
                                      onChange={(e) =>
                                        setInlineMatName(e.target.value)
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          void handleCreateInlineMaterial(
                                            "edit-route",
                                          );
                                        }
                                      }}
                                      placeholder="Material name *"
                                      className="col-span-2 rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                                    />
                                    <input
                                      type="text"
                                      list="kulgo-inspector-material-categories"
                                      aria-label="Inline new material category"
                                      value={inlineMatCategory}
                                      onChange={(e) =>
                                        setInlineMatCategory(e.target.value)
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          void handleCreateInlineMaterial(
                                            "edit-route",
                                          );
                                        }
                                      }}
                                      placeholder="Category *"
                                      className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                                    />
                                    <select
                                      aria-label="Inline new material unit"
                                      value={inlineMatUnit}
                                      onChange={(e) =>
                                        setInlineMatUnit(
                                          e.target.value as VolumeUnit,
                                        )
                                      }
                                      className="rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                                    >
                                      {VOLUME_UNITS.map((u) => (
                                        <option key={u} value={u}>
                                          {u}
                                        </option>
                                      ))}
                                    </select>
                                    {laneDir !== "DOWNSTREAM" && products.length > 0 && (
                                      <select
                                        aria-label="New material BOM product"
                                        value={inlineMatProductId}
                                        onChange={(e) => setInlineMatProductId(e.target.value)}
                                        className="col-span-2 rounded border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                                      >
                                        <option value="">BOM product (optional)</option>
                                        {products.map((product) => (
                                          <option key={product.productId} value={product.productId}>{product.name}</option>
                                        ))}
                                      </select>
                                    )}
                                  </div>
                                  <div className="flex justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInlineMatTarget(null);
                                        setInlineMatError(null);
                                      }}
                                      className="rounded border border-[#C7CDC5] dark:border-slate-700 px-2 py-0.5 text-[10px] text-[#2C363C] dark:text-slate-300 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      data-testid="edit-route-create-material-submit"
                                      disabled={creatingInlineMat || busy}
                                      onClick={() =>
                                        void handleCreateInlineMaterial(
                                          "edit-route",
                                        )
                                      }
                                      className="rounded bg-sky-700 hover:bg-sky-800 dark:bg-sky-500 dark:hover:bg-sky-400 px-2.5 py-0.5 text-[10px] font-semibold text-white cursor-pointer disabled:opacity-50"
                                    >
                                      {creatingInlineMat
                                        ? "Creating..."
                                        : "Create & Select"}
                                    </button>
                                  </div>
                                </div>
                              )}
                          </div>

                          <div className="grid grid-cols-3 gap-2">
                            <label className="space-y-1">
                              <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                Mode
                              </span>
                              <select
                                value={laneTransport}
                                onChange={(e) =>
                                  setLaneTransport(
                                    e.target.value as TransportMode,
                                  )
                                }
                                className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-1.5 py-1 text-xs text-[#11181C] dark:text-white"
                              >
                                {TRANSPORT_MODES.map((m) => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                Lead (d)
                              </span>
                              <input
                                type="number"
                                min={0}
                                value={laneLeadTime}
                                onChange={(e) => setLaneLeadTime(e.target.value)}
                                className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                Dist (km)
                              </span>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={laneDistance}
                                onChange={(e) => setLaneDistance(e.target.value)}
                                className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                              />
                            </label>
                          </div>

                          <div className="grid grid-cols-3 gap-2">
                            <label className="space-y-1">
                              <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                Risk
                              </span>
                              <select
                                value={laneRisk}
                                onChange={(e) =>
                                  setLaneRisk(e.target.value as RiskStatus)
                                }
                                className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-1.5 py-1 text-xs text-[#11181C] dark:text-white"
                              >
                                <option value="GREEN">GREEN</option>
                                <option value="YELLOW">AMBER</option>
                                <option value="RED">RED</option>
                              </select>
                            </label>
                            <label className="col-span-2 space-y-1">
                              <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                Risk Reason
                              </span>
                              <input
                                type="text"
                                value={laneRiskReason}
                                onChange={(e) => setLaneRiskReason(e.target.value)}
                                placeholder="Optional corridor note"
                                className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                              />
                            </label>
                          </div>

                          {/* Collapsible Operational Buffer Details (Level 2 progressive disclosure) */}
                          <button
                            type="button"
                            onClick={() => setShowAdvancedLane((v) => !v)}
                            className="text-[11px] text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {showAdvancedLane ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            Operational Buffer Details (Safety Stock, Defect %)
                          </button>
                          {showAdvancedLane && (
                            <div className="grid grid-cols-2 gap-2 pt-1">
                              <label className="space-y-1">
                                <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                  Safety Stock (days)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  value={laneSafetyStock}
                                  onChange={(e) =>
                                    setLaneSafetyStock(e.target.value)
                                  }
                                  className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                  Defect Rate (%)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={95}
                                  step="0.1"
                                  value={laneDefectRate}
                                  onChange={(e) =>
                                    setLaneDefectRate(e.target.value)
                                  }
                                  className="w-full rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                                />
                              </label>
                            </div>
                          )}

                          {laneSaveNotice && (
                            <div className="text-[11px] text-[#046C4E] dark:text-emerald-300">
                              {laneSaveNotice}
                            </div>
                          )}

                          <div className="flex items-center justify-between pt-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onDeleteLane(lane.laneId)}
                              className="inline-flex items-center gap-1 text-[11px] text-[#B42318] dark:text-red-400 hover:text-[#912018] dark:hover:text-red-300 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              Remove Route
                            </button>
                            <button
                              type="submit"
                              disabled={busy}
                              className="rounded-md bg-[#ECEEEB] dark:bg-slate-800 hover:bg-[#E2E5E1] dark:hover:bg-slate-700 border border-[#C7CDC5] dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-[#11181C] dark:text-white cursor-pointer"
                            >
                              Save Route
                            </button>
                          </div>
                        </form>

                        {/* Commercial Commitments (Contracts + Spot Top-Ups, #47A safe) */}
                        <LaneContractsDrawerSection
                          lane={lane}
                          contracts={contracts}
                          contractLines={contractLines}
                          derivedSummary={derived}
                          onChanged={onContractsChanged}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Supplier Partner Verification Invite (OWNER only) */}
        {role === "SUPPLIER" &&
          !facility.isPartnerVerified &&
          userRole === "OWNER" && (
            <section className="rounded-xl border border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900/50 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#11181C] dark:text-slate-200">
                <Mail className="h-3.5 w-3.5 text-[#046C4E] dark:text-emerald-400" />
                Verify Partner &amp; Unlock Tier-2 Risk
              </div>
              {pendingInvite ? (
                <p className="text-[11px] text-[#9A5B00] dark:text-amber-300">
                  Invitation pending for {pendingInvite.inviteeEmail}.
                </p>
              ) : (
                <form
                  onSubmit={(e) => void handleSendInvite(e)}
                  className="flex gap-2"
                >
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="supplier@company.com"
                    className="flex-1 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-[#E6F4EF] dark:bg-emerald-500/20 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/30 border border-[#B3DFD0] dark:border-emerald-500/40 px-2.5 py-1.5 text-xs font-medium text-[#046C4E] dark:text-emerald-200 cursor-pointer"
                  >
                    Invite
                  </button>
                </form>
              )}
              {generatedInviteLink && (
                <div
                  data-testid="partner-invite-link"
                  className="rounded-lg border border-[#B3DFD0] dark:border-emerald-500/35 bg-[#E6F4EF] dark:bg-emerald-500/10 p-2 space-y-1.5"
                >
                  <div className="text-[11px] font-medium text-[#046C4E] dark:text-emerald-200">
                    Share this invite link with your partner (no email is sent automatically):
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      aria-label="Shareable partner invitation link"
                      value={generatedInviteLink}
                      className="flex-1 rounded border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1 font-mono text-[10px] text-[#046C4E] dark:text-emerald-200"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(generatedInviteLink);
                        setCopiedInviteLink(true);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#B3DFD0] dark:border-emerald-500/40 bg-[#E6F4EF] dark:bg-emerald-500/20 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/30 px-2 py-1 text-[10px] font-semibold text-[#046C4E] dark:text-emerald-200 cursor-pointer shrink-0"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedInviteLink ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

        {/* Coordinates Footer */}
        <div className="text-[10px] font-mono text-[#59656C] dark:text-slate-500 flex items-center gap-1.5 pt-2 border-t border-[#E2E5E1] dark:border-slate-800/80">
          <MapPin className="h-3 w-3" />
          <span>
            {facility.lat.toFixed(4)}, {facility.lng.toFixed(4)} (
            {formatGraphNodeBadge(facility.locationPrecision)})
          </span>
        </div>
      </div>
    </aside>
  );
}
