import { PendingContractSavesProvider } from "./lib/pending-contract-saves.js";
import type {
  AlertAckReason,
  AnalyticsSummary,
  AuthMeResponse,
  CreateFacilityInput,
  CreateInviteInput,
  CreateInviteResponse,
  CreateProductInput,
  CreateRelationshipDeclarationInput,
  CreateSupplyInputInput,
  CreateSupplyLaneInput,
  Invitation,
  RelationshipDeclaration,
  SupplyInput,
  SupplyLane,
  UpdateFacilityInput,
  UpdateSupplyLaneInput,
  WorkspaceNetworkResponse,
} from "@kulgo/shared";
import { AlertCircle, Globe2, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AcceptInviteModal } from "./components/AcceptInviteModal.js";
import { AlternativeDirectoryModal } from "./components/AlternativeDirectoryModal.js";
import { AppShellNav, type AppPage } from "./components/AppShellNav.js";
import { AuthView } from "./components/AuthView.js";
import { ExecutiveDashboardPage } from "./components/ExecutiveDashboardPage.js";
import type { MapInteractionMode } from "./components/FilterBar.js";
import { ImportExportModal } from "./components/ImportExportModal.js";
import { LiveAlertsPanel } from "./components/LiveAlertsPanel.js";
import { LogicalGraphView } from "./components/LogicalGraphView.js";
import { NetworkHubPage } from "./components/NetworkHubPage.js";
import { NodeInspectorDrawer } from "./components/NodeInspectorDrawer.js";
import { SettingsPage } from "./components/SettingsPage.js";
import { SupplyMap } from "./components/SupplyMap.js";
import { TopContextBar } from "./components/TopContextBar.js";
import {
  WhatIfSimulatorDrawer,
  type WhatIfAlternativePreset,
} from "./components/WhatIfSimulatorDrawer.js";
import {
  ApiError,
  acknowledgeAlert,
  applyAllocationSplits,
  createFacility,
  createInvite,
  createLane,
  createProduct,
  createRelationshipDeclaration,
  createSupplyInput,
  deleteFacility,
  deleteLane,
  deleteProduct,
  deleteSupplyInput,
  getAlertFeed,
  getAlertPreferences,
  getAnalyticsSummary,
  getMe,
  getNetwork,
  listInvites,
  listRelationshipDeclarations,
  logout,
  seedDemo,
  triggerAlertSweep,
  updateAlertPreferences,
  updateFacility,
  updateLane,
  updateSupplyInput,
  type LiveAlertFeedResponse,
} from "./lib/api.js";
import { createRequestGuard, type RequestTicket } from "./lib/request-guard";
import {
  countDemoMatchedAlerts,
  countUnreadMatchedAlerts,
  PERIOD_WINDOW_PRESETS,
  resolvePeriodWindowBounds,
  type PeriodWindowPreset,
} from "./lib/labels.js";
import {
  extractInviteTokenFromSearch,
  filterWorkspaceNetwork,
} from "./lib/workspace-utils.js";

const EMPTY_NETWORK: WorkspaceNetworkResponse = {
  products: [],
  inputs: [],
  facilities: [],
  lanes: [],
  riskSignals: [],
};

const VALID_PAGES: ReadonlySet<string> = new Set([
  "hub",
  "map",
  "dashboard",
  "settings",
]);

function readPageFromLocation(): AppPage {
  if (typeof window === "undefined") return "hub";
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("page");
  if (raw && VALID_PAGES.has(raw)) {
    return raw as AppPage;
  }
  return "hub";
}

function writePageToLocation(page: AppPage): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (url.searchParams.get("page") === page) return;
  url.searchParams.set("page", page);
  window.history.pushState({ page }, "", url.toString());
}

// Reconcile a server list response with the rows already held locally (e.g. a
// declaration saved while the request was in flight). Server rows win for
// shared ids so status updates land; locally held rows the response predates
// are kept, deduplicated by declarationId, so a stale list response can never
// hide a confirmed save and a fresh one can never duplicate it. Extras go
// first, matching the prepend-on-save order.
function mergeDeclarations(
  serverList: readonly RelationshipDeclaration[],
  current: readonly RelationshipDeclaration[],
): RelationshipDeclaration[] {
  const serverIds = new Set(serverList.map((d) => d.declarationId));
  const extras = current.filter((d) => !serverIds.has(d.declarationId));
  return [...extras, ...serverList];
}

export function App() {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [network, setNetwork] =
    useState<WorkspaceNetworkResponse>(EMPTY_NETWORK);
  const [loadingNetwork, setLoadingNetwork] = useState(false);

  // 4-Page App Shell state synced with ?page=...
  const [activePage, setActivePage] = useState<AppPage>(() =>
    readPageFromLocation(),
  );
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavToggleRef = useRef<HTMLButtonElement | null>(null);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);

  // Map sub-view (Geo Map vs Logical Graph)
  const [mapViewMode, setMapViewMode] = useState<"map" | "graph">("map");
  const [financialViewMode, setFinancialViewMode] = useState<
    "RUN_RATE" | "PERIOD_WINDOW"
  >("RUN_RATE");
  const [periodWindowPreset, setPeriodWindowPreset] =
    useState<PeriodWindowPreset>("90D");
  const periodWindowBounds = useMemo(
    () => resolvePeriodWindowBounds(periodWindowPreset),
    [periodWindowPreset],
  );
  const financialWindow = useMemo(
    () => ({
      viewMode: financialViewMode,
      windowStart: financialViewMode === "PERIOD_WINDOW" ? periodWindowBounds.windowStart : undefined,
      windowEndExclusive: financialViewMode === "PERIOD_WINDOW" ? periodWindowBounds.windowEndExclusive : undefined,
    }),
    [financialViewMode, periodWindowBounds],
  );
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);

  // Sub-Project 1 Live Disruption Alerts state
  const [alertFeed, setAlertFeed] = useState<LiveAlertFeedResponse | null>(
    null,
  );
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [sweepingAlerts, setSweepingAlerts] = useState(false);
  const [includeDemoSignals, setIncludeDemoSignals] = useState(false);
  const [togglingDemoSignals, setTogglingDemoSignals] = useState(false);

  // Partner Invites & Alternative Directory state
  const [invitations, setInvitations] = useState<Invitation[]>([]);

  // Private relationship declarations (issue #29) state
  const [declarations, setDeclarations] = useState<RelationshipDeclaration[]>(
    [],
  );
  const [declarationsLoadStatus, setDeclarationsLoadStatus] = useState<
    "loading" | "error" | "ready"
  >("loading");
  const [declarationSaveError, setDeclarationSaveError] = useState<
    string | null
  >(null);
  const [pendingInviteToken, setPendingInviteToken] = useState<string>(() =>
    typeof window !== "undefined"
      ? (extractInviteTokenFromSearch(window.location.search) ?? "")
      : "",
  );
  const [acceptInviteOpen, setAcceptInviteOpen] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? extractInviteTokenFromSearch(window.location.search) !== null
      : false,
  );
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryInitialCapability, setDirectoryInitialCapability] =
    useState("");
  const [directoryFacilityContext, setDirectoryFacilityContext] = useState<{
    facilityId: string;
    facilityName: string;
  } | null>(null);
  const [simulatorAlternativePreset, setSimulatorAlternativePreset] =
    useState<WhatIfAlternativePreset | null>(null);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [importExportTab, setImportExportTab] = useState<"import" | "export">("import");
  const openImportExport = (tab: "import" | "export" = "import") => {
    setImportExportTab(tab);
    setImportExportOpen(true);
  };
  const [openProductsPanelTrigger, setOpenProductsPanelTrigger] = useState(0);

  // Filter & selection state
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [activeInputId, setActiveInputId] = useState<string | null>(null);
  const [selectedFacilityId, setSelectedFacilityId] = useState<string | null>(
    null,
  );
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<MapInteractionMode>("inspect");
  const [fitTrigger, setFitTrigger] = useState(0);

  // Action states
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const networkGuard = useMemo(() => createRequestGuard(), []);
  const sessionGuard = useMemo(() => createRequestGuard(), []);
  const alertGuard = useMemo(() => createRequestGuard(), []);
  const declarationsGuard = useMemo(() => createRequestGuard(), []);

  const settingsNavigationGuard = useMemo(() => createRequestGuard(), []);
  const [settingsHydrating, setSettingsHydrating] = useState(false);

  const selectPage = useCallback((page: AppPage) => {
    const navigationTicket = settingsNavigationGuard.begin();
    setActivePage(page);
    setSettingsHydrating(page === "settings");
    if (page !== "settings") return;

    const sessionTicket = sessionGuard.capture();
    void getMe()
      .then((fresh) => {
        if (navigationTicket.isCurrent() && sessionTicket.isCurrent()) {
          setSession(fresh);
        }
      })
      .catch(() => {
        // The current session profile is available if refresh fails.
      })
      .finally(() => {
        if (navigationTicket.isCurrent()) setSettingsHydrating(false);
      });
  }, [sessionGuard, settingsNavigationGuard]);

  // Sync browser Back/Forward with activePage.
  useEffect(() => {
    const onPopState = () => selectPage(readPageFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [selectPage]);

  const navCollapsedBeforeInspectorRef = useRef<boolean | null>(null);
  const navCollapsedRef = useRef(navCollapsed);
  navCollapsedRef.current = navCollapsed;

  // Auto-collapse the left navigation rail below 1600px when Network Hub's
  // Node Inspector opens, and restore the user's prior state on close (#93).
  useEffect(() => {
    const isHubInspectorOpen =
      activePage === "hub" && selectedFacilityId !== null;
    if (isHubInspectorOpen) {
      if (
        typeof window !== "undefined" &&
        window.innerWidth < 1600 &&
        navCollapsedBeforeInspectorRef.current === null
      ) {
        navCollapsedBeforeInspectorRef.current = navCollapsedRef.current;
        if (!navCollapsedRef.current) {
          setNavCollapsed(true);
        }
      }
    } else if (navCollapsedBeforeInspectorRef.current !== null) {
      setNavCollapsed(navCollapsedBeforeInspectorRef.current);
      navCollapsedBeforeInspectorRef.current = null;
    }
  }, [activePage, selectedFacilityId]);

  const handleToggleNavCollapse = useCallback(() => {
    // Explicit user toggle overrides any pending auto-restore.
    navCollapsedBeforeInspectorRef.current = null;
    setNavCollapsed((v) => !v);
  }, []);

  useEffect(() => {
    if (!alertsDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setAlertsDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [alertsDrawerOpen]);

  const navigateToPage = useCallback((page: AppPage) => {
    setAlertsDrawerOpen(false);
    if (page === activePage) return;
    writePageToLocation(page);
    selectPage(page);
  }, [activePage, selectPage]);

  const loadWorkspaceNetwork = useCallback(
    async (shouldFit: boolean): Promise<boolean> => {
      const ticket = networkGuard.begin();
      setLoadingNetwork(true);
      try {
        const [data, invites] = await Promise.all([
          getNetwork(),
          listInvites().catch(() => [] as Invitation[]),
        ]);
        if (!ticket.isCurrent()) return false;
        setNetwork(data);
        setInvitations(invites);
        if (shouldFit && data.facilities.length > 0) {
          setFitTrigger((n) => n + 1);
        }
        return true;
      } catch (err) {
        if (!ticket.isCurrent()) return false;
        if (err instanceof ApiError && err.status === 401) {
          setSession(null);
          return false;
        }
        setBannerError(
          err instanceof Error
            ? err.message
            : "Failed to load workspace network.",
        );
        return false;
      } finally {
        if (ticket.isCurrent()) {
          setLoadingNetwork(false);
        }
      }
    },
    [networkGuard],
  );

  // Private declarations list, guarded per workspace generation so a delayed
  // response from a previous session can never populate the next one.
  const loadDeclarations = useCallback(async (): Promise<boolean> => {
    const ticket = declarationsGuard.begin();
    setDeclarationsLoadStatus("loading");
    try {
      const list = await listRelationshipDeclarations();
      if (!ticket.isCurrent()) return false;
      // Merge instead of replace: a response that predates a successful save
      // must add its older rows without dropping the just-saved one, and one
      // that already includes it must not duplicate it (keyed by
      // declarationId). An invalidated ticket (tenant change) still discards
      // the response entirely, preserving session isolation.
      setDeclarations((prev) => mergeDeclarations(list, prev));
      setDeclarationsLoadStatus("ready");
      return true;
    } catch (err) {
      if (!ticket.isCurrent()) return false;
      if (err instanceof ApiError && err.status === 401) {
        setSession(null);
        return false;
      }
      setDeclarationsLoadStatus("error");
      return false;
    }
  }, [declarationsGuard]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const me = await getMe();
        if (!active) return;
        setSession(me);
        await loadWorkspaceNetwork(true);
        await loadDeclarations();
      } catch {
        if (!active) return;
        setSession(null);
      } finally {
        if (active) setBootstrapping(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [loadWorkspaceNetwork, loadDeclarations]);

  const filtered = useMemo(
    () =>
      filterWorkspaceNetwork(network, {
        productId: activeProductId,
        inputId: activeInputId,
      }),
    [network, activeProductId, activeInputId],
  );

  // Fetch analytics whenever network, active filters, or financial time view change
  useEffect(() => {
    if (!session) {
      setAnalytics(null);
      return;
    }
    let active = true;
    setLoadingAnalytics(true);
    const load = async () => {
      try {
        const summary = await getAnalyticsSummary({
          productId: activeProductId ?? undefined,
          inputId: activeInputId ?? undefined,
          ...financialWindow,
        });
        if (!active) return;
        setAnalytics(summary);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          setSession(null);
        }
      } finally {
        if (active) setLoadingAnalytics(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [session, network, activeProductId, activeInputId, financialWindow]);

  const refreshAlertFeed = useCallback(
    async (explicitIncludeDemo?: boolean) => {
      const ticket = alertGuard.begin();
      setLoadingAlerts(true);
      try {
        const [feed, pref] = await Promise.all([
          getAlertFeed(
            explicitIncludeDemo !== undefined
              ? { includeDemoSignals: explicitIncludeDemo }
              : undefined,
          ),
          explicitIncludeDemo === undefined
            ? getAlertPreferences().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (!ticket.isCurrent()) return;
        setAlertFeed(feed);
        if (pref) {
          setIncludeDemoSignals(pref.includeDemoSignals);
        }
      } catch {
        // Non-fatal
      } finally {
        if (ticket.isCurrent()) setLoadingAlerts(false);
      }
    },
    [alertGuard],
  );

  useEffect(() => {
    if (!session) {
      setAlertFeed(null);
      setIncludeDemoSignals(false);
      return;
    }
    void refreshAlertFeed();
  }, [session, network, refreshAlertFeed]);

  const handleToggleDemoSignals = useCallback(
    async (next: boolean) => {
      const sessionTicket = sessionGuard.capture();
      const prev = includeDemoSignals;
      setIncludeDemoSignals(next);
      setTogglingDemoSignals(true);
      try {
        if (session?.user.role === "OWNER") {
          const updated = await updateAlertPreferences({
            includeDemoSignals: next,
          });
          if (!sessionTicket.isCurrent()) return;
          setIncludeDemoSignals(updated.includeDemoSignals);
          await loadWorkspaceNetwork(false);
          if (!sessionTicket.isCurrent()) return;
          await refreshAlertFeed();
        } else {
          await refreshAlertFeed(next);
        }
      } catch (err) {
        if (!sessionTicket.isCurrent()) return;
        setIncludeDemoSignals(prev);
        setBannerError(
          err instanceof Error
            ? err.message
            : "Failed to update demo risk corridor preference.",
        );
      } finally {
        if (sessionTicket.isCurrent()) {
          setTogglingDemoSignals(false);
        }
      }
    },
    [session, includeDemoSignals, sessionGuard, loadWorkspaceNetwork, refreshAlertFeed],
  );

  const handleAcknowledgeAlert = useCallback(
    async (
      signalId: string,
      status: "ACKNOWLEDGED" | "MUTED",
      reason?: AlertAckReason | null,
    ) => {
      const sessionTicket = sessionGuard.capture();
      try {
        await acknowledgeAlert(signalId, { status, reason: reason ?? null });
        if (!sessionTicket.isCurrent()) return;
        await refreshAlertFeed();
      } catch (err) {
        if (!sessionTicket.isCurrent()) return;
        setBannerError(
          err instanceof Error ? err.message : "Failed to update alert status.",
        );
      }
    },
    [refreshAlertFeed, sessionGuard],
  );

  const handleTriggerAlertSweep = useCallback(async () => {
    const sessionTicket = sessionGuard.capture();
    setSweepingAlerts(true);
    try {
      await triggerAlertSweep();
      if (!sessionTicket.isCurrent()) return;
      await Promise.all([loadWorkspaceNetwork(false), refreshAlertFeed()]);
    } catch (err) {
      if (!sessionTicket.isCurrent()) return;
      setBannerError(
        err instanceof Error
          ? err.message
          : "Failed to run live disruption sweep.",
      );
    } finally {
      if (sessionTicket.isCurrent()) setSweepingAlerts(false);
    }
  }, [loadWorkspaceNetwork, refreshAlertFeed, sessionGuard]);

  const resetTenantState = () => {
    sessionGuard.invalidate();
    networkGuard.invalidate();
    alertGuard.invalidate();
    declarationsGuard.invalidate();
    setNetwork(EMPTY_NETWORK);
    setInvitations([]);
    setDeclarations([]);
    setDeclarationsLoadStatus("loading");
    setDeclarationSaveError(null);
    setAlertFeed(null);
    setAnalytics(null);
    setLoadingNetwork(false);
    setLoadingAlerts(false);
    setLoadingAnalytics(false);
    setSweepingAlerts(false);
    setBusy(false);
  };

  const handleAuthenticated = (me: AuthMeResponse) => {
    resetTenantState();
    setSession(me);
    setBannerError(null);
    void loadWorkspaceNetwork(true);
    void loadDeclarations();
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    resetTenantState();
    try {
      await logout();
    } catch {
      // Clear local session regardless of network hiccup
    } finally {
      setLoggingOut(false);
      setSession(null);
      resetTenantState();
      setSimulatorOpen(false);
      setAlertsDrawerOpen(false);
      setActiveProductId(null);
      setActiveInputId(null);
      setSelectedFacilityId(null);
      setSelectedLaneId(null);
      setMapMode("inspect");
    }
  };

  const handleSelectProduct = (productId: string | null) => {
    setActiveProductId(productId);
    if (productId !== null && activeInputId !== null) {
      const inputBelongs = network.inputs.some(
        (i) => i.inputId === activeInputId && i.productId === productId,
      );
      if (!inputBelongs) {
        setActiveInputId(null);
      }
    }
  };

  const handleSeedDemo = async () => {
    const sessionTicket = sessionGuard.capture();
    setSeedingDemo(true);
    setBannerError(null);
    try {
      const seeded = await seedDemo();
      if (!sessionTicket.isCurrent()) return;
      networkGuard.invalidate();
      setLoadingNetwork(false);
      setNetwork(seeded);
      setActiveProductId(null);
      setActiveInputId(null);
      setSelectedFacilityId(null);
      setSelectedLaneId(null);
      setFitTrigger((n) => n + 1);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : "Failed to load demo scenario.",
      );
    } finally {
      setSeedingDemo(false);
    }
  };

  const makeCommit = (sessionTicket: RequestTicket) => (apply: () => void) => {
    if (!sessionTicket.isCurrent()) return;
    networkGuard.invalidate();
    setLoadingNetwork(false);
    apply();
  };

  /**
   * Runs a workspace mutation and returns `true` ONLY when the server confirms
   * success in the current session. Returns `false` on any validation/network
   * failure so calling forms preserve user-entered drafts (#47B).
   */
  const runMutation = async (
    fn: (commit: (apply: () => void) => void) => Promise<void>,
  ): Promise<boolean> => {
    const sessionTicket = sessionGuard.capture();
    setBusy(true);
    setBannerError(null);
    try {
      await fn(makeCommit(sessionTicket));
      return sessionTicket.isCurrent();
    } catch (err) {
      if (!sessionTicket.isCurrent()) return false;
      if (err instanceof ApiError && err.status === 401) {
        setSession(null);
        return false;
      }
      setBannerError(
        err instanceof Error ? err.message : "Action failed. Please try again.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFacility = (input: CreateFacilityInput) =>
    runMutation(async (commit) => {
      const created = await createFacility(input);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          facilities: [...prev.facilities, created],
        }));
        setSelectedFacilityId(created.facilityId);
      });
    });

  const handleUpdateFacility = (
    facilityId: string,
    input: UpdateFacilityInput,
  ) =>
    runMutation(async (commit) => {
      const updated = await updateFacility(facilityId, input);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          facilities: prev.facilities.map((f) =>
            f.facilityId === facilityId ? updated : f,
          ),
        }));
      });
      if (input.lat !== undefined || input.lng !== undefined) {
        const refreshed = await getNetwork();
        commit(() => setNetwork(refreshed));
      }
    });

  const handleDeleteFacility = (facilityId: string) =>
    runMutation(async (commit) => {
      await deleteFacility(facilityId);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          facilities: prev.facilities.filter(
            (f) => f.facilityId !== facilityId,
          ),
          lanes: prev.lanes.filter(
            (l) =>
              l.fromFacilityId !== facilityId && l.toFacilityId !== facilityId,
          ),
        }));
        if (selectedFacilityId === facilityId) {
          setSelectedFacilityId(null);
        }
      });
    });

  const handleCreateLane = (input: CreateSupplyLaneInput) =>
    runMutation(async (commit) => {
      const created = await createLane(input);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          lanes: [...prev.lanes, created],
        }));
        setSelectedLaneId(created.laneId);
      });
    });

  const handleUpdateLane = (laneId: string, input: UpdateSupplyLaneInput) =>
    runMutation(async (commit) => {
      const updated = await updateLane(laneId, input);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          lanes: prev.lanes.map((l) => (l.laneId === laneId ? updated : l)),
        }));
      });
    });

  const handleDeleteLane = (laneId: string) =>
    runMutation(async (commit) => {
      await deleteLane(laneId);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          lanes: prev.lanes.filter((l) => l.laneId !== laneId),
        }));
        if (selectedLaneId === laneId) {
          setSelectedLaneId(null);
        }
      });
    });

  const handleCreateProduct = (input: CreateProductInput) =>
    runMutation(async (commit) => {
      const created = await createProduct(input);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          products: [...prev.products, created],
        }));
      });
    });

  const handleDeleteProduct = (productId: string) =>
    runMutation(async (commit) => {
      await deleteProduct(productId);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          products: prev.products.filter((p) => p.productId !== productId),
          inputs: prev.inputs.map((i) =>
            i.productId === productId ? { ...i, productId: null } : i,
          ),
        }));
        if (activeProductId === productId) {
          setActiveProductId(null);
        }
      });
    });

  const handleCreateSupplyInput = async (
    input: CreateSupplyInputInput,
  ): Promise<SupplyInput | null> => {
    let createdResult: SupplyInput | null = null;
    const ok = await runMutation(async (commit) => {
      const created = await createSupplyInput(input);
      createdResult = created;
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          inputs: [...prev.inputs, created],
        }));
      });
    });
    return ok ? createdResult : null;
  };

  const handleDeleteSupplyInput = (inputId: string) =>
    runMutation(async (commit) => {
      await deleteSupplyInput(inputId);
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          inputs: prev.inputs.filter((i) => i.inputId !== inputId),
          lanes: prev.lanes.map((l) =>
            l.inputId === inputId ? { ...l, inputId: null } : l,
          ),
        }));
        if (activeInputId === inputId) {
          setActiveInputId(null);
        }
      });
    });

  const handleLinkMaterialToProduct = (inputId: string, productId: string) =>
    runMutation(async (commit) => {
      const updated = await updateSupplyInput(inputId, { productId });
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          inputs: prev.inputs.map((input) => (input.inputId === inputId ? updated : input)),
        }));
      });
    });

  const handleApplyAllocationSplits = (
    splits: ReadonlyArray<{ laneId: string; allocationSplitPct: number }>,
  ) =>
    runMutation(async (commit) => {
      const result = await applyAllocationSplits(splits);
      const updatedLaneById = new Map(result.lanes.map((l) => [l.laneId, l]));
      const updatedLineById = new Map(
        result.contractLines.map((cl) => [cl.contractLineId, cl]),
      );
      commit(() => {
        setNetwork((prev) => ({
          ...prev,
          lanes: prev.lanes.map((l) => updatedLaneById.get(l.laneId) ?? l),
          contractLines: (prev.contractLines ?? []).map(
            (cl) => updatedLineById.get(cl.contractLineId) ?? cl,
          ),
        }));
      });
    });

  const handleCreateInvite = async (
    input: CreateInviteInput,
  ): Promise<CreateInviteResponse | null> => {
    const sessionTicket = sessionGuard.capture();
    setBusy(true);
    setBannerError(null);
    try {
      const result = await createInvite(input);
      if (!sessionTicket.isCurrent()) return null;
      setInvitations((prev) => [result.invitation, ...prev]);
      return result;
    } catch (err) {
      if (!sessionTicket.isCurrent()) return null;
      if (err instanceof ApiError && err.status === 401) {
        setSession(null);
        return null;
      }
      setBannerError(
        err instanceof Error
          ? err.message
          : "Failed to create partner invitation.",
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  /**
   * Saves a private supplier/buyer declaration. Returns `true` ONLY when the
   * server confirms success in the current session, so the form preserves its
   * draft on any failure (#47B convention).
   */
  const handleCreateDeclaration = async (
    input: CreateRelationshipDeclarationInput,
  ): Promise<boolean> => {
    const sessionTicket = sessionGuard.capture();
    setBusy(true);
    setBannerError(null);
    setDeclarationSaveError(null);
    try {
      const created = await createRelationshipDeclaration(input);
      if (!sessionTicket.isCurrent()) return false;
      // The list guard is deliberately left alone: a list GET still in flight
      // keeps its ticket and is reconciled by mergeDeclarations when it
      // resolves, so a pre-save response cannot drop this row and a post-save
      // response dedupes by declarationId. Session isolation is unchanged —
      // resetTenantState() invalidates the guard on login/logout.
      setDeclarations((prev) => [
        created,
        ...prev.filter((d) => d.declarationId !== created.declarationId),
      ]);
      setDeclarationsLoadStatus("ready");
      return true;
    } catch (err) {
      if (!sessionTicket.isCurrent()) return false;
      if (err instanceof ApiError && err.status === 401) {
        setSession(null);
        return false;
      }
      const message =
        err instanceof Error
          ? err.message
          : "Failed to save the company. Please try again.";
      setDeclarationSaveError(message);
      setBannerError(message);
      return false;
    } finally {
      // Only the session that started the save may clear its busy flag; a
      // stale save settling after a logout/login must not change the new
      // session's busy status (resetTenantState clears it on tenant change).
      if (sessionTicket.isCurrent()) setBusy(false);
    }
  };

  const clearInviteQueryParam = () => {
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("invite")) {
        url.searchParams.delete("invite");
        window.history.replaceState({}, "", url.toString());
      }
    }
  };

  if (bootstrapping) {
    return (
      <div className="h-screen bg-kulgo-canvas text-[#11181C] dark:text-slate-200 flex flex-col items-center justify-center gap-3">
        <div className="h-10 w-10 rounded-xl bg-[#E6F4EF] border border-[#B3DFD0] text-[#047857] dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-400 flex items-center justify-center">
          <Globe2 className="h-5 w-5" />
        </div>
        <div className="flex items-center gap-2 text-sm text-[#59656C] dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-[#047857] dark:text-emerald-400" />
          <span>Initializing Kulgo workspace...</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  const { unreadRedCount, unreadAmberCount } = countUnreadMatchedAlerts(alertFeed);
  const isDemoWorkspace = network.products.some(
    (p) => p.sku === "KUL-PX-01" || p.name === "Product X",
  );
  const handleOpenProductBuyerLinker = () => {
    setSimulatorOpen(false);
    setSimulatorAlternativePreset(null);
    setSelectedFacilityId(null);
    setSelectedLaneId(null);
    setOpenProductsPanelTrigger((n) => n + 1);
    navigateToPage("hub");
  };
  const handleOpenInboundRoute = (lane: SupplyLane) => {
    setSimulatorOpen(false);
    setSimulatorAlternativePreset(null);
    setSelectedFacilityId(lane.toFacilityId);
    setSelectedLaneId(lane.laneId);
    navigateToPage("hub");
  };

  return (
    <PendingContractSavesProvider key={`${session.organization.orgId}:${session.user.userId}`}>
    <div className="h-screen w-screen flex overflow-hidden bg-kulgo-canvas text-[#11181C] dark:bg-slate-950 dark:text-slate-100">
      {/* Slim Persistent Left Icon-Rail (collapses to drawer below md) */}
      <AppShellNav
        activePage={activePage}
        onSelectPage={navigateToPage}
        collapsed={navCollapsed}
        onToggleCollapse={handleToggleNavCollapse}
        mobileOpen={mobileNavOpen}
        onCloseMobile={closeMobileNav}
        returnFocusRef={mobileNavToggleRef}
        onOpenImportExport={() => openImportExport()}
        onSeedDemo={() => void handleSeedDemo()}
        seedingDemo={seedingDemo}
        hasNetworkData={network.facilities.length > 0}
        isDemoWorkspace={isDemoWorkspace}
        unreadAlertCount={unreadRedCount + unreadAmberCount}
      />

      {/* Right Main Column: Minimal Top Context Bar + Active Page */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        <TopContextBar
          organization={session.organization}
          user={session.user}
          products={network.products}
          inputs={network.inputs}
          activeProductId={activeProductId}
          activeInputId={activeInputId}
          onSelectProduct={handleSelectProduct}
          onSelectInput={setActiveInputId}
          financialViewMode={financialViewMode}
          onChangeFinancialViewMode={setFinancialViewMode}
          periodWindowPreset={periodWindowPreset}
          onChangePeriodWindowPreset={setPeriodWindowPreset}
          unreadRedCount={unreadRedCount}
          unreadAmberCount={unreadAmberCount}
          alertsOpen={alertsDrawerOpen}
          onToggleAlerts={() => setAlertsDrawerOpen((v) => !v)}
          onOpenAcceptInvite={() => setAcceptInviteOpen(true)}
          onLogout={() => void handleLogout()}
          loggingOut={loggingOut}
          mobileNavOpen={mobileNavOpen}
          onToggleMobileNav={() => setMobileNavOpen((v) => !v)}
          mobileNavToggleRef={mobileNavToggleRef}
        />

        {bannerError && (
          <div className="shrink-0 bg-[#FDF2F2] border-b border-[#F6C8C4] text-[#B42318] dark:bg-red-950/90 dark:border-red-800 dark:text-red-200 px-4 py-2 text-xs flex items-center justify-between gap-2 z-20">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-[#B42318] dark:text-red-400 shrink-0" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="p-0.5 rounded hover:bg-[#F6C8C4]/50 dark:hover:bg-red-900/60 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Active Page Canvas */}
        <main className="relative flex-1 flex min-h-0 overflow-hidden">
          {loadingNetwork && (
            <div className="pointer-events-none absolute top-3 left-3 z-20 inline-flex items-center gap-2 rounded-lg border border-[#E2E5E1] bg-white/95 text-[#11181C] shadow-sm dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-300 px-3 py-1.5 text-xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#047857] dark:text-emerald-400" />
              <span>Syncing network...</span>
            </div>
          )}

          {/* PAGE 1: Network Hub */}
          {activePage === "hub" && (
            <NetworkHubPage
              products={network.products}
              inputs={network.inputs}
              facilities={filtered.facilities}
              allFacilities={network.facilities}
              lanes={filtered.lanes}
              allLanes={network.lanes}
              openProductsPanelTrigger={openProductsPanelTrigger}
              contracts={network.contracts ?? []}
              contractLines={network.contractLines ?? []}
              invitations={invitations}
              analytics={analytics}
              userRole={session.user.role}
              busy={busy}
              declarations={declarations}
              declarationsLoadStatus={declarationsLoadStatus}
              declarationSaveError={declarationSaveError}
              onRetryDeclarations={() => void loadDeclarations()}
              onCreateDeclaration={handleCreateDeclaration}
              seedingDemo={seedingDemo}
              selectedFacilityId={selectedFacilityId}
              selectedLaneId={selectedLaneId}
              onSelectFacility={(facilityId) => {
                setSelectedFacilityId(facilityId);
                setSelectedLaneId(null);
              }}
              onViewFacilityOnMap={(facilityId) => {
                setSelectedFacilityId(facilityId);
                setMapViewMode("map");
                navigateToPage("map");
              }}
              onOpenDirectory={(cap) => {
                setDirectoryFacilityContext(null);
                setDirectoryInitialCapability(cap ?? "");
                setDirectoryOpen(true);
              }}
              onOpenFacilityAlternatives={(facilityId, facilityName) => {
                setDirectoryFacilityContext({ facilityId, facilityName });
                setDirectoryOpen(true);
              }}
              onOpenImportExport={() => openImportExport()}
              onSeedDemo={() => void handleSeedDemo()}
              onCreateFacility={handleCreateFacility}
              onUpdateFacility={handleUpdateFacility}
              onDeleteFacility={handleDeleteFacility}
              onCreateLane={handleCreateLane}
              onUpdateLane={handleUpdateLane}
              onApplyAllocationSplits={handleApplyAllocationSplits}
              onDeleteLane={handleDeleteLane}
              onCreateProduct={handleCreateProduct}
              onDeleteProduct={handleDeleteProduct}
              onCreateSupplyInput={handleCreateSupplyInput}
              onLinkMaterialToProduct={handleLinkMaterialToProduct}
              onDeleteSupplyInput={handleDeleteSupplyInput}
              onCreateInvite={handleCreateInvite}
              onContractsChanged={() => loadWorkspaceNetwork(false)}
            />
          )}

          {/* PAGE 2: Strategy-Game Supply Map (+ Logical Graph toggle) */}
          {activePage === "map" && (
            <div className="relative flex-1 flex min-h-0 overflow-hidden">
              {mapViewMode === "map" ? (
                <>
                  <SupplyMap
                    facilities={filtered.facilities}
                    allFacilities={network.facilities}
                    lanes={filtered.lanes}
                    allLanes={network.lanes}
                    inputs={network.inputs}
                    products={network.products}
                    activeProductId={activeProductId}
                    riskSignals={network.riskSignals}
                    analytics={analytics}
                    selectedFacilityId={selectedFacilityId}
                    selectedLaneId={selectedLaneId}
                    mapMode={mapMode}
                    refiningFacilityName={null}
                    fitTrigger={fitTrigger}
                    onSelectFacility={(facilityId) => {
                      setSelectedFacilityId(facilityId);
                      setSelectedLaneId(null);
                    }}
                    onSelectLane={(laneId) => {
                      setSelectedLaneId(laneId);
                      setSelectedFacilityId(null);
                    }}
                    onMapPickCoordinates={() => {
                      setMapMode("inspect");
                    }}
                    onCancelMapMode={() => setMapMode("inspect")}
                    onAcknowledgeSignal={handleAcknowledgeAlert}
                    onToggleLogicalGraph={() => setMapViewMode("graph")}
                    onOpenSimulator={() => setSimulatorOpen(true)}
                    onInspectLaneInHub={(lane) => {
                      setSelectedFacilityId(lane.fromFacilityId);
                      setSelectedLaneId(lane.laneId);
                      navigateToPage("hub");
                    }}
                    onOpenProductBuyerLinker={handleOpenProductBuyerLinker}
                  />
                  {(() => {
                    const selectedMapFacility = selectedFacilityId
                      ? filtered.facilities.find(
                          (f) => f.facilityId === selectedFacilityId,
                        ) ?? null
                      : null;
                    return selectedMapFacility ? (
                      <NodeInspectorDrawer
                        facility={selectedMapFacility}
                        allFacilities={filtered.facilities}
                        lanes={filtered.lanes}
                        inputs={network.inputs}
                        products={network.products}
                        contracts={network.contracts ?? []}
                        contractLines={network.contractLines ?? []}
                        invitations={invitations}
                        analytics={analytics}
                        userRole={session.user.role}
                        busy={busy}
                        initialLaneId={selectedLaneId}
                        overlayBelowWide
                        onClose={() => setSelectedFacilityId(null)}
                        onViewOnMap={(facilityId) => {
                          setSelectedFacilityId(facilityId);
                          setFitTrigger((n) => n + 1);
                        }}
                        onOpenDirectory={(cap) => {
                          setDirectoryFacilityContext(null);
                          setDirectoryInitialCapability(cap ?? "");
                          setDirectoryOpen(true);
                        }}
                        onOpenFacilityAlternatives={(facilityId, facilityName) => {
                          setDirectoryFacilityContext({
                            facilityId,
                            facilityName,
                          });
                          setDirectoryOpen(true);
                        }}
                        onUpdateFacility={handleUpdateFacility}
                        onDeleteFacility={handleDeleteFacility}
                        onCreateLane={handleCreateLane}
                        onUpdateLane={handleUpdateLane}
                        onCreateSupplyInput={handleCreateSupplyInput}
                        onApplyAllocationSplits={handleApplyAllocationSplits}
                        onDeleteLane={handleDeleteLane}
                        onCreateInvite={handleCreateInvite}
                        onContractsChanged={() => loadWorkspaceNetwork(false)}
                      />
                    ) : null;
                  })()}
                </>
              ) : (
                <div className="relative flex-1 flex min-h-0">
                  <LogicalGraphView
                    products={network.products}
                    inputs={filtered.inputs}
                    facilities={filtered.facilities}
                    lanes={filtered.lanes}
                    activeProductId={activeProductId}
                    activeInputId={activeInputId}
                    selectedFacilityId={selectedFacilityId}
                    selectedLaneId={selectedLaneId}
                    onSelectProduct={handleSelectProduct}
                    onSelectInput={setActiveInputId}
                    onSelectFacility={(facilityId) => {
                      setSelectedFacilityId(facilityId);
                      navigateToPage("hub");
                    }}
                    onSelectLane={(laneId) => {
                      const lane = network.lanes.find(
                        (l) => l.laneId === laneId,
                      );
                      if (lane) {
                        setSelectedFacilityId(lane.fromFacilityId);
                        setSelectedLaneId(laneId);
                        navigateToPage("hub");
                      }
                    }}
                    onBackToMap={() => setMapViewMode("map")}
                    onOpenSimulator={() => setSimulatorOpen(true)}
                  />
                </div>
              )}
            </div>
          )}

          {/* PAGE 3: Executive Dashboard */}
          {activePage === "dashboard" && (
            <ExecutiveDashboardPage
              analytics={analytics}
              loading={loadingAnalytics}
              organization={session.organization}
              facilities={network.facilities}
              mappedRoutesCount={filtered.lanes.length}
              activeProductId={activeProductId}
              activeInputId={activeInputId}
              financialViewMode={financialViewMode}
              periodWindowLabel={periodWindowBounds.label}
              periodWindowShortLabel={
                PERIOD_WINDOW_PRESETS.find((p) => p.id === periodWindowPreset)
                  ?.shortLabel
              }
              windowStart={financialWindow.windowStart}
              windowEndExclusive={financialWindow.windowEndExclusive}
              activeRedDisruptions={unreadRedCount}
              activeAmberDisruptions={unreadAmberCount}
              demoMatchedDisruptions={countDemoMatchedAlerts(alertFeed)}
              onSelectFacility={(facilityId) => {
                setSelectedFacilityId(facilityId);
                navigateToPage("hub");
              }}
              onOpenSimulator={() => setSimulatorOpen(true)}
              onOpenDirectory={(cap) => {
                setDirectoryInitialCapability(cap ?? "");
                setDirectoryOpen(true);
              }}
              onOpenImportExport={openImportExport}
              onOpenSettings={() => navigateToPage("settings")}
            />
          )}

          {/* PAGE 4: User & Organization Settings */}
          {activePage === "settings" && (
            settingsHydrating ? (
              <p role="status" className="p-4 text-sm">Loading organization settings…</p>
            ) : (
              <SettingsPage
                currentUser={session.user}
                organization={session.organization}
                onUpdated={(updatedOrg) => {
                  setSession((prev) =>
                    prev ? { ...prev, organization: updatedOrg } : prev,
                  );
                }}
              />
            )
          )}

          {/* Live Alerts Slide-Over Drawer (triggered by TopContextBar Alert Bell) */}
          {alertsDrawerOpen && (
            <aside
              data-testid="live-alerts-drawer"
              aria-label="Live disruption alerts"
              className="absolute top-0 right-0 bottom-0 w-full max-w-md z-30 border-l border-[#E2E5E1] bg-white/98 dark:border-slate-800 dark:bg-slate-950/98 shadow-2xl flex flex-col"
            >
              <div className="px-4 py-3 border-b border-[#E2E5E1] dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#11181C] dark:text-slate-200">
                  Live Disruption Alerts
                </span>
                <button
                  type="button"
                  aria-label="Close live alerts"
                  onClick={() => setAlertsDrawerOpen(false)}
                  className="p-1 rounded text-[#59656C] hover:text-[#11181C] hover:bg-[#ECEEEB] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                <LiveAlertsPanel
                  feed={alertFeed}
                  loading={loadingAlerts}
                  sweeping={sweepingAlerts}
                  userRole={session.user.role}
                  facilities={network.facilities}
                  lanes={network.lanes}
                  products={network.products}
                  inputs={network.inputs}
                  includeDemoSignals={includeDemoSignals}
                  togglingDemoSignals={togglingDemoSignals}
                  onToggleDemoSignals={handleToggleDemoSignals}
                  onAcknowledge={handleAcknowledgeAlert}
                  onTriggerSweep={handleTriggerAlertSweep}
                  onOpenSettings={() => {
                    setAlertsDrawerOpen(false);
                    navigateToPage("settings");
                  }}
                  onSelectFacility={(facilityId) => {
                    setAlertsDrawerOpen(false);
                    setSelectedFacilityId(facilityId);
                    navigateToPage("hub");
                  }}
                  onSelectLane={(laneId) => {
                    const lane = network.lanes.find((l) => l.laneId === laneId);
                    setAlertsDrawerOpen(false);
                    if (lane) {
                      setSelectedFacilityId(lane.fromFacilityId);
                      setSelectedLaneId(laneId);
                      navigateToPage("hub");
                    }
                  }}
                  onOpenProductBuyerLinker={handleOpenProductBuyerLinker}
                />
              </div>
            </aside>
          )}
        </main>
      </div>

      {/* Global Drawers & Modals */}
      <WhatIfSimulatorDrawer
        open={simulatorOpen}
        lanes={filtered.lanes}
        allLanes={network.lanes}
        facilities={network.facilities}
        inputs={network.inputs}
        products={network.products}
        activeProductId={activeProductId}
        activeInputId={activeInputId}
        financialViewMode={financialViewMode}
        initialAlternativePreset={simulatorAlternativePreset}
        onOpenProductBuyerLinker={handleOpenProductBuyerLinker}
        onOpenInboundRoute={handleOpenInboundRoute}
        onClose={() => {
          setSimulatorOpen(false);
          setSimulatorAlternativePreset(null);
        }}
      />

      <AcceptInviteModal
        open={acceptInviteOpen && session.user.role === "OWNER"}
        initialToken={pendingInviteToken}
        organization={session.organization}
        onClose={() => {
          setAcceptInviteOpen(false);
          setPendingInviteToken("");
          clearInviteQueryParam();
        }}
        onAccepted={(result) => {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  organization: {
                    ...prev.organization,
                    openToNewBuyers: result.organization.openToNewBuyers,
                    capabilities: result.organization.capabilities,
                  },
                }
              : prev,
          );
          setPendingInviteToken("");
          clearInviteQueryParam();
          void loadWorkspaceNetwork(false);
        }}
      />

      <AlternativeDirectoryModal
        open={directoryOpen}
        initialCapability={directoryInitialCapability}
        facilityId={directoryFacilityContext?.facilityId ?? null}
        facilityName={directoryFacilityContext?.facilityName ?? null}
        onTestInWhatIf={(preset) => {
          setDirectoryOpen(false);
          setSimulatorAlternativePreset(preset);
          setSimulatorOpen(true);
        }}
        onClose={() => {
          setDirectoryOpen(false);
          setDirectoryFacilityContext(null);
        }}
      />

      <ImportExportModal
        open={importExportOpen}
        tab={importExportTab}
        onTabChange={setImportExportTab}
        organization={session.organization}
        facilities={network.facilities}
        lanes={network.lanes}
        inputs={network.inputs}
        products={network.products}
        activeProductId={activeProductId}
        activeInputId={activeInputId}
        financialWindow={financialWindow}
        onOpenProductBuyerLinker={handleOpenProductBuyerLinker}
        onOpenInboundRoute={handleOpenInboundRoute}
        onOpenHub={() => navigateToPage("hub")}
        onClose={() => setImportExportOpen(false)}
        onImported={() => loadWorkspaceNetwork(true)}
        onOpenMap={() => {
          setMapViewMode("map");
          navigateToPage("map");
        }}
      />
    </div>
    </PendingContractSavesProvider>
  );
}
