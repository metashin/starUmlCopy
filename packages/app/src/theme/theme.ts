export type ThemeName = "light" | "dark";
/** What the user chose; "system" follows the OS light/dark setting (FR-UI-02). */
export type ThemeSetting = ThemeName | "system";

export function applyTheme(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme;
}

export function systemTheme(): ThemeName {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Calls back when the OS switches between light and dark. */
export function onSystemThemeChange(callback: () => void): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}
