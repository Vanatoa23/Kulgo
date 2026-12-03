import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Database,
  Globe2,
  Network,
  Settings,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, type RefObject } from "react";
import { ThemeSwitcher } from "./ThemeSwitcher.js";

export type AppPage = "hub" | "map" | "dashboard" | "settings";

export interface AppShellNavProps {
  activePage: AppPage;
  onSelectPage: (page: AppPage) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onOpenImportExport: () => void;
  onSeedDemo: () => void;
  seedingDemo: boolean;
  hasNetworkData: boolean;
  unreadAlertCount: number;
}

const NAV_ITEMS: ReadonlyArray<{
  id: AppPage;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof Network;
}> = [
  {
    id: "hub",
    label: "Network Hub",
    shortLabel: "Hub",
    description: "Suppliers, Facilities & Clients",
    icon: Network,
  },
  {
    id: "map",
    label: "Supply Map",
    shortLabel: "Map",
    description: "Geospatial Supply Network",
    icon: Globe2,
  },
  {
    id: "dashboard",
    label: "Dashboard",
    shortLabel: "Dashboard",
    description: "Financial Risk, ESG & Compliance",
    icon: BarChart3,
  },
  {
    id: "settings",
    label: "Settings",
    shortLabel: "Settings",
    description: "Profile, Org, Team & Audit Log",
    icon: Settings,
  },
];

export function AppShellNav({
  activePage,
  onSelectPage,
  collapsed,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  returnFocusRef,
  onOpenImportExport,
  onSeedDemo,
  seedingDemo,
  hasNetworkData,
}: AppShellNavProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileOpenRef = useRef(false);

  useEffect(() => {
    if (mobileOpen && !wasMobileOpenRef.current) {
      closeBtnRef.current?.focus();
    } else if (!mobileOpen && wasMobileOpenRef.current) {
      returnFocusRef?.current?.focus();
    }
    wasMobileOpenRef.current = mobileOpen;
  }, [mobileOpen, returnFocusRef]);

  useEffect(() => {
    if (!mobileOpen || !onCloseMobile) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseMobile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const isCollapsed = collapsed && !mobileOpen;

  return (
    <>
      {mobileOpen && (
        <div
          aria-hidden="true"
          data-testid="mobile-nav-backdrop"
          onClick={() => onCloseMobile?.()}
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] md:hidden"
        />
      )}

      <aside
        id="primary-navigation-drawer"
        aria-label="Primary navigation"
        className={`shrink-0 flex-col border-r border-[#E2E5E1] dark:border-slate-800/90 bg-kulgo-rail transition-all duration-200 ${
          mobileOpen
            ? "fixed inset-y-0 left-0 z-50 flex w-64 shadow-2xl md:static md:z-30 md:shadow-none"
            : "hidden md:flex md:z-30"
        } ${collapsed ? "md:w-16" : "md:w-64"}`}
      >
        {/* Brand Header */}
        <div className="h-14 px-3 flex items-center justify-between border-b border-[#E2E5E1] dark:border-slate-800/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded-md bg-white border border-[#C7CDC5] dark:bg-slate-900 dark:border-slate-700 flex items-center justify-center shrink-0">
              <span className="text-xs font-bold tracking-tight text-[#047857] dark:text-emerald-400 font-mono">
                K
              </span>
            </div>
            {!isCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-semibold tracking-tight text-[#11181C] dark:text-slate-100 truncate">
                  Kulgo
                </div>
                <div className="text-[10px] uppercase tracking-wider text-[#59656C] dark:text-slate-500 truncate">
                  Risk &amp; ESG Terminal
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? "Expand navigation" : "Collapse navigation"}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            className="hidden md:inline-flex p-1 rounded-md text-[#59656C] hover:text-[#11181C] hover:bg-white/80 dark:text-slate-500 dark:hover:text-slate-200 dark:hover:bg-slate-800/70 cursor-pointer transition"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            data-testid="mobile-nav-close"
            aria-label="Close navigation menu"
            onClick={() => onCloseMobile?.()}
            className="md:hidden p-1.5 rounded-md text-[#59656C] hover:text-[#11181C] hover:bg-white/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/70 cursor-pointer transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4-Page Navigation Links */}
        <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-${item.id}`}
                aria-current={isActive ? "page" : undefined}
                title={isCollapsed ? `${item.label} — ${item.description}` : undefined}
                onClick={() => {
                  onSelectPage(item.id);
                  onCloseMobile?.();
                }}
                className={`w-full flex items-center gap-3 rounded-md px-2.5 py-2 text-left transition cursor-pointer ${
                  isActive
                    ? "bg-white text-[#11181C] border-l-2 border-[#047857] shadow-xs dark:bg-slate-800/85 dark:text-slate-100 dark:border-emerald-400 dark:shadow-none"
                    : "text-[#59656C] hover:text-[#11181C] hover:bg-white/70 border-l-2 border-transparent dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-900/80"
                } ${isCollapsed ? "justify-center border-l-0" : ""}`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive
                      ? "text-[#047857] dark:text-emerald-400"
                      : "text-[#59656C] dark:text-slate-500"
                  }`}
                />
                {!isCollapsed && (
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">
                      {item.label}
                    </div>
                    <div className="text-[10px] text-[#59656C] dark:text-slate-500 truncate">
                      {item.description}
                    </div>
                  </div>
                )}
              </button>
            );
          })}
        </nav>

        {/* Utility Footer Actions */}
        <div className="p-2 border-t border-[#E2E5E1] dark:border-slate-800/90 space-y-1.5">
          <ThemeSwitcher variant={isCollapsed ? "collapsed" : "compact"} />

          <button
            type="button"
            onClick={() => {
              onCloseMobile?.();
              onOpenImportExport();
            }}
            title={isCollapsed ? "Import / Export Workspace" : undefined}
            className={`w-full flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-[#2C363C] hover:text-[#11181C] hover:bg-white border border-transparent hover:border-[#E2E5E1] dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-900 dark:hover:border-slate-800 transition cursor-pointer ${
              isCollapsed ? "justify-center" : ""
            }`}
          >
            <Upload className="h-3.5 w-3.5 shrink-0 text-[#59656C] dark:text-slate-400" />
            {!isCollapsed && <span className="truncate">Import / Export</span>}
          </button>

          {hasNetworkData && !isCollapsed && (
            <button
              type="button"
              disabled={seedingDemo}
              onClick={() => {
                onCloseMobile?.();
                onSeedDemo();
              }}
              className="w-full flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[11px] text-[#59656C] hover:text-[#11181C] hover:bg-white dark:text-slate-500 dark:hover:text-slate-300 dark:hover:bg-slate-900 transition cursor-pointer disabled:opacity-50"
            >
              <Database className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {seedingDemo ? "Seeding..." : "Load Estonia Product X Demo"}
              </span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
