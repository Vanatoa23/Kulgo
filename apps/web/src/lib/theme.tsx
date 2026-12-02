import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "kulgo-theme";
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "dark";
export const SYSTEM_DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

export function isValidThemePreference(
  value: unknown,
): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function getStoredThemePreference(
  storage?: Pick<Storage, "getItem"> | null,
): ThemePreference {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!store) return DEFAULT_THEME_PREFERENCE;
    const raw = store.getItem(THEME_STORAGE_KEY);
    return isValidThemePreference(raw) ? raw : DEFAULT_THEME_PREFERENCE;
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

export function saveThemePreference(
  preference: ThemePreference,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    store?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getSystemTheme(
  matchMediaFn?: (query: string) => Pick<MediaQueryList, "matches">,
): ResolvedTheme {
  try {
    const fn =
      matchMediaFn ??
      (typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia.bind(window)
        : undefined);
    if (!fn) return "dark";
    return fn(SYSTEM_DARK_MEDIA_QUERY).matches ? "dark" : "light";
  } catch {
    return "dark";
  }
}

export function resolveTheme(
  preference: ThemePreference,
  systemTheme?: ResolvedTheme,
): ResolvedTheme {
  if (preference === "system") {
    return systemTheme ?? getSystemTheme();
  }
  return preference;
}

export function applyThemeToDocument(
  resolved: ResolvedTheme,
  root?: HTMLElement | null,
): void {
  const el =
    root !== undefined
      ? root
      : typeof document !== "undefined"
        ? document.documentElement
        : null;
  if (!el) return;
  el.classList.toggle("dark", resolved === "dark");
  el.classList.toggle("light", resolved === "light");
  el.dataset.theme = resolved;
  el.style.colorScheme = resolved;
}

export function cycleThemePreference(
  current: ThemePreference,
): ThemePreference {
  if (current === "dark") return "light";
  if (current === "light") return "system";
  return "dark";
}

export interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  systemTheme: ResolvedTheme;
  setTheme: (next: ThemePreference) => void;
  cycleTheme: () => void;
}

const DEFAULT_CONTEXT_VALUE: ThemeContextValue = {
  theme: DEFAULT_THEME_PREFERENCE,
  resolvedTheme: "dark",
  systemTheme: "dark",
  setTheme: () => {},
  cycleTheme: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_CONTEXT_VALUE);

export interface ThemeProviderProps {
  children: ReactNode;
  initialTheme?: ThemePreference;
}

export function ThemeProvider({ children, initialTheme }: ThemeProviderProps) {
  const [theme, setThemeState] = useState<ThemePreference>(
    () => initialTheme ?? getStoredThemePreference(),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() =>
    getSystemTheme(),
  );

  const resolvedTheme = useMemo(
    () => resolveTheme(theme, systemTheme),
    [theme, systemTheme],
  );

  // Sync DOM <html> class, data-theme, and colorScheme whenever resolvedTheme changes
  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  // Listen to OS prefers-color-scheme changes
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }

    const mediaQuery = window.matchMedia(SYSTEM_DARK_MEDIA_QUERY);
    const updateSystemTheme = (matches: boolean) => {
      setSystemTheme(matches ? "dark" : "light");
    };

    updateSystemTheme(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      updateSystemTheme(event.matches);
    };

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    }

    // Legacy Safari fallback
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, []);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    saveThemePreference(next);
  }, []);

  const cycleTheme = useCallback(() => {
    const next = cycleThemePreference(theme);
    setThemeState(next);
    saveThemePreference(next);
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolvedTheme,
      systemTheme,
      setTheme,
      cycleTheme,
    }),
    [theme, resolvedTheme, systemTheme, setTheme, cycleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
