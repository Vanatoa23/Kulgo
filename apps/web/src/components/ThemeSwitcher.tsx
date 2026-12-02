import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme, type ThemePreference } from "../lib/theme.js";

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemePreference;
  label: string;
  description: string;
  icon: typeof Sun;
}> = [
  {
    id: "light",
    label: "Light",
    description: "Marble & Emerald",
    icon: Sun,
  },
  {
    id: "dark",
    label: "Dark",
    description: "Dark Obsidian",
    icon: Moon,
  },
  {
    id: "system",
    label: "System",
    description: "Match OS",
    icon: Monitor,
  },
];

export interface ThemeSwitcherProps {
  /**
   * "compact": segmented icon pill (used in expanded AppShellNav footer & AuthView)
   * "collapsed": single cycle-theme icon button (used in collapsed w-16 AppShellNav)
   * "labeled": full labeled cards/buttons (used in Settings -> My Profile -> Appearance)
   */
  variant: "compact" | "collapsed" | "labeled";
  testIdPrefix?: string;
}

export function ThemeSwitcher({
  variant,
  testIdPrefix = "theme",
}: ThemeSwitcherProps) {
  const { theme, systemTheme, setTheme, cycleTheme } = useTheme();

  if (variant === "collapsed") {
    const ActiveIcon =
      theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
    const label =
      theme === "system"
        ? `Theme: System (${systemTheme === "light" ? "Light" : "Dark"}) — click to switch`
        : `Theme: ${theme === "light" ? "Light" : "Dark"} — click to switch`;
    return (
      <button
        type="button"
        data-testid={`${testIdPrefix}-cycle-btn`}
        onClick={cycleTheme}
        title={label}
        aria-label={label}
        className="w-full flex items-center justify-center rounded-md px-2.5 py-2 text-xs text-[#59656C] hover:text-[#11181C] hover:bg-white border border-transparent hover:border-[#E2E5E1] dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-900 dark:hover:border-slate-800 transition cursor-pointer"
      >
        <ActiveIcon className="h-3.5 w-3.5 shrink-0 text-[#047857] dark:text-emerald-400" />
      </button>
    );
  }

  if (variant === "compact") {
    return (
      <div
        role="group"
        aria-label="Theme mode"
        data-testid={`${testIdPrefix}-switcher`}
        className="w-full grid grid-cols-3 gap-0.5 rounded-lg border border-[#E2E5E1] bg-white/80 p-0.5 dark:border-slate-800 dark:bg-slate-900/90"
      >
        {THEME_OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`${testIdPrefix}-option-${opt.id}`}
              aria-pressed={active}
              title={`${opt.label} (${opt.description})`}
              onClick={() => setTheme(opt.id)}
              className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                active
                  ? "bg-[#E6F4EF] text-[#046C4E] border border-[#B3DFD0] shadow-xs dark:bg-slate-800 dark:text-emerald-300 dark:border-slate-700"
                  : "text-[#59656C] hover:text-[#11181C] hover:bg-[#F4F5F3] border border-transparent dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/50"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="sr-only">{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  // "labeled" variant for SettingsPage -> My Profile -> Appearance
  return (
    <div
      role="group"
      aria-label="Appearance theme"
      data-testid={`${testIdPrefix}-switcher-labeled`}
      className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
    >
      {THEME_OPTIONS.map((opt) => {
        const Icon = opt.icon;
        const active = theme === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            data-testid={`${testIdPrefix}-labeled-${opt.id}`}
            aria-pressed={active}
            onClick={() => setTheme(opt.id)}
            className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
              active
                ? "border-[#047857] bg-[#E6F4EF] text-[#046C4E] dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "border-[#E2E5E1] bg-white text-[#11181C] hover:border-[#C7CDC5] hover:bg-[#F9FAF8] dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-900"
            }`}
          >
            <div
              className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
                active
                  ? "bg-white text-[#047857] border border-[#B3DFD0] dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30"
                  : "bg-[#F4F5F3] text-[#59656C] dark:bg-slate-900 dark:text-slate-400"
              }`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{opt.label}</div>
              <div
                className={`text-[11px] truncate ${
                  active
                    ? "text-[#046C4E]/80 dark:text-emerald-300/80"
                    : "text-[#59656C] dark:text-slate-500"
                }`}
              >
                {opt.id === "system"
                  ? `Follow OS (${systemTheme === "light" ? "Light" : "Dark"})`
                  : opt.description}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
