/** Colour theme: follow the system, or force light or dark. Stored per browser. */
export type Theme = "system" | "light" | "dark";

const KEY = "flow-diag:theme";
export const THEMES: Theme[] = ["system", "light", "dark"];
export const THEME_NAMES: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

export function storedTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Sets <html data-theme>; the stylesheet's light/dark tokens key off it (none = follow the system). */
export function applyTheme(t: Theme): void {
  const root = document.documentElement;
  if (t === "system") delete root.dataset.theme;
  else root.dataset.theme = t;
  try {
    if (t === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    /* storage may be off; the choice then lasts for this page only */
  }
}
