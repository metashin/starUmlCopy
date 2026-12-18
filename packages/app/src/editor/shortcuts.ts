/** Keyboard shortcuts (FR-EDT-14): key combos, matching, and user overrides. */

export interface Combo {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

/** "Ctrl+Shift+Z" → combo. Ctrl means Cmd on macOS. */
export function parseCombo(text: string): Combo | undefined {
  if (!text) return undefined;
  const parts = text.split("+").map((p) => p.trim());
  const key = parts.pop();
  if (!key) return undefined;
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  return { ctrl: mods.has("ctrl") || mods.has("cmd"), shift: mods.has("shift"), alt: mods.has("alt"), key: normalizeKey(key) };
}

export function normalizeKey(key: string): string {
  const k = key.length === 1 ? key.toUpperCase() : key;
  const aliases: Record<string, string> = { Del: "Delete", Esc: "Escape", "+": "=", Plus: "=", Minus: "-", Space: " " };
  return aliases[k] ?? k;
}

export function formatCombo(c: Combo): string {
  return [c.ctrl ? "Ctrl" : "", c.shift ? "Shift" : "", c.alt ? "Alt" : "", c.key === " " ? "Space" : c.key].filter(Boolean).join("+");
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function comboOfEvent(e: KeyEventLike): Combo {
  // Use the physical key for letters and digits so shortcuts work with any keyboard layout (e.g. Korean input).
  let key = e.key;
  if (e.code && /^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (e.code && /^Digit\d$/.test(e.code)) key = e.code.slice(5);
  return { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey, key: normalizeKey(key) };
}

export const sameCombo = (a: Combo, b: Combo): boolean => a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt && a.key === b.key;

const STORAGE_KEY = "freemodeler.shortcuts";

/** User changes to the default table: command id → combo text ("" disables). */
export function loadOverrides(storage: Pick<Storage, "getItem"> | undefined): Record<string, string> {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveOverrides(storage: Pick<Storage, "setItem"> | undefined, overrides: Record<string, string>): void {
  storage?.setItem(STORAGE_KEY, JSON.stringify(overrides));
}
