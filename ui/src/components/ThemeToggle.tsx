import { useState } from "react";
import { applyTheme, storedTheme, THEME_NAMES, THEMES, type Theme } from "../theme";
import { AutoThemeIcon, MoonIcon, SunIcon } from "./Icons";

/** Cycles System → Light → Dark. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
  const Icon = theme === "light" ? SunIcon : theme === "dark" ? MoonIcon : AutoThemeIcon;
  return (
    <button
      type="button"
      className="icon-btn theme-toggle"
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
      aria-label={`Theme: ${THEME_NAMES[theme]}. Switch to ${THEME_NAMES[next]}`}
      title={`Theme: ${THEME_NAMES[theme]} (click for ${THEME_NAMES[next]})`}
    >
      <Icon />
    </button>
  );
}
