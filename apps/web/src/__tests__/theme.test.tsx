import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ThemeSwitcher } from "../components/ThemeSwitcher.js";
import {
  DEFAULT_THEME_PREFERENCE,
  SYSTEM_DARK_MEDIA_QUERY,
  THEME_STORAGE_KEY,
  ThemeProvider,
  applyThemeToDocument,
  cycleThemePreference,
  getStoredThemePreference,
  getSystemTheme,
  isValidThemePreference,
  resolveTheme,
  saveThemePreference,
  useTheme,
} from "../lib/theme.js";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createMockRootElement() {
  const classes = new Set<string>();
  const dataset: Record<string, string> = {};
  const style: { colorScheme?: string } = {};
  return {
    classList: {
      toggle: (token: string, force?: boolean) => {
        if (force === undefined) {
          if (classes.has(token)) {
            classes.delete(token);
            return false;
          }
          classes.add(token);
          return true;
        }
        if (force) {
          classes.add(token);
        } else {
          classes.delete(token);
        }
        return force;
      },
      contains: (token: string) => classes.has(token),
    },
    dataset,
    style,
  };
}

describe("theme management utilities", () => {
  it("validates theme preference values strictly", () => {
    expect(isValidThemePreference("light")).toBe(true);
    expect(isValidThemePreference("dark")).toBe(true);
    expect(isValidThemePreference("system")).toBe(true);
    expect(isValidThemePreference("auto")).toBe(false);
    expect(isValidThemePreference("")).toBe(false);
    expect(isValidThemePreference(null)).toBe(false);
  });

  it("defaults to dark when localStorage has no entry or an invalid value", () => {
    const empty = createMemoryStorage();
    expect(getStoredThemePreference(empty)).toBe(DEFAULT_THEME_PREFERENCE);
    expect(getStoredThemePreference(empty)).toBe("dark");

    const invalid = createMemoryStorage({ [THEME_STORAGE_KEY]: "sepia" });
    expect(getStoredThemePreference(invalid)).toBe("dark");
  });

  it("reads and persists valid preferences in localStorage", () => {
    const storage = createMemoryStorage();
    saveThemePreference("light", storage);
    expect(storage.dump()[THEME_STORAGE_KEY]).toBe("light");
    expect(getStoredThemePreference(storage)).toBe("light");

    saveThemePreference("system", storage);
    expect(getStoredThemePreference(storage)).toBe("system");

    saveThemePreference("dark", storage);
    expect(getStoredThemePreference(storage)).toBe("dark");
  });

  it("handles throwing storage gracefully", () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(getStoredThemePreference(brokenStorage)).toBe("dark");
    expect(() => saveThemePreference("light", brokenStorage)).not.toThrow();
  });

  it("resolves system theme from matchMedia prefers-color-scheme", () => {
    const darkMatch = vi.fn((query: string) => ({
      matches: query === SYSTEM_DARK_MEDIA_QUERY,
    }));
    const lightMatch = vi.fn(() => ({ matches: false }));

    expect(getSystemTheme(darkMatch)).toBe("dark");
    expect(darkMatch).toHaveBeenCalledWith(SYSTEM_DARK_MEDIA_QUERY);

    expect(getSystemTheme(lightMatch)).toBe("light");
    expect(lightMatch).toHaveBeenCalledWith(SYSTEM_DARK_MEDIA_QUERY);
  });

  it("resolves light, dark, and system theme preferences accurately", () => {
    expect(resolveTheme("light", "dark")).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
    expect(resolveTheme("system", "light")).toBe("light");
    expect(resolveTheme("system", "dark")).toBe("dark");
  });

  it("toggles .dark / .light classes, data-theme, and colorScheme on document root", () => {
    const root = createMockRootElement();

    applyThemeToDocument("light", root as unknown as HTMLElement);
    expect(root.classList.contains("light")).toBe(true);
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.dataset.theme).toBe("light");
    expect(root.style.colorScheme).toBe("light");

    applyThemeToDocument("dark", root as unknown as HTMLElement);
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.classList.contains("light")).toBe(false);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
  });

  it("cycles theme preference dark -> light -> system -> dark", () => {
    expect(cycleThemePreference("dark")).toBe("light");
    expect(cycleThemePreference("light")).toBe("system");
    expect(cycleThemePreference("system")).toBe("dark");
  });
});

describe("ThemeProvider & ThemeSwitcher rendering", () => {
  function ThemeProbe() {
    const { theme, resolvedTheme } = useTheme();
    return createElement(
      "div",
      { "data-testid": "probe" },
      `${theme}:${resolvedTheme}`,
    );
  }

  it("provides initialTheme and renders compact, collapsed, and labeled ThemeSwitcher variants", () => {
    const lightHtml = renderToStaticMarkup(
      <ThemeProvider initialTheme="light">
        <ThemeProbe />
        <ThemeSwitcher variant="compact" />
        <ThemeSwitcher variant="collapsed" />
        <ThemeSwitcher variant="labeled" />
      </ThemeProvider>,
    );

    expect(lightHtml).toContain("light:light");
    expect(lightHtml).toContain('data-testid="theme-switcher"');
    expect(lightHtml).toContain('data-testid="theme-option-light"');
    expect(lightHtml).toContain('data-testid="theme-option-dark"');
    expect(lightHtml).toContain('data-testid="theme-option-system"');
    expect(lightHtml).toContain('data-testid="theme-cycle-btn"');
    expect(lightHtml).toContain('data-testid="theme-switcher-labeled"');
    expect(lightHtml).toContain("Marble &amp; Emerald");
    expect(lightHtml).toContain("Dark Obsidian");
  });
});
