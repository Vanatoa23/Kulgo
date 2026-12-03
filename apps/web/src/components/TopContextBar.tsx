import type {
  FinancialViewMode,
  Organization,
  Product,
  SupplyInput,
  User,
} from "@kulgo/shared";
import {
  Bell,
  Building2,
  Clock,
  Filter,
  Link2,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import type { RefObject } from "react";

import { InfoTooltip } from "./InfoTooltip.js";
import {
  PERIOD_WINDOW_PRESETS,
  type PeriodWindowPreset,
} from "../lib/labels.js";

export interface TopContextBarProps {
  organization: Organization;
  user: User;
  products: readonly Product[];
  inputs: readonly SupplyInput[];
  activeProductId: string | null;
  activeInputId: string | null;
  onSelectProduct: (productId: string | null) => void;
  onSelectInput: (inputId: string | null) => void;
  financialViewMode: FinancialViewMode;
  onChangeFinancialViewMode: (mode: FinancialViewMode) => void;
  periodWindowPreset?: PeriodWindowPreset;
  onChangePeriodWindowPreset?: (preset: PeriodWindowPreset) => void;
  unreadRedCount: number;
  unreadAmberCount: number;
  alertsOpen: boolean;
  onToggleAlerts: () => void;
  onOpenAcceptInvite: () => void;
  onLogout: () => void;
  loggingOut: boolean;
  mobileNavOpen?: boolean;
  onToggleMobileNav?: () => void;
  mobileNavToggleRef?: RefObject<HTMLButtonElement | null>;
}

export function TopContextBar({
  organization,
  user,
  products,
  inputs,
  activeProductId,
  activeInputId,
  onSelectProduct,
  onSelectInput,
  financialViewMode,
  onChangeFinancialViewMode,
  periodWindowPreset = "90D",
  onChangePeriodWindowPreset,
  unreadRedCount,
  unreadAmberCount,
  alertsOpen,
  onToggleAlerts,
  onOpenAcceptInvite,
  onLogout,
  loggingOut,
  mobileNavOpen = false,
  onToggleMobileNav,
  mobileNavToggleRef,
}: TopContextBarProps) {
  const totalUnread = unreadRedCount + unreadAmberCount;
  const visibleInputs = activeProductId
    ? inputs.filter((i) => i.productId === activeProductId)
    : inputs;

  return (
    <header
      data-testid="top-context-bar"
      className="shrink-0 border-b border-[#E2E5E1] dark:border-slate-800/90 bg-kulgo-rail px-3 py-2 lg:py-0 lg:h-14 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 z-20"
    >
      {/* 1. Hamburger (mobile) + Org Badge */}
      <div className="order-1 flex items-center gap-2 min-w-0 flex-1">
        {onToggleMobileNav && (
          <button
            ref={mobileNavToggleRef}
            type="button"
            data-testid="mobile-nav-toggle"
            aria-label={
              mobileNavOpen ? "Close navigation menu" : "Open navigation menu"
            }
            aria-expanded={mobileNavOpen}
            aria-controls="primary-navigation-drawer"
            onClick={onToggleMobileNav}
            className="md:hidden shrink-0 inline-flex items-center justify-center rounded-md border border-[#E2E5E1] bg-white hover:bg-[#F9FAF8] text-[#11181C] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-200 p-1.5 cursor-pointer transition"
          >
            <Menu className="h-4 w-4" />
          </button>
        )}

        <div
          data-testid="top-org-badge"
          className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-md bg-white border border-[#E2E5E1] dark:bg-slate-900/90 dark:border-slate-800 min-w-0 max-w-full"
        >
          <Building2 className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-400 shrink-0" />
          <span
            title={organization.name}
            className="text-xs font-semibold text-[#11181C] dark:text-slate-100 truncate max-w-[120px] sm:max-w-[180px] lg:max-w-[240px]"
          >
            {organization.name}
          </span>
          <span
            title={`Headquarters country: ${organization.countryCode}`}
            className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border border-[#C7CDC5] bg-[#F4F5F3] text-[#11181C] dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300 shrink-0"
          >
            {organization.countryCode}
          </span>
          <span
            className={`hidden sm:inline-flex text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
              user.role === "OWNER"
                ? "bg-[#E6F4EF] text-[#046C4E] border border-[#B3DFD0] dark:bg-emerald-500/12 dark:text-emerald-300 dark:border-emerald-500/30"
                : "bg-[#F4F5F3] text-[#59656C] border border-[#E2E5E1] dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
            }`}
          >
            {user.role}
          </span>
        </div>
      </div>

      {/* 2. Product / Material Context Filter (wraps cleanly on mobile) */}
      {(products.length > 0 || inputs.length > 0) && (
        <div className="order-3 lg:order-2 flex items-center gap-1 bg-white border border-[#E2E5E1] dark:bg-slate-900/80 dark:border-slate-800 rounded-md px-2 py-1 min-w-0 max-w-full">
          <Filter className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-500 shrink-0" />
          <select
            aria-label="Filter by product"
            value={activeProductId ?? ""}
            onChange={(e) => onSelectProduct(e.target.value || null)}
            className="bg-transparent text-xs text-[#11181C] dark:text-slate-200 focus:outline-none cursor-pointer pr-0.5 min-w-0 max-w-[140px] lg:max-w-[115px] 2xl:max-w-[160px] truncate"
          >
            <option value="" className="bg-kulgo-surface text-kulgo-text-primary">
              All Products
            </option>
            {products.map((p) => (
              <option key={p.productId} value={p.productId} className="bg-kulgo-surface text-kulgo-text-primary">
                {p.name}
              </option>
            ))}
          </select>
          {visibleInputs.length > 0 && (
            <>
              <span className="text-[#C7CDC5] dark:text-slate-700 shrink-0">/</span>
              <select
                aria-label="Filter by material"
                value={activeInputId ?? ""}
                onChange={(e) => onSelectInput(e.target.value || null)}
                className="bg-transparent text-xs text-[#11181C] dark:text-slate-200 focus:outline-none cursor-pointer pr-0.5 min-w-0 max-w-[140px] lg:max-w-[115px] 2xl:max-w-[160px] truncate"
              >
                <option value="" className="bg-kulgo-surface text-kulgo-text-primary">
                  All Materials
                </option>
                {visibleInputs.map((inp) => (
                  <option key={inp.inputId} value={inp.inputId} className="bg-kulgo-surface text-kulgo-text-primary">
                    {inp.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {(activeProductId || activeInputId) && (
            <button
              type="button"
              aria-label="Clear product and material filters"
              onClick={() => {
                onSelectProduct(null);
                onSelectInput(null);
              }}
              className="p-0.5 rounded text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-white cursor-pointer shrink-0"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* 3. Global Time View Toggle (wraps cleanly on mobile, right-aligned on desktop) */}
      <div className="order-4 lg:order-3 inline-flex items-center gap-1 max-w-full">
        <div
          role="group"
          aria-label="Commercial time view"
          className="inline-flex flex-wrap lg:flex-nowrap items-center rounded-md border border-[#E2E5E1] bg-white dark:border-slate-800 dark:bg-slate-900/90 p-0.5 text-[11px] min-w-0"
        >
          <span className="px-1 text-[#59656C] dark:text-slate-500 flex items-center shrink-0">
            <Clock className="h-3 w-3" />
          </span>
          <button
            type="button"
            data-testid="time-view-run-rate"
            onClick={() => onChangeFinancialViewMode("RUN_RATE")}
            className={`px-2 py-1 rounded font-medium transition cursor-pointer whitespace-nowrap ${
              financialViewMode === "RUN_RATE"
                ? "bg-[#E6F4EF] text-[#046C4E] border border-[#B3DFD0] dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700"
                : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 border border-transparent"
            }`}
          >
            Current Run-Rate
          </button>
          <button
            type="button"
            data-testid="time-view-period-window"
            onClick={() => onChangeFinancialViewMode("PERIOD_WINDOW")}
            className={`px-2 py-1 rounded font-medium transition cursor-pointer whitespace-nowrap ${
              financialViewMode === "PERIOD_WINDOW"
                ? "bg-[#E6F4EF] text-[#046C4E] border border-[#B3DFD0] dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700"
                : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 border border-transparent"
            }`}
          >
            Period Window
          </button>
          {financialViewMode === "PERIOD_WINDOW" && onChangePeriodWindowPreset && (
            <select
              data-testid="period-window-preset"
              aria-label="Reporting period window"
              value={periodWindowPreset}
              onChange={(e) =>
                onChangePeriodWindowPreset(e.target.value as PeriodWindowPreset)
              }
              className="ml-1 rounded bg-[#F4F5F3] border border-[#C7CDC5] text-[#046C4E] dark:bg-slate-800 dark:border-slate-700 dark:text-sky-200 px-1.5 py-0.5 text-[11px] focus:outline-none cursor-pointer shrink-0"
            >
              {PERIOD_WINDOW_PRESETS.map((preset) => (
                <option
                  key={preset.id}
                  value={preset.id}
                  className="bg-kulgo-surface text-kulgo-text-primary"
                >
                  {preset.shortLabel}
                </option>
              ))}
            </select>
          )}
        </div>
        <InfoTooltip
          label="Time View: Run-Rate vs. Period Window"
          description="Current Run-Rate shows annualized volume, spend, and exposure based on currently active contracts. Period Window (pro-rated) scales exposure and volume to the selected reporting window."
          align="right"
        />
      </div>

      {/* 4. Accept Invite (xl+) + Alert Bell + User/Logout */}
      <div className="order-2 lg:order-4 flex items-center gap-1.5 shrink-0">
        {user.role === "OWNER" && (
          <button
            type="button"
            onClick={onOpenAcceptInvite}
            title="Accept Partner Invite"
            className="hidden xl:inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E2E5E1] bg-white hover:bg-[#F9FAF8] hover:border-[#C7CDC5] text-[#11181C] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-300 dark:hover:text-white px-2 py-1.5 text-xs transition cursor-pointer"
          >
            <Link2 className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-400 shrink-0" />
            <span>Accept Invite</span>
          </button>
        )}

        {/* Live Alert Bell */}
        <button
          type="button"
          data-testid="alert-bell-btn"
          aria-label={`Live risk alerts (${totalUnread} unread)`}
          onClick={onToggleAlerts}
          className={`relative inline-flex items-center gap-1.5 rounded-md border px-2 sm:px-2.5 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
            alertsOpen
              ? "border-[#F2D59B] bg-[#FEF7E6] text-[#9A5B00] dark:border-amber-500/45 dark:bg-amber-500/12 dark:text-amber-200"
              : unreadRedCount > 0
                ? "border-[#F6C8C4] bg-[#FDF2F2] text-[#B42318] hover:bg-[#FCE8E6] dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200 dark:hover:bg-red-500/15"
                : unreadAmberCount > 0
                  ? "border-[#F2D59B] bg-[#FEF7E6] text-[#9A5B00] hover:bg-[#FDF0D5] dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/15"
                  : "border-[#E2E5E1] bg-white text-[#11181C] hover:bg-[#F9FAF8] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          }`}
        >
          <Bell className="h-3.5 w-3.5 shrink-0" />
          {totalUnread > 0 && (
            <span className="font-mono tabular-nums text-[10px] font-semibold">
              {totalUnread}
            </span>
          )}
        </button>

        {/* User Email & Logout */}
        <div className="flex items-center gap-1.5 pl-1.5 border-l border-[#E2E5E1] dark:border-slate-800 shrink-0">
          <div
            title={user.email}
            aria-label={`Signed in as ${user.email}`}
            className="hidden 2xl:flex h-7 w-7 rounded-full bg-[#E6F4EF] border border-[#B3DFD0] text-[#046C4E] dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-200 items-center justify-center text-[10px] font-semibold tracking-tight uppercase shrink-0"
          >
            {user.email.slice(0, 2)}
          </div>
          <button
            type="button"
            data-testid="logout-btn"
            disabled={loggingOut}
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E5E1] bg-white hover:bg-[#F9FAF8] hover:border-[#C7CDC5] text-[#11181C] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 dark:hover:border-slate-700 dark:text-slate-300 dark:hover:text-white px-2 sm:px-2.5 py-1.5 text-xs transition cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            <span>Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
