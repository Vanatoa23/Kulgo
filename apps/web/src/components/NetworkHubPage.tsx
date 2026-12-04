import {
  resolveFacilityRole,
  resolveLaneDirection,
  type AnalyticsSummary,
  type Contract,
  type ContractLine,
  type CreateFacilityInput,
  type CreateInviteInput,
  type CreateInviteResponse,
  type CreateProductInput,
  type CreateRelationshipDeclarationInput,
  type CreateSupplyInputInput,
  type CreateSupplyLaneInput,
  type Facility,
  type FacilityKind,
  type FacilityRelationshipRole,
  type Invitation,
  type Product,
  type RelationshipDeclaration,
  type RiskStatus,
  type SupplyInput,
  type SupplyLane,
  type UpdateFacilityInput,
  type UpdateSupplyLaneInput,
  type UserRole,
} from "@kulgo/shared";
import {
  ArrowRight,
  Box,
  Building2,
  CheckCircle2,
  Database,
  Factory,
  Link2,
  Package,
  Plus,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CompanyDeclarationsSection,
  type DeclarationsLoadStatus,
} from "./CompanyDeclarationsSection.js";
import { CountrySelect } from "./CountrySelect.js";
import {
  NodeInspectorDrawer,
  SUGGESTED_MATERIAL_CATEGORIES,
} from "./NodeInspectorDrawer.js";

export interface NetworkHubPageProps {
  products: readonly Product[];
  inputs: readonly SupplyInput[];
  facilities: readonly Facility[];
  allFacilities?: readonly Facility[];
  lanes: readonly SupplyLane[];
  allLanes?: readonly SupplyLane[];
  openProductsPanelTrigger?: number;
  contracts: readonly Contract[];
  contractLines: readonly ContractLine[];
  invitations: readonly Invitation[];
  analytics: AnalyticsSummary | null;
  userRole: UserRole;
  busy: boolean;
  declarations: readonly RelationshipDeclaration[];
  declarationsLoadStatus: DeclarationsLoadStatus;
  declarationSaveError: string | null;
  onRetryDeclarations: () => void;
  onCreateDeclaration: (
    input: CreateRelationshipDeclarationInput,
  ) => Promise<boolean>;
  seedingDemo: boolean;
  selectedFacilityId: string | null;
  selectedLaneId: string | null;
  onSelectFacility: (facilityId: string | null) => void;
  onViewFacilityOnMap: (facilityId: string) => void;
  onOpenDirectory: (capability?: string) => void;
  onOpenFacilityAlternatives?: (facilityId: string, facilityName: string) => void;
  onOpenImportExport?: () => void;
  onSeedDemo: () => void;
  onCreateFacility: (input: CreateFacilityInput) => Promise<boolean>;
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
  onApplyAllocationSplits: (
    splits: ReadonlyArray<{ laneId: string; allocationSplitPct: number }>,
  ) => Promise<boolean>;
  onDeleteLane: (laneId: string) => Promise<boolean>;
  onCreateProduct: (input: CreateProductInput) => Promise<boolean>;
  onDeleteProduct?: (productId: string) => Promise<boolean>;
  onCreateSupplyInput: (
    input: CreateSupplyInputInput,
  ) => Promise<SupplyInput | null>;
  onDeleteSupplyInput?: (inputId: string) => Promise<boolean>;
  onLinkMaterialToProduct: (inputId: string, productId: string) => Promise<boolean>;
  onCreateInvite: (
    input: CreateInviteInput,
  ) => Promise<CreateInviteResponse | null>;
  onContractsChanged: () => Promise<boolean>;
}

const COUNTRY_CENTROIDS: Record<string, [number, number]> = {
  EE: [59.437, 24.7536],
  FI: [60.1699, 24.9384],
  LV: [56.9496, 24.1052],
  LT: [54.6872, 25.2797],
  SE: [59.3293, 18.0686],
  NO: [59.9139, 10.7522],
  DK: [55.6761, 12.5683],
  DE: [52.52, 13.405],
  PL: [52.2297, 21.0122],
  NL: [52.3676, 4.9041],
  FR: [48.8566, 2.3522],
  GB: [51.5072, -0.1276],
  US: [40.7128, -74.006],
  CN: [31.2304, 121.4737],
  JP: [35.6762, 139.6503],
  KR: [37.5665, 126.978],
  TW: [25.033, 121.5654],
};

function defaultCoordsForCountry(countryCode: string): [number, number] {
  return COUNTRY_CENTROIDS[countryCode.toUpperCase()] ?? [54.5, 15.2];
}

function worstRisk(statuses: readonly RiskStatus[]): RiskStatus {
  if (statuses.includes("RED")) return "RED";
  if (statuses.includes("YELLOW")) return "YELLOW";
  return "GREEN";
}

interface QuickCreateDraft {
  name: string;
  countryCode: string;
  kind: FacilityKind;
  sector: string;
  lat: string;
  lng: string;
  showCoords: boolean;
}

function makeDefaultDraft(role: FacilityRelationshipRole): QuickCreateDraft {
  return {
    name: "",
    countryCode: "EE",
    kind: role === "OWN" ? "WAREHOUSE" : role === "CLIENT" ? "CUSTOMER" : "FACTORY",
    sector: "",
    lat: "",
    lng: "",
    showCoords: false,
  };
}

export function NetworkHubPage({
  products,
  inputs,
  facilities,
  allFacilities,
  lanes,
  allLanes,
  openProductsPanelTrigger,
  contracts,
  contractLines,
  invitations,
  analytics,
  userRole,
  busy,
  declarations,
  declarationsLoadStatus,
  declarationSaveError,
  onRetryDeclarations,
  onCreateDeclaration,
  seedingDemo,
  selectedFacilityId,
  selectedLaneId,
  onSelectFacility,
  onViewFacilityOnMap,
  onOpenDirectory,
  onOpenFacilityAlternatives,
  onOpenImportExport,
  onSeedDemo,
  onCreateFacility,
  onUpdateFacility,
  onDeleteFacility,
  onCreateLane,
  onUpdateLane,
  onApplyAllocationSplits,
  onDeleteLane,
  onCreateProduct,
  onDeleteProduct,
  onCreateSupplyInput,
  onDeleteSupplyInput,
  onLinkMaterialToProduct,
  onCreateInvite,
  onContractsChanged,
}: NetworkHubPageProps) {
  const effectiveAllFacilities = allFacilities ?? facilities;
  const effectiveAllLanes = allLanes ?? lanes;
  const [addingRole, setAddingRole] = useState<FacilityRelationshipRole | null>(
    null,
  );
  const [drafts, setDrafts] = useState<
    Record<FacilityRelationshipRole, QuickCreateDraft>
  >({
    SUPPLIER: makeDefaultDraft("SUPPLIER"),
    OWN: makeDefaultDraft("OWN"),
    CLIENT: makeDefaultDraft("CLIENT"),
  });
  const [createError, setCreateError] = useState<string | null>(null);

  // Quick Product & Material panels (strict draft preservation on failure #47B)
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [prodName, setProdName] = useState("");
  const [prodSku, setProdSku] = useState("");
  const [linkingProductId, setLinkingProductId] = useState<string | null>(null);
  const [selectedOutboundLaneIds, setSelectedOutboundLaneIds] = useState<
    Record<string, boolean>
  >({});
  const [savingProductLinks, setSavingProductLinks] = useState(false);
  const [productLinkNotice, setProductLinkNotice] = useState<string | null>(null);
  const [showAddInput, setShowAddInput] = useState(false);
  const [inpName, setInpName] = useState("");
  const [inpCategory, setInpCategory] = useState("");
  const [inpProductId, setInpProductId] = useState("");

  useEffect(() => {
    if (openProductsPanelTrigger && openProductsPanelTrigger > 0) {
      setShowAddProduct(true);
      setShowAddInput(false);
    }
  }, [openProductsPanelTrigger]);

  const allFacilitiesById = useMemo(
    () => new Map(effectiveAllFacilities.map((f) => [f.facilityId, f])),
    [effectiveAllFacilities],
  );

  const downstreamLanes = useMemo(
    () =>
      effectiveAllLanes.filter(
        (l) =>
          resolveLaneDirection(
            l,
            allFacilitiesById.get(l.fromFacilityId),
            allFacilitiesById.get(l.toFacilityId),
          ) === "DOWNSTREAM",
      ),
    [effectiveAllLanes, allFacilitiesById],
  );

  const openProductBuyerLinker = (productId: string) => {
    setProductLinkNotice(null);
    if (linkingProductId === productId) {
      setLinkingProductId(null);
      return;
    }
    const initial: Record<string, boolean> = {};
    for (const lane of downstreamLanes) {
      initial[lane.laneId] = lane.productId === productId;
    }
    setSelectedOutboundLaneIds(initial);
    setLinkingProductId(productId);
  };

  const handleSaveProductBuyerLinks = async (productId: string) => {
    setSavingProductLinks(true);
    setProductLinkNotice(null);
    let updatedCount = 0;
    try {
      for (const lane of downstreamLanes) {
        if (!Object.hasOwn(selectedOutboundLaneIds, lane.laneId)) continue;
        const shouldLink = Boolean(selectedOutboundLaneIds[lane.laneId]);
        const currentlyLinked = lane.productId === productId;
        if (shouldLink !== currentlyLinked) {
          const ok = await onUpdateLane(lane.laneId, { productId: shouldLink ? productId : null });
          if (!ok) {
            setProductLinkNotice("Some buyer links could not be saved. Review the error and retry.");
            return;
          }
          updatedCount += 1;
        }
      }
      const linkedTotal = downstreamLanes.filter((l) =>
        Boolean(selectedOutboundLaneIds[l.laneId]),
      ).length;
      setProductLinkNotice(
        `Saved buyer links: ${linkedTotal} outbound lane${linkedTotal === 1 ? "" : "s"} linked (${updatedCount} updated).`,
      );
      setLinkingProductId(null);
    } finally {
      setSavingProductLinks(false);
    }
  };

  const suppliers = useMemo(
    () => facilities.filter((f) => resolveFacilityRole(f) === "SUPPLIER"),
    [facilities],
  );
  const ownFacilities = useMemo(
    () => facilities.filter((f) => resolveFacilityRole(f) === "OWN"),
    [facilities],
  );
  const clients = useMemo(
    () => facilities.filter((f) => resolveFacilityRole(f) === "CLIENT"),
    [facilities],
  );

  const selectedFacility = useMemo(
    () =>
      effectiveAllFacilities.find((f) => f.facilityId === selectedFacilityId) ??
      null,
    [effectiveAllFacilities, selectedFacilityId],
  );

  const laneStatsByFacilityId = useMemo(() => {
    const stats = new Map<
      string,
      { count: number; totalVolume: number; unit: string | null; risk: RiskStatus; hasSplit: boolean }
    >();
    for (const fac of facilities) {
      const connected = lanes.filter(
        (l) => l.fromFacilityId === fac.facilityId || l.toFacilityId === fac.facilityId,
      );
      const totalVolume = connected.reduce((sum, l) => sum + (l.annualVolume ?? 0), 0);
      const unit = connected.find((l) => l.annualVolume != null)?.volumeUnit ?? null;
      const risk = worstRisk(connected.map((l) => l.riskStatus));
      const hasSplit = connected.some((l) => l.allocationSplitPct != null);
      stats.set(fac.facilityId, {
        count: connected.length,
        totalVolume,
        unit,
        risk,
        hasSplit,
      });
    }
    return stats;
  }, [facilities, lanes]);

  const updateRoleDraft = (
    role: FacilityRelationshipRole,
    patch: Partial<QuickCreateDraft>,
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [role]: { ...prev[role], ...patch },
    }));
  };

  const handleQuickCreateFacility = async (
    e: FormEvent,
    role: FacilityRelationshipRole,
  ) => {
    e.preventDefault();
    setCreateError(null);
    const draft = drafts[role];
    const trimmedName = draft.name.trim();
    const cc = draft.countryCode.trim().toUpperCase();

    if (!trimmedName) {
      setCreateError("Please enter a facility name.");
      return;
    }
    if (!/^[A-Z]{2}$/.test(cc)) {
      setCreateError("Please select a valid country.");
      return;
    }

    const [fallbackLat, fallbackLng] = defaultCoordsForCountry(cc);
    const lat = draft.lat.trim() ? Number(draft.lat) : fallbackLat;
    const lng = draft.lng.trim() ? Number(draft.lng) : fallbackLng;
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setCreateError("Latitude must be between -90 and 90.");
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setCreateError("Longitude must be between -180 and 180.");
      return;
    }

    const ok = await onCreateFacility({
      name: trimmedName,
      kind: draft.kind,
      locationPrecision: draft.lat.trim() && draft.lng.trim() ? "SITE_VERIFIED" : "HQ_ESTIMATED",
      countryCode: cc,
      lat,
      lng,
      isOwnFacility: role === "OWN",
      relationshipRole: role,
      sector: draft.sector.trim() || null,
    });

    // Preserve user-entered fields on failed saves (#47B)
    if (ok) {
      setDrafts((prev) => ({ ...prev, [role]: makeDefaultDraft(role) }));
      setAddingRole(null);
    }
  };

  const handlePromoteDeclaration = async (
    declaration: RelationshipDeclaration,
  ): Promise<boolean> => {
    const cc = (declaration.countryCode ?? "EE").trim().toUpperCase();
    const [lat, lng] = defaultCoordsForCountry(cc);
    return onCreateFacility({
      name: declaration.name.trim(),
      kind: declaration.role === "CLIENT" ? "CUSTOMER" : "FACTORY",
      locationPrecision: "HQ_ESTIMATED",
      countryCode: cc,
      lat,
      lng,
      isOwnFacility: false,
      relationshipRole: declaration.role,
      sector: null,
      registryCode: declaration.registryId ?? null,
    });
  };

  const handleQuickCreateProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!prodName.trim()) return;
    const ok = await onCreateProduct({
      name: prodName.trim(),
      sku: prodSku.trim() || null,
    });
    if (ok) {
      setProdName("");
      setProdSku("");
    }
  };

  const handleQuickCreateInput = async (e: FormEvent) => {
    e.preventDefault();
    if (!inpName.trim() || !inpCategory.trim()) return;
    const created = await onCreateSupplyInput({
      name: inpName.trim(),
      category: inpCategory.trim(),
      productId: inpProductId || null,
      unit: "TONNES",
    });
    if (created) {
      setInpName("");
      setInpCategory("");
      setInpProductId("");
    }
  };

  const columns: ReadonlyArray<{
    role: FacilityRelationshipRole;
    title: string;
    subtitle: string;
    emptyLabel: string;
    addLabel: string;
    icon: typeof Factory;
    accentText: string;
    accentBorder: string;
    items: readonly Facility[];
  }> = [
    {
      role: "SUPPLIER",
      title: "Upstream Suppliers",
      subtitle: "Raw materials, components & subassemblies",
      emptyLabel: "No upstream suppliers yet.",
      addLabel: "+ Add Supplier",
      icon: Factory,
      accentText: "text-sky-800 dark:text-sky-300",
      accentBorder: "border-sky-200 dark:border-sky-500/35",
      items: suppliers,
    },
    {
      role: "OWN",
      title: "My Facilities & Warehouses",
      subtitle: "Plants, assembly hubs & storage sites",
      emptyLabel: "No facilities or warehouses yet.",
      addLabel: "+ Add Warehouse / Factory",
      icon: Building2,
      accentText: "text-[#046C4E] dark:text-emerald-300",
      accentBorder: "border-[#B3DFD0] dark:border-emerald-500/35",
      items: ownFacilities,
    },
    {
      role: "CLIENT",
      title: "Downstream Clients",
      subtitle: "Key customers & distribution accounts",
      emptyLabel: "No downstream clients yet.",
      addLabel: "+ Add Client",
      icon: Users,
      accentText: "text-[#11181C] dark:text-slate-200",
      accentBorder: "border-[#C7CDC5] dark:border-slate-700/90",
      items: clients,
    },
  ];

  const productsById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products],
  );

  return (
    <div className="relative flex-1 flex min-h-0 overflow-hidden bg-kulgo-canvas">
      {/* Main 3-Column Flow Workspace */}
      <div className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-5 space-y-4 sm:space-y-5">
        <datalist id="kulgo-hub-material-categories">
          {SUGGESTED_MATERIAL_CATEGORIES.map((cat) => (
            <option key={cat} value={cat} />
          ))}
        </datalist>

        {/* Page Header + Products/Materials Quick Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-[#11181C] dark:text-slate-100">
              Network Hub
            </h1>
            <p className="text-xs text-[#59656C] dark:text-slate-400">
              Map your end-to-end flow from suppliers to your facilities and clients. Click any node to manage routes, volume splits, and contracts.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap lg:flex-nowrap">
            {onOpenImportExport && (
              <button
                type="button"
                data-testid="hub-import-suppliers-btn"
                onClick={onOpenImportExport}
                className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg border border-[#B3DFD0] dark:border-emerald-500/40 bg-[#E6F4EF] dark:bg-emerald-500/15 hover:bg-[#D5ECE3] dark:hover:bg-emerald-500/25 px-2.5 py-1.5 text-xs font-semibold text-[#046C4E] dark:text-emerald-200 cursor-pointer shadow-sm"
              >
                <Upload className="h-3.5 w-3.5" />
                Import my network
              </button>
            )}
            <button
              type="button"
              data-testid="hub-products-toggle"
              aria-expanded={showAddProduct}
              onClick={() => {
                setShowAddProduct((v) => !v);
                setShowAddInput(false);
              }}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition ${
                showAddProduct
                  ? "border-[#B3DFD0] dark:border-emerald-500/50 bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-200"
                  : "border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 text-[#11181C] dark:text-slate-200"
              }`}
            >
              <Package className="h-3.5 w-3.5 text-[#046C4E] dark:text-emerald-400" />
              Products ({products.length})
              <Plus className="h-3 w-3 text-[#59656C] dark:text-slate-400" />
            </button>
            <button
              type="button"
              data-testid="hub-materials-toggle"
              aria-expanded={showAddInput}
              onClick={() => {
                setShowAddInput((v) => !v);
                setShowAddProduct(false);
              }}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition ${
                showAddInput
                  ? "border-sky-200 dark:border-sky-500/50 bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-200"
                  : "border-[#E2E5E1] dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 text-[#11181C] dark:text-slate-200"
              }`}
            >
              <Box className="h-3.5 w-3.5 text-sky-800 dark:text-sky-400" />
              Materials ({inputs.length})
              <Plus className="h-3 w-3 text-[#59656C] dark:text-slate-400" />
            </button>
          </div>
        </div>

        {/* Products Panel: Existing List + Buyer Lane Bulk Linker + Inline Add Form (Issues #87 & #105) */}
        {showAddProduct && (
          <section
            data-testid="hub-products-panel"
            aria-label="Products"
            className="rounded-xl border border-[#B3DFD0] dark:border-emerald-500/35 bg-white dark:bg-slate-900/80 p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-[#046C4E] dark:text-emerald-400" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#11181C] dark:text-slate-100">
                  Products ({products.length})
                </h2>
                <span className="text-[11px] text-[#59656C] dark:text-slate-400 hidden sm:inline">
                  · Link each finished SKU to outbound buyer lanes to trace downstream disruption exposure
                </span>
              </div>
              <button
                type="button"
                aria-label="Close products panel"
                onClick={() => setShowAddProduct(false)}
                className="p-1 rounded text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-white hover:bg-[#ECEEEB] dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {productLinkNotice && (
              <div
                role="status"
                className="rounded-lg border border-[#B3DFD0] dark:border-emerald-500/35 bg-[#E6F4EF] dark:bg-emerald-500/10 px-3 py-1.5 text-xs text-[#046C4E] dark:text-emerald-200"
              >
                {productLinkNotice}
              </div>
            )}

            {products.length > 0 ? (
              <ul
                data-testid="hub-products-list"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
              >
                {products.map((prod) => {
                  const matCount = inputs.filter(
                    (i) => i.productId === prod.productId,
                  ).length;
                  const linkedOutLanes = downstreamLanes.filter(
                    (l) => l.productId === prod.productId,
                  );
                  const isLinking = linkingProductId === prod.productId;
                  return (
                    <li
                      key={prod.productId}
                      className="rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/80 px-2.5 py-2 text-xs space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-[#11181C] dark:text-slate-100 truncate">
                            {prod.name}
                          </div>
                          <div className="text-[10px] text-[#59656C] dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                            {prod.sku && (
                              <span className="font-mono">SKU: {prod.sku}</span>
                            )}
                            <span>
                              {matCount} material{matCount === 1 ? "" : "s"}
                            </span>
                            <span
                              className={
                                linkedOutLanes.length > 0
                                  ? "text-[#046C4E] dark:text-emerald-300 font-medium"
                                  : "text-[#9A5B00] dark:text-amber-300 font-medium"
                              }
                            >
                              {linkedOutLanes.length > 0
                                ? `${linkedOutLanes.length} linked buyer lane${linkedOutLanes.length === 1 ? "" : "s"}`
                                : "No linked buyers"}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            data-testid={`link-product-buyers-btn-${prod.productId}`}
                            onClick={() => openProductBuyerLinker(prod.productId)}
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium cursor-pointer transition ${
                              isLinking
                                ? "border-indigo-300 dark:border-indigo-500/50 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200"
                                : "border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 text-[#11181C] dark:text-slate-200"
                            }`}
                          >
                            <Link2 className="h-3 w-3" />
                            Link Buyers
                          </button>
                          {onDeleteProduct && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Delete product ${prod.name}`}
                              onClick={() => void onDeleteProduct(prod.productId)}
                              className="p-1 rounded text-[#59656C] dark:text-slate-500 hover:text-[#912018] dark:hover:text-red-300 hover:bg-[#FCE8E6] dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-40 shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isLinking && (
                        <div
                          data-testid={`product-buyer-linker-${prod.productId}`}
                          className="rounded-lg border border-indigo-200 dark:border-indigo-500/35 bg-white dark:bg-slate-900/90 p-2.5 space-y-2"
                        >
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
                            Map Outbound Buyer Lanes to {prod.name}
                          </div>
                          {downstreamLanes.length === 0 ? (
                            <p className="text-[11px] text-[#59656C] dark:text-slate-400">
                              No outbound buyer lanes yet. Add a Downstream Client and connect an outbound route from your facility, or import buyers via CSV/XLSX.
                            </p>
                          ) : (
                            <>
                              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                                {downstreamLanes.map((lane) => {
                                  const fromFac = allFacilitiesById.get(
                                    lane.fromFacilityId,
                                  );
                                  const toFac = allFacilitiesById.get(
                                    lane.toFacilityId,
                                  );
                                  const otherProd =
                                    lane.productId &&
                                    lane.productId !== prod.productId
                                      ? productsById.get(lane.productId)
                                      : undefined;
                                  const checked = Boolean(
                                    selectedOutboundLaneIds[lane.laneId],
                                  );
                                  return (
                                    <label
                                      key={lane.laneId}
                                      className="flex items-start gap-2 rounded border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/75 px-2 py-1.5 text-[11px] cursor-pointer"
                                    >
                                      <input
                                        type="checkbox"
                                        data-testid={`product-buyer-lane-checkbox-${lane.laneId}`}
                                        checked={checked}
                                        onChange={(e) =>
                                          setSelectedOutboundLaneIds((prev) => ({
                                            ...prev,
                                            [lane.laneId]: e.target.checked,
                                          }))
                                        }
                                        className="mt-0.5 accent-emerald-600"
                                      />
                                      <span className="min-w-0 flex-1">
                                        <span className="font-medium text-[#11181C] dark:text-slate-100 block truncate">
                                          {fromFac?.name ?? "Own Site"} →{" "}
                                          {toFac?.name ?? "Buyer"}
                                        </span>
                                        <span className="text-[10px] text-[#59656C] dark:text-slate-400">
                                          {lane.transportMode} · {lane.volumeSharePct}%
                                          {otherProd
                                            ? ` · currently linked to ${otherProd.name}`
                                            : ""}
                                        </span>
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                              <div className="flex items-center justify-end gap-1.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setLinkingProductId(null)}
                                  className="rounded border border-[#C7CDC5] dark:border-slate-700 px-2 py-0.5 text-[10px] text-[#2C363C] dark:text-slate-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  data-testid={`save-product-buyers-btn-${prod.productId}`}
                                  disabled={savingProductLinks || busy}
                                  onClick={() =>
                                    void handleSaveProductBuyerLinks(prod.productId)
                                  }
                                  className="rounded bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-2.5 py-0.5 text-[10px] font-semibold text-white dark:text-slate-950 cursor-pointer disabled:opacity-50"
                                >
                                  {savingProductLinks
                                    ? "Saving..."
                                    : "Save Linked Buyers"}
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-[#59656C] dark:text-slate-400">
                No products yet. Add a finished product below to group materials and map downstream buyers.
              </p>
            )}

            <form
              onSubmit={(e) => void handleQuickCreateProduct(e)}
              className="pt-2 border-t border-[#E2E5E1] dark:border-slate-800/80 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                required
                aria-label="New product name"
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="Product name * (e.g., Product X)"
                className="w-full sm:w-auto sm:flex-1 sm:min-w-[180px] rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              />
              <input
                type="text"
                aria-label="New product SKU"
                value={prodSku}
                onChange={(e) => setProdSku(e.target.value)}
                placeholder="SKU (optional)"
                className="w-full sm:w-36 rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-950 cursor-pointer disabled:opacity-50"
              >
                Add Product
              </button>
            </form>
          </section>
        )}

        {/* Materials Panel: Existing List + Inline Add Form (Issue #87) */}
        {showAddInput && (
          <section
            data-testid="hub-materials-panel"
            aria-label="Materials"
            className="rounded-xl border border-sky-200 dark:border-sky-500/35 bg-white dark:bg-slate-900/80 p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Box className="h-4 w-4 text-sky-800 dark:text-sky-400" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#11181C] dark:text-slate-100">
                  Materials ({inputs.length})
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close materials panel"
                onClick={() => setShowAddInput(false)}
                className="p-1 rounded text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-white hover:bg-[#ECEEEB] dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {inputs.length > 0 ? (
              <ul
                data-testid="hub-materials-list"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
              >
                {inputs.map((inp) => {
                  const parentProduct = inp.productId
                    ? productsById.get(inp.productId)
                    : undefined;
                  const routeCount = effectiveAllLanes.filter(
                    (l) => l.inputId === inp.inputId,
                  ).length;
                  return (
                    <li
                      key={inp.inputId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/80 px-2.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#11181C] dark:text-slate-100 truncate">
                          {inp.name}
                        </div>
                        <div className="text-[10px] text-[#59656C] dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="px-1.5 py-0.2 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300">
                            {inp.category}
                          </span>
                          <span className="font-mono">{inp.unit}</span>
                          {parentProduct && (
                            <span className="truncate">
                              · {parentProduct.name}
                            </span>
                          )}
                          <span>
                            · {routeCount} route{routeCount === 1 ? "" : "s"}
                          </span>
                        </div>
                      </div>
                      {onDeleteSupplyInput && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Delete material ${inp.name}`}
                          onClick={() => void onDeleteSupplyInput(inp.inputId)}
                          className="p-1 rounded text-[#59656C] dark:text-slate-500 hover:text-[#912018] dark:hover:text-red-300 hover:bg-[#FCE8E6] dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-40 shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-[#59656C] dark:text-slate-400">
                No materials yet. Add a material below — or create one inline while adding a route in the Node Inspector.
              </p>
            )}

            <form
              onSubmit={(e) => void handleQuickCreateInput(e)}
              className="pt-2 border-t border-[#E2E5E1] dark:border-slate-800/80 flex flex-wrap items-end gap-2"
            >
              <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[180px] space-y-1">
                <label
                  htmlFor="hub-new-material-name"
                  className="block text-[10px] font-medium text-[#59656C] dark:text-slate-400"
                >
                  Material name <span className="text-[#B42318] dark:text-red-400">*</span>
                </label>
                <input
                  id="hub-new-material-name"
                  type="text"
                  required
                  aria-label="New material name"
                  value={inpName}
                  onChange={(e) => setInpName(e.target.value)}
                  placeholder="e.g., Aluminum Housing"
                  className="w-full rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                />
              </div>
              <div className="w-full sm:w-48 space-y-1">
                <label
                  htmlFor="hub-new-material-category"
                  className="block text-[10px] font-medium text-[#59656C] dark:text-slate-400"
                >
                  Category <span className="text-[#B42318] dark:text-red-400">*</span>
                </label>
                <input
                  id="hub-new-material-category"
                  type="text"
                  list="kulgo-hub-material-categories"
                  required
                  aria-label="New material category"
                  value={inpCategory}
                  onChange={(e) => setInpCategory(e.target.value)}
                  placeholder="Category * (e.g., Metals)"
                  className="w-full rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                />
              </div>
              {products.length > 0 && (
                <div className="w-full sm:w-40 space-y-1">
                  <label
                    htmlFor="hub-new-material-product"
                    className="block text-[10px] font-medium text-[#59656C] dark:text-slate-400"
                  >
                    Product (optional)
                  </label>
                  <select
                    id="hub-new-material-product"
                    aria-label="Material parent product"
                    value={inpProductId}
                    onChange={(e) => setInpProductId(e.target.value)}
                    className="w-full rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                  >
                    <option value="">Any Product</option>
                    {products.map((p) => (
                      <option key={p.productId} value={p.productId}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-sky-700 hover:bg-sky-800 dark:bg-sky-500 dark:hover:bg-sky-400 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                Add Material
              </button>
            </form>
          </section>
        )}

        {/* Empty Workspace Onboarding Banner */}
        {facilities.length === 0 && (
          <div
            data-testid="hub-empty-onboarding-banner"
            className="rounded-xl border border-[#B3DFD0] dark:border-emerald-500/30 bg-kulgo-surface p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
          >
            <div className="space-y-1">
              <div className="text-sm font-semibold text-[#11181C] dark:text-slate-100">
                Import your supply network — or explore a separate sample workspace
              </div>
              <p className="text-xs text-[#59656C] dark:text-slate-400 max-w-2xl">
                Upload a CSV or Excel sheet for your owned sites, suppliers, buyers, and inbound/outbound routes, or add sites manually below. Demo data is kept separate so you never mix sample companies with your real network.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenImportExport && (
                <button
                  type="button"
                  data-testid="hub-onboarding-import-btn"
                  onClick={onOpenImportExport}
                  className="inline-flex items-center gap-2 rounded-md bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 cursor-pointer transition"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import my network
                </button>
              )}
              <button
                type="button"
                data-testid="hub-onboarding-demo-btn"
                disabled={seedingDemo}
                onClick={onSeedDemo}
                className="inline-flex items-center gap-2 rounded-md border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-[#ECEEEB] dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-[#2C363C] dark:text-slate-300 cursor-pointer disabled:opacity-50 transition"
              >
                <Database className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-400" />
                {seedingDemo ? "Loading Demo..." : "Load Estonia Product X Demo"}
              </button>
            </div>
          </div>
        )}

        {/* Private declared companies (issue #29, #87, #104): name-only supplier/client entry + map to network */}
        <CompanyDeclarationsSection
          declarations={declarations}
          facilities={effectiveAllFacilities}
          hasPopulatedNetwork={effectiveAllFacilities.length > 0}
          loadStatus={declarationsLoadStatus}
          saveError={declarationSaveError}
          busy={busy}
          onRetryLoad={onRetryDeclarations}
          onCreateDeclaration={onCreateDeclaration}
          onPromoteDeclaration={handlePromoteDeclaration}
          onInspectFacility={onSelectFacility}
        />

        {/* 3-Column Flow Layout: Suppliers → My Facilities → Clients */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          {columns.map((col, colIndex) => {
            const Icon = col.icon;
            const isAddingHere = addingRole === col.role;
            const draft = drafts[col.role];

            return (
              <section
                key={col.role}
                data-testid={`hub-column-${col.role.toLowerCase()}`}
                className="rounded-2xl border border-[#E2E5E1] dark:border-slate-800/90 bg-white dark:bg-slate-900/45 flex flex-col overflow-hidden"
              >
                {/* Column Header */}
                <div className="px-4 py-3 border-b border-[#E2E5E1] dark:border-slate-800/80 flex items-center justify-between gap-2 bg-white dark:bg-slate-900/80">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Icon className={`h-4 w-4 shrink-0 ${col.accentText}`} />
                      <h2 className="text-xs font-bold uppercase tracking-wide leading-tight text-[#11181C] dark:text-slate-100">
                        {col.title}
                      </h2>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300 shrink-0">
                        {col.items.length}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#59656C] dark:text-slate-500 mt-0.5 truncate">
                      {col.subtitle}
                    </p>
                  </div>
                  {colIndex < 2 && (
                    <ArrowRight className="hidden lg:block h-4 w-4 text-slate-700 shrink-0" />
                  )}
                </div>

                {/* Add Node Trigger / Level-0 Quick Form */}
                <div className="p-3 border-b border-[#E2E5E1] dark:border-slate-800/60">
                  {!isAddingHere ? (
                    <button
                      type="button"
                      data-testid={`add-${col.role.toLowerCase()}-btn`}
                      onClick={() => {
                        setCreateError(null);
                        setAddingRole(col.role);
                      }}
                      className={`w-full rounded-xl border border-dashed ${col.accentBorder} bg-[#F9FAF8] dark:bg-slate-950/60 hover:bg-[#F9FAF8] dark:hover:bg-slate-900 px-3 py-2 text-xs font-medium ${col.accentText} transition cursor-pointer`}
                    >
                      {col.addLabel}
                    </button>
                  ) : (
                    <form
                      onSubmit={(e) => void handleQuickCreateFacility(e, col.role)}
                      className="rounded-xl border border-[#C7CDC5] dark:border-slate-700 bg-[#F9FAF8] dark:bg-slate-950 p-3 space-y-2 text-xs"
                    >
                      <div className="text-[11px] font-semibold text-[#11181C] dark:text-slate-200">
                        {col.role === "SUPPLIER"
                          ? "Add Tier-1 Supplier"
                          : col.role === "OWN"
                            ? "Add Warehouse / Factory"
                            : "Add Downstream Client"}
                      </div>
                      {createError && (
                        <div className="text-[11px] text-[#B42318] dark:text-red-300 bg-[#FDF2F2] dark:bg-red-500/10 border border-[#F6C8C4] dark:border-red-500/30 rounded px-2 py-1">
                          {createError}
                        </div>
                      )}
                      <input
                        type="text"
                        aria-label={`${col.role} name`}
                        value={draft.name}
                        onChange={(e) =>
                          updateRoleDraft(col.role, { name: e.target.value })
                        }
                        placeholder="Company or site name *"
                        className="w-full rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                      />
                      {col.role === "OWN" && (
                        <div className="space-y-1">
                          <label
                            htmlFor="own-facility-kind"
                            className="block text-[10px] font-medium text-[#59656C] dark:text-slate-400"
                          >
                            Facility Type
                          </label>
                          <select
                            id="own-facility-kind"
                            aria-label="Own facility type"
                            data-testid="own-facility-kind-select"
                            value={draft.kind}
                            onChange={(e) =>
                              updateRoleDraft("OWN", {
                                kind: e.target.value as FacilityKind,
                              })
                            }
                            className="w-full rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                          >
                            <option value="FACTORY">Factory / Plant</option>
                            <option value="WAREHOUSE">Warehouse / Storage</option>
                            <option value="HQ">Headquarters (HQ)</option>
                            <option value="HUB">Distribution Hub</option>
                          </select>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <CountrySelect
                          ariaLabel={`${col.role} country code`}
                          dataTestId={`quick-add-country-${col.role.toLowerCase()}`}
                          value={draft.countryCode}
                          onChange={(code) =>
                            updateRoleDraft(col.role, { countryCode: code })
                          }
                          required
                          className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-[#11181C] dark:text-white"
                        />
                        <input
                          type="text"
                          aria-label={`${col.role} sector`}
                          value={draft.sector}
                          onChange={(e) =>
                            updateRoleDraft(col.role, { sector: e.target.value })
                          }
                          placeholder="Sector (optional)"
                          className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-[#11181C] dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateRoleDraft(col.role, {
                            showCoords: !draft.showCoords,
                          })
                        }
                        className="text-[10px] text-[#59656C] dark:text-slate-400 hover:text-[#11181C] dark:hover:text-slate-200 cursor-pointer"
                      >
                        {draft.showCoords
                          ? "Hide coordinates"
                          : "+ Custom coordinates (optional)"}
                      </button>
                      {draft.showCoords && (
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            step="any"
                            aria-label={`${col.role} latitude`}
                            value={draft.lat}
                            onChange={(e) =>
                              updateRoleDraft(col.role, { lat: e.target.value })
                            }
                            placeholder="Lat"
                            className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                          />
                          <input
                            type="number"
                            step="any"
                            aria-label={`${col.role} longitude`}
                            value={draft.lng}
                            onChange={(e) =>
                              updateRoleDraft(col.role, { lng: e.target.value })
                            }
                            placeholder="Lng"
                            className="rounded-lg border border-[#C7CDC5] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-[#11181C] dark:text-white"
                          />
                        </div>
                      )}
                      <div className="flex justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setAddingRole(null)}
                          className="rounded-md border border-[#C7CDC5] dark:border-slate-700 px-2.5 py-1 text-[11px] text-[#2C363C] dark:text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-md bg-[#047857] dark:bg-emerald-500 hover:bg-[#065F46] dark:hover:bg-emerald-400 px-3 py-1 text-[11px] font-semibold text-white dark:text-slate-950 cursor-pointer disabled:opacity-50"
                        >
                          {busy ? "Saving..." : "Save"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Node Cards */}
                <div className="p-3 space-y-2">
                  {col.items.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#59656C] dark:text-slate-500">
                      {col.emptyLabel}
                    </div>
                  ) : (
                    col.items.map((fac) => {
                      const isSelected = fac.facilityId === selectedFacilityId;
                      const stat = laneStatsByFacilityId.get(fac.facilityId);
                      const riskDotClass =
                        stat?.risk === "RED"
                          ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.65)]"
                          : stat?.risk === "YELLOW"
                            ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.55)]"
                            : "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.45)]";

                      return (
                        <button
                          key={fac.facilityId}
                          type="button"
                          data-testid={`hub-card-${fac.facilityId}`}
                          onClick={() => onSelectFacility(fac.facilityId)}
                          className={`w-full text-left rounded-xl border p-3 transition cursor-pointer ${
                            isSelected
                              ? "border-[#B3DFD0] dark:border-emerald-500/60 bg-[#E6F4EF] dark:bg-emerald-500/10 shadow-[0_0_16px_rgba(16,185,129,0.12)]"
                              : "border-[#E2E5E1] dark:border-slate-800 bg-[#F9FAF8] dark:bg-slate-950/75 hover:border-[#C7CDC5] dark:hover:border-slate-700 hover:bg-[#F9FAF8] dark:hover:bg-slate-900/90"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                title={`Risk status: ${stat?.risk ?? "GREEN"}`}
                                className={`h-2.5 w-2.5 rounded-full shrink-0 ${riskDotClass}`}
                              />
                              <span className="text-xs font-semibold text-[#11181C] dark:text-white truncate">
                                {fac.name}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#ECEEEB] dark:bg-slate-800 text-[#2C363C] dark:text-slate-300 shrink-0">
                              {fac.countryCode}
                            </span>
                          </div>

                          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#59656C] dark:text-slate-400">
                            <div className="flex items-center gap-1.5 min-w-0 truncate">
                              <span>{fac.sector ?? fac.kind}</span>
                              {fac.isPartnerVerified && (
                                <CheckCircle2 className="h-3 w-3 text-[#046C4E] dark:text-emerald-400 shrink-0" />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                              {stat?.hasSplit && (
                                <span
                                  title="Volume allocation is split across multiple destination routes"
                                  aria-label="Volume allocation split across multiple routes"
                                  className="px-1.5 py-0.5 rounded bg-[#E6F4EF] dark:bg-emerald-500/15 text-[#046C4E] dark:text-emerald-300 whitespace-nowrap"
                                >
                                  Split allocation
                                </span>
                              )}
                              {stat && stat.totalVolume > 0 ? (
                                <span className="text-[#2C363C] dark:text-slate-300">
                                  {Math.round(stat.totalVolume).toLocaleString("en-US")}{" "}
                                  {stat.unit}
                                </span>
                              ) : (
                                <span className="text-[#59656C] dark:text-slate-500">
                                  {stat?.count ?? 0} route{(stat?.count ?? 0) === 1 ? "" : "s"}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {/* Right-Hand Node Inspector Drawer (slide-over overlay below 1600px, docked >= 1600px) */}
      {selectedFacility && (
        <NodeInspectorDrawer
          facility={selectedFacility}
          allFacilities={effectiveAllFacilities}
          lanes={selectedLaneId && !lanes.some((lane) => lane.laneId === selectedLaneId)
            ? effectiveAllLanes
            : lanes}
          inputs={inputs}
          products={products}
          contracts={contracts}
          contractLines={contractLines}
          invitations={invitations}
          analytics={analytics}
          userRole={userRole}
          busy={busy}
          initialLaneId={selectedLaneId}
          overlayBelowWide
          onClose={() => onSelectFacility(null)}
          onViewOnMap={onViewFacilityOnMap}
          onOpenDirectory={onOpenDirectory}
          onOpenFacilityAlternatives={onOpenFacilityAlternatives}
          onUpdateFacility={onUpdateFacility}
          onDeleteFacility={onDeleteFacility}
          onCreateLane={onCreateLane}
          onUpdateLane={onUpdateLane}
          onCreateSupplyInput={onCreateSupplyInput}
          onLinkMaterialToProduct={onLinkMaterialToProduct}
          onApplyAllocationSplits={onApplyAllocationSplits}
          onDeleteLane={onDeleteLane}
          onCreateInvite={onCreateInvite}
          onContractsChanged={onContractsChanged}
        />
      )}
    </div>
  );
}
