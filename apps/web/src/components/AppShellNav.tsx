import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Database,
  Globe2,
  Network,
  Settings,
  Upload,
} from "lucide-react";
import { ThemeSwitcher } from "./ThemeSwitcher.js";

export type AppPage = "hub" | "map" | "dashboard" | "settings";

export interface AppShellNavProps {
  activePage: AppPage;
  onSelectPage: (page: AppPage) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenImportExport: () => void;
  onSeedDemo: () => void;
  seedingDemo: boolean;
  hasNetworkData: boolean;
  isDemoWorkspace?: boolean;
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
  onOpenImportExport,
  onSeedDemo,
  seedingDemo,
  hasNetworkData,
  isDemoWorkspace = false,
}: AppShellNavProps) {
  return (
    <aside
      aria-label="Primary navigation"
      className={`shrink-0 flex flex-col border-r border-[#E2E5E1] dark:border-slate-800/90 bg-kulgo-rail transition-all duration-200 z-30 ${
        collapsed ? "w-16" : "w-64"
      }`}
    >
      {/* Brand Header */}
      <div className="h-14 px-3 flex items-center justify-between border-b border-[#E2E5E1] dark:border-slate-800/90">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-7 w-7 rounded-md bg-white border border-[#C7CDC5] dark:bg-slate-900 dark:border-slate-700 flex items-center justify-center shrink-0">
            <span className="text-xs font-bold tracking-tight text-[#047857] dark:text-emerald-400 font-mono">
              K
            </span>
          </div>
          {!collapsed && (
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
          className="p-1 rounded-md text-[#59656C] hover:text-[#11181C] hover:bg-white/80 dark:text-slate-500 dark:hover:text-slate-200 dark:hover:bg-slate-800/70 cursor-pointer transition"
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* 4-Page Navigation Links */}
      <nav className="flex-1 p-2 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              aria-current={isActive ? "page" : undefined}
              title={collapsed ? `${item.label} — ${item.description}` : undefined}
              onClick={() => onSelectPage(item.id)}
              className={`w-full flex items-center gap-3 rounded-md px-2.5 py-2 text-left transition cursor-pointer ${
                isActive
                  ? "bg-white text-[#11181C] border-l-2 border-[#047857] shadow-xs dark:bg-slate-800/85 dark:text-slate-100 dark:border-emerald-400 dark:shadow-none"
                  : "text-[#59656C] hover:text-[#11181C] hover:bg-white/70 border-l-2 border-transparent dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-900/80"
              } ${collapsed ? "justify-center border-l-0" : ""}`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive
                    ? "text-[#047857] dark:text-emerald-400"
                    : "text-[#59656C] dark:text-slate-500"
                }`}
              />
              {!collapsed && (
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
        <ThemeSwitcher variant={collapsed ? "collapsed" : "compact"} />

        <button
          type="button"
          onClick={onOpenImportExport}
          title={collapsed ? "Import / Export Workspace" : undefined}
          className={`w-full flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-[#2C363C] hover:text-[#11181C] hover:bg-white border border-transparent hover:border-[#E2E5E1] dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-900 dark:hover:border-slate-800 transition cursor-pointer ${
            collapsed ? "justify-center" : ""
          }`}
        >
          <Upload className="h-3.5 w-3.5 shrink-0 text-[#59656C] dark:text-slate-400" />
          {!collapsed && <span className="truncate">Import / Export</span>}
        </button>

        {hasNetworkData && !isDemoWorkspace && !collapsed && (
          <button
            type="button"
            data-testid="sidebar-seed-demo-btn"
            disabled={seedingDemo}
            onClick={onSeedDemo}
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
  );
}
