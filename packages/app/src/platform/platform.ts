/**
 * File access for the desktop shell (Tauri commands and dialogs) with a
 * browser fallback (file input, downloads, localStorage) for `npm run web`.
 */
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog, ask } from "@tauri-apps/plugin-dialog";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface FileFilter {
  name: string;
  extensions: string[];
}

export const PROJECT_FILTERS: FileFilter[] = [
  { name: "FreeModeler / .mdj", extensions: ["fmproj", "mdj"] },
  { name: "FreeModeler (.fmproj)", extensions: ["fmproj"] },
  { name: "StarUML 형식 (.mdj)", extensions: ["mdj"] },
];

export interface OpenedFile {
  name: string;
  path?: string;
  text: string;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Ask for a project file and read it. Undefined when cancelled. */
export async function openTextFile(filters = PROJECT_FILTERS): Promise<OpenedFile | undefined> {
  if (isTauri) {
    const path = await openDialog({ multiple: false, directory: false, filters });
    if (typeof path !== "string") return undefined;
    return { name: baseName(path), path, text: await invoke<string>("read_text", { path }) };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = filters[0]!.extensions.map((e) => `.${e}`).join(",");
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { name: file.name, text: await file.text() } : undefined);
    };
    input.click();
  });
}

export async function readTextPath(path: string): Promise<OpenedFile> {
  return { name: baseName(path), path, text: await invoke<string>("read_text", { path }) };
}

/** Ask where to save (unless a path is given) and write. Returns the saved name/path, undefined when cancelled. */
export async function saveFile(
  data: string | Uint8Array,
  suggestedName: string,
  filters: FileFilter[],
  path?: string,
): Promise<{ name: string; path?: string } | undefined> {
  if (isTauri) {
    const target = path ?? (await saveDialog({ defaultPath: suggestedName, filters }));
    if (!target) return undefined;
    if (typeof data === "string") await invoke("save_text", { path: target, contents: data });
    else await invoke("save_binary", { path: target, base64: toBase64(data) });
    return { name: baseName(target), path: target };
  }
  const blob = new Blob([data as BlobPart], { type: typeof data === "string" ? "application/json" : "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { name: suggestedName };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function confirmDialog(message: string): Promise<boolean> {
  if (isTauri) return ask(message, { title: "FreeModeler", kind: "warning" });
  return window.confirm(message);
}

// ---------------------------------------------------------------- recovery (FR-PRJ-06)

const RECOVERY_KEY = "freemodeler.recovery";

export interface Recovery {
  savedAt: string;
  name: string;
  path?: string;
  format: "fmproj" | "mdj";
  project: string;
}

export async function writeRecovery(recovery: Recovery): Promise<void> {
  const text = JSON.stringify(recovery);
  if (isTauri) await invoke("write_recovery", { contents: text });
  else localStorage.setItem(RECOVERY_KEY, text);
}

export async function readRecovery(): Promise<Recovery | undefined> {
  try {
    const text = isTauri ? await invoke<string | null>("read_recovery") : localStorage.getItem(RECOVERY_KEY);
    return text ? (JSON.parse(text) as Recovery) : undefined;
  } catch {
    return undefined;
  }
}

export async function clearRecovery(): Promise<void> {
  if (isTauri) await invoke("clear_recovery");
  else localStorage.removeItem(RECOVERY_KEY);
}

// ---------------------------------------------------------------- recent files and settings

const RECENT_KEY = "freemodeler.recent";

export function recentFiles(): string[] {
  try {
    return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[]).slice(0, 10);
  } catch {
    return [];
  }
}

export function addRecent(path: string | undefined): void {
  if (!path) return;
  localStorage.setItem(RECENT_KEY, JSON.stringify([path, ...recentFiles().filter((p) => p !== path)].slice(0, 10)));
}

export async function setWindowTitle(title: string): Promise<void> {
  if (isTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
  } else document.title = title;
}

/** Ask before closing the window with unsaved changes. */
export async function guardClose(isModified: () => boolean, message: string): Promise<void> {
  if (isTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    await win.onCloseRequested(async (event) => {
      if (isModified() && !(await confirmDialog(message))) event.preventDefault();
      else await clearRecovery();
    });
  } else {
    window.addEventListener("beforeunload", (event) => {
      if (isModified()) event.preventDefault();
    });
  }
}
