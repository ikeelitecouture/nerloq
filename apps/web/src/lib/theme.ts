export type ThemePreference = "system" | "light" | "dark";

const STORAGE_KEY = "nerloq:theme-preference";
const CHANGE_EVENT = "nerloq:theme-preference-change";

export function readThemePreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "system" || value === "light" || value === "dark" ? value : "dark";
  } catch {
    return "dark";
  }
}

export function applyThemePreference(preference: ThemePreference): void {
  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  const resolved = preference === "system" ? (systemDark ? "dark" : "light") : preference;
  document.documentElement.dataset["theme"] = resolved;
  document.documentElement.dataset["themePreference"] = preference;
}

export function saveThemePreference(preference: ThemePreference): void {
  try { window.localStorage.setItem(STORAGE_KEY, preference); } catch { /* The current session still updates. */ }
  applyThemePreference(preference);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export const themeChangeEvent = CHANGE_EVENT;
