/**
 * Application shell (docs/05_UIUX설계서.md, section 2): menus, toolbar, panels,
 * keyboard shortcuts, file actions, autosave/recovery and window title.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Repository } from "@freemodeler/core";
import { LIGHT, themeByName, type Point } from "@freemodeler/render";
import { COMMANDS, COMMAND_BY_ID, type AppContext, type DialogId, type PanelId } from "../editor/commands.ts";
import { Editor } from "../editor/editor.ts";
import { pick, setLanguage, t } from "../editor/i18n.ts";
import { comboOfEvent, loadOverrides, parseCombo, sameCombo, saveOverrides } from "../editor/shortcuts.ts";
import { exportPdf, exportPng, exportSvg } from "../export/image.ts";
import {
  addRecent,
  clearRecovery,
  confirmDialog,
  guardClose,
  isTauri,
  openTextFile,
  readRecovery,
  readTextPath,
  recentFiles,
  saveFile,
  setWindowTitle,
  writeRecovery,
  type Recovery,
} from "../platform/platform.ts";
import { applyTheme, onSystemThemeChange, systemTheme } from "../theme/theme.ts";
import { Canvas, type CanvasMenuRequest } from "../ui/Canvas.tsx";
import { AboutDialog, CommandPalette, FindDialog, RecoveryDialog, SettingsDialog, ShortcutsDialog, type Settings } from "../ui/Dialogs.tsx";
import { Explorer } from "../ui/Explorer.tsx";
import { ContextMenu, MenuBar, SEPARATOR, commandItem, type MenuItem } from "../ui/Menu.tsx";
import { Minimap, StatusBar, ValidationPanel, type Viewport } from "../ui/Panels.tsx";
import { Properties } from "../ui/Properties.tsx";
import { Toolbox } from "../ui/Toolbox.tsx";
import { Icon } from "../ui/icons.tsx";

const SETTINGS_KEY = "freemodeler.settings";
const PANELS_KEY = "freemodeler.panels";

type Panels = Record<PanelId, boolean> & { left: number; right: number; explorerShare: number };

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<T>) } : fallback;
  } catch {
    return fallback;
  }
}

const repoKeys = new WeakMap<Repository, number>();
let nextRepoKey = 1;
const keyOf = (repo: Repository) => {
  if (!repoKeys.has(repo)) repoKeys.set(repo, nextRepoKey++);
  return repoKeys.get(repo)!;
};

let closeGuarded = false;

const baseName = (name: string) => name.replace(/\.(fmproj|mdj|uml)$/i, "");
const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]/g, "_") || "diagram";

function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

/** Commands that also work while typing in a text field. */
const GLOBAL_IN_FIELDS = new Set(["file.new", "file.open", "file.save", "file.saveAs", "view.palette", "edit.find"]);

export function App() {
  const [editor] = useState(() => {
    const e = new Editor();
    e.grid = loadJson("freemodeler.grid", e.grid);
    return e;
  });
  const revision = useSyncExternalStore(editor.subscribe, editor.getRevision);
  const [settings, setSettings] = useState<Settings>(() => loadJson<Settings>(SETTINGS_KEY, { autosaveMinutes: 1, language: "ko", theme: "system" }));
  const [panels, setPanels] = useState<Panels>(() => loadJson<Panels>(PANELS_KEY, { explorer: true, properties: true, toolbox: true, minimap: true, validation: false, left: 190, right: 300, explorerShare: 0.5 }));
  const [overrides, setOverrides] = useState<Record<string, string>>(() => loadOverrides(localStorage));
  const [dialog, setDialog] = useState<DialogId | undefined>();
  const [canvasMenu, setCanvasMenu] = useState<CanvasMenuRequest | undefined>();
  const [recovery, setRecovery] = useState<Recovery | undefined>();
  const [viewport, setViewport] = useState<Viewport | undefined>();
  const [scrollRequest, setScrollRequest] = useState<Point | undefined>();
  const editSelected = useRef<() => void>(() => {});
  const zoomFit = useRef<(selectionOnly: boolean) => void>(() => {});
  const savedPanels = useRef<Pick<Panels, "toolbox" | "explorer" | "properties"> | undefined>(undefined);

  const [osTheme, setOsTheme] = useState(systemTheme);
  useEffect(() => onSystemThemeChange(() => setOsTheme(systemTheme())), []);
  const theme = settings.theme === "system" ? osTheme : settings.theme;

  setLanguage(settings.language);
  const renderTheme = themeByName(theme);

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    document.documentElement.lang = settings.language;
  }, [settings]);
  useEffect(() => localStorage.setItem(PANELS_KEY, JSON.stringify(panels)), [panels]);
  useEffect(() => saveOverrides(localStorage, overrides), [overrides]);
  useEffect(() => {
    void setWindowTitle(editor.title);
  }, [editor, revision]);

  // ---------------------------------------------------------------- files

  const report = useCallback((error: unknown) => editor.notify("error", error instanceof Error ? error.message : String(error)), [editor]);

  const confirmDiscard = useCallback(async () => !editor.modified || (await confirmDialog(t("unsaved"))), [editor]);

  const files = useMemo((): AppContext["files"] => {
    const saveAs = async () => {
      try {
        const { text } = editor.serialize("fmproj");
        const saved = await saveFile(text, `${baseName(editor.file.name)}.fmproj`, [{ name: "FreeModeler (.fmproj)", extensions: ["fmproj"] }]);
        if (!saved) return;
        editor.saved(saved.name, saved.path, "fmproj");
        addRecent(saved.path);
        await clearRecovery();
      } catch (error) {
        report(error);
      }
    };
    const openPath = async (opened: { name: string; path?: string; text: string }) => {
      editor.openText(opened.text, opened.name, opened.path);
      addRecent(opened.path);
    };
    return {
      newProject: async () => {
        if (await confirmDiscard()) editor.newProject();
      },
      open: async () => {
        try {
          if (!(await confirmDiscard())) return;
          const opened = await openTextFile();
          if (opened) await openPath(opened);
        } catch (error) {
          report(error);
        }
      },
      save: async () => {
        const f = editor.file;
        if (!isTauri || f.format !== "fmproj" || !f.path || f.readOnly) return saveAs();
        try {
          await saveFile(editor.serialize("fmproj").text, f.name, [], f.path);
          editor.saved(f.name, f.path, "fmproj");
          await clearRecovery();
        } catch (error) {
          report(error);
        }
      },
      saveAs,
      exportMdj: async () => {
        try {
          const { text, warnings } = editor.serialize("mdj");
          const saved = await saveFile(text, `${baseName(editor.file.name)}.mdj`, [{ name: "StarUML 형식 (.mdj)", extensions: ["mdj"] }]);
          if (saved) editor.notify(warnings.length ? "warning" : "info", warnings.length ? warnings.join(" ") : pick(`${saved.name}(으)로 내보냈습니다.`, `Exported ${saved.name}.`));
        } catch (error) {
          report(error);
        }
      },
      exportImage: async (format) => {
        const diagram = editor.active;
        if (diagram === undefined) return;
        const name = safeFileName(editor.repo.name(diagram));
        try {
          let saved;
          if (format === "svg") saved = await saveFile(exportSvg(editor.repo, diagram, LIGHT), `${name}.svg`, [{ name: "SVG", extensions: ["svg"] }]);
          else if (format === "png") saved = await saveFile(await exportPng(editor.repo, diagram, LIGHT), `${name}.png`, [{ name: "PNG", extensions: ["png"] }]);
          else saved = await saveFile(await exportPdf(editor.repo, [diagram], LIGHT, editor.repo.name(diagram)), `${name}.pdf`, [{ name: "PDF", extensions: ["pdf"] }]);
          if (saved) editor.notify("info", pick(`${saved.name}(으)로 내보냈습니다.`, `Exported ${saved.name}.`));
        } catch (error) {
          report(error);
        }
      },
      exportAllPdf: async () => {
        const all = [...editor.repo.ofKind("Diagram")];
        if (!all.length) return;
        try {
          const saved = await saveFile(await exportPdf(editor.repo, all, LIGHT, baseName(editor.file.name)), `${safeFileName(baseName(editor.file.name))}.pdf`, [{ name: "PDF", extensions: ["pdf"] }]);
          if (saved) editor.notify("info", pick(`다이어그램 ${all.length}개를 ${saved.name}(으)로 내보냈습니다.`, `Exported ${all.length} diagrams to ${saved.name}.`));
        } catch (error) {
          report(error);
        }
      },
      openRecent: async (path: string) => {
        try {
          if (await confirmDiscard()) await openPath(await readTextPath(path));
        } catch (error) {
          report(error);
        }
      },
    } as AppContext["files"] & { openRecent(path: string): Promise<void> };
  }, [editor, report, confirmDiscard]);

  // ---------------------------------------------------------------- autosave and recovery (FR-PRJ-06)

  useEffect(() => {
    void readRecovery().then((r) => r && setRecovery(r));
    if (!closeGuarded) {
      closeGuarded = true;
      void guardClose(() => editor.modified, t("unsaved"));
    }
  }, [editor]);

  useEffect(() => {
    if (!settings.autosaveMinutes) return;
    const timer = window.setInterval(() => {
      if (!editor.modified || editor.autosavedRevision === editor.revision) return;
      editor.autosavedRevision = editor.revision;
      const f = editor.file;
      void writeRecovery({ savedAt: new Date().toISOString(), name: f.name, ...(f.path ? { path: f.path } : {}), format: f.format, project: editor.serialize("fmproj").text })
        .then(() => {
          editor.lastAutosave = new Date();
          editor.changed();
        })
        .catch(() => {});
    }, settings.autosaveMinutes * 60_000);
    return () => window.clearInterval(timer);
  }, [editor, settings.autosaveMinutes]);

  const restore = () => {
    const r = recovery;
    setRecovery(undefined);
    if (!r) return;
    try {
      editor.openText(r.project, `${baseName(r.name)}.fmproj`);
      editor.notify("warning", pick("복구한 프로젝트입니다. 다른 이름으로 저장하세요.", "Recovered project. Save it under a name."));
    } catch (error) {
      report(error);
    }
  };

  // ---------------------------------------------------------------- commands and keys

  const ctx: AppContext = useMemo(
    () => ({
      editor,
      files,
      ui: {
        show: (d) => setDialog(d),
        toggle: (p) => setPanels((s) => ({ ...s, [p]: p === "validation" && editor.issues.length && !s.validation ? true : !s[p] })),
        focusMode: () =>
          setPanels((s) => {
            const anyShown = s.toolbox || s.explorer || s.properties;
            if (anyShown) {
              savedPanels.current = { toolbox: s.toolbox, explorer: s.explorer, properties: s.properties };
              return { ...s, toolbox: false, explorer: false, properties: false };
            }
            return { ...s, ...(savedPanels.current ?? { toolbox: true, explorer: true, properties: true }) };
          }),
        toggleTheme: () => setSettings((s) => ({ ...s, theme: (s.theme === "system" ? systemTheme() : s.theme) === "dark" ? "light" : "dark" })),
        toggleLanguage: () => setSettings((s) => ({ ...s, language: s.language === "ko" ? "en" : "ko" })),
        zoomFit: (selectionOnly) => zoomFit.current(selectionOnly),
        editSelected: () => editSelected.current(),
        copyToSystem: () => {
          if (editor.clip) void navigator.clipboard?.writeText(JSON.stringify(editor.clip)).catch(() => {});
        },
      },
    }),
    [editor, files],
  );

  const shortcutOf = useCallback((id: string) => (id in overrides ? overrides[id] || undefined : COMMAND_BY_ID.get(id)?.shortcut), [overrides]);

  useEffect(() => {
    const table = COMMANDS.map((c) => ({ command: c, combo: parseCombo(shortcutOf(c.id) ?? "") })).filter((x) => x.combo);
    const onKey = (e: KeyboardEvent) => {
      if (dialog !== undefined || recovery) return;
      const combo = comboOfEvent(e);
      const inField = isTextField(e.target);
      for (const { command, combo: c } of table) {
        if (!sameCombo(c!, combo)) continue;
        if (inField && !GLOBAL_IN_FIELDS.has(command.id)) return;
        e.preventDefault();
        if (!command.enabled || command.enabled(ctx)) command.run(ctx);
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, shortcutOf, dialog, recovery]);

  // ---------------------------------------------------------------- menus

  const recent = isTauri ? recentFiles() : [];
  const extraMenus = {
    file: recent.length
      ? [{ label: pick("최근 파일", "Recent Files"), submenu: recent.map((p) => ({ label: p, run: () => void (files as unknown as { openRecent(p: string): Promise<void> }).openRecent(p) })) }]
      : [],
  };
  const checks = {
    "view.grid": editor.grid.show,
    "view.snap": editor.grid.snap,
    "view.explorer": panels.explorer,
    "view.properties": panels.properties,
    "view.toolbox": panels.toolbox,
    "view.minimap": panels.minimap,
    "view.validation": panels.validation,
  };

  const item = (id: string): MenuItem => commandItem(ctx, COMMAND_BY_ID.get(id)!, shortcutOf(id));
  const canvasMenuItems = (request: CanvasMenuRequest): MenuItem[] => {
    if (request.view === undefined) {
      return [item("edit.paste"), item("edit.pasteDuplicate"), SEPARATOR, item("edit.selectAll"), item("arrange.layout"), item("view.zoomFit"), SEPARATOR, { label: pick("다이어그램 속성", "Diagram Properties"), run: () => editor.selectInExplorer(editor.active) }];
    }
    const isEdge = editor.repo.has(request.view) && editor.repo.data(request.view).mc === "Edge";
    const element = editor.repo.get<string | undefined>(request.view, "element");
    const items: MenuItem[] = [item("edit.rename")];
    if (!isEdge) items.push(item("model.addAttribute"), item("model.addOperation"), item("model.addLiteral"));
    items.push(SEPARATOR, item("edit.cut"), item("edit.copy"), item("edit.duplicate"), SEPARATOR, item("edit.delete"), item("edit.deleteModel"), SEPARATOR);
    if (isEdge) items.push(item("arrange.straight"), item("arrange.orthogonal"), item("arrange.curved"), { label: pick("꺾임점 모두 지우기", "Clear Bend Points"), run: () => editor.setEdgePoints(request.view!, []) }, SEPARATOR);
    if (editor.selection.length > 1) items.push({ label: t("arrange"), submenu: COMMANDS.filter((c) => c.menu === "arrange" && !c.id.startsWith("arrange.layout")).map((c) => commandItem(ctx, c)) }, SEPARATOR);
    items.push(item("arrange.front"), item("arrange.back"));
    if (element !== undefined && editor.repo.has(element)) items.push(SEPARATOR, { label: pick("탐색기에서 선택", "Select in Explorer"), run: () => editor.selectInExplorer(element) });
    return items;
  };

  // ---------------------------------------------------------------- layout

  const startResize = (which: "left" | "right" | "explorerShare") => (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const from = panels[which];
    const side = (e.currentTarget.parentElement?.querySelector(".fm-side") as HTMLElement | null) ?? null;
    const height = side?.clientHeight ?? 600;
    const move = (ev: PointerEvent) => {
      setPanels((p) => {
        if (which === "left") return { ...p, left: Math.max(140, Math.min(400, from + ev.clientX - startX)) };
        if (which === "right") return { ...p, right: Math.max(220, Math.min(600, from - (ev.clientX - startX))) };
        return { ...p, explorerShare: Math.max(0.15, Math.min(0.85, from + (ev.clientY - startY) / height)) };
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const [dragTab, setDragTab] = useState<number | undefined>();
  const showSide = panels.explorer || panels.properties;
  const columns = [panels.toolbox ? `${panels.left}px 4px` : "", "minmax(0, 1fr)", showSide ? `4px ${panels.right}px` : ""].filter(Boolean).join(" ");
  const toggleGrid = () => COMMAND_BY_ID.get("view.grid")!.run(ctx);
  const toggleSnap = () => COMMAND_BY_ID.get("view.snap")!.run(ctx);

  return (
    <div className="fm-shell">
      <header className="fm-header">
        <span className="fm-brand">
          <img src="/icon.svg" alt="" />
          FreeModeler
        </span>
        <MenuBar ctx={ctx} shortcutOf={shortcutOf} checks={checks} extra={extraMenus} />
        <span className="fm-toolbar-sep" />
        <div className="fm-toolbar" role="toolbar">
          <button className="fm-button" title={`${pick("새 프로젝트", "New")} (${shortcutOf("file.new") ?? ""})`} onClick={() => ctx.files.newProject()}>
            {pick("새로", "New")}
          </button>
          <button className="fm-button" title={`${pick("열기", "Open")} (${shortcutOf("file.open") ?? ""})`} onClick={() => ctx.files.open()}>
            {pick("열기", "Open")}
          </button>
          <button className="fm-button" title={`${pick("저장", "Save")} (${shortcutOf("file.save") ?? ""})`} onClick={() => ctx.files.save()}>
            {pick("저장", "Save")}
          </button>
          <span className="fm-toolbar-sep" />
          <button className="fm-button" disabled={!editor.commands.canUndo} title={`${pick("실행 취소", "Undo")} (${shortcutOf("edit.undo") ?? ""})`} onClick={() => editor.undo()}>
            ↶
          </button>
          <button className="fm-button" disabled={!editor.commands.canRedo} title={`${pick("다시 실행", "Redo")} (${shortcutOf("edit.redo") ?? ""})`} onClick={() => editor.redo()}>
            ↷
          </button>
          <span className="fm-toolbar-sep" />
          <button className="fm-button" title={pick("축소", "Zoom out")} onClick={() => editor.setZoom(editor.zoom / 1.25)}>
            −
          </button>
          <button className="fm-button fm-zoom" title="100 %" onClick={() => editor.setZoom(1)}>
            {Math.round(editor.zoom * 100)} %
          </button>
          <button className="fm-button" title={pick("확대", "Zoom in")} onClick={() => editor.setZoom(editor.zoom * 1.25)}>
            +
          </button>
          <button className="fm-button" title={pick("화면에 맞춤", "Fit")} onClick={() => zoomFit.current(false)}>
            ⤢
          </button>
          <span className="fm-toolbar-sep" />
          <button className="fm-button" title={pick("모델 검증", "Validate")} onClick={() => COMMAND_BY_ID.get("model.validate")!.run(ctx)}>
            ✓ {pick("검증", "Validate")}
          </button>
          <button className="fm-button" title={pick("명령 팔레트", "Command palette")} onClick={() => setDialog("palette")}>
            ⌘
          </button>
        </div>
        <span className="fm-spacer" />
        <button className="fm-button" title={pick("테마 전환", "Toggle theme")} onClick={() => ctx.ui.toggleTheme()}>
          {theme === "dark" ? pick("라이트", "Light") : pick("다크", "Dark")}
        </button>
        <button className="fm-button" onClick={() => ctx.ui.toggleLanguage()}>
          {settings.language === "ko" ? "EN" : "한"}
        </button>
      </header>

      <div className="fm-body" style={{ gridTemplateColumns: columns }}>
        {panels.toolbox && (
          <>
            <aside className="fm-panel fm-toolbox" aria-label={t("toolbox")}>
              <h2>{t("toolbox")}</h2>
              <Toolbox editor={editor} />
            </aside>
            <div className="fm-splitter" onPointerDown={startResize("left")} />
          </>
        )}

        <main className="fm-center">
          <div className="fm-tabs" role="tablist">
            {editor.tabs.map((d, i) => (
              <div
                key={d}
                role="tab"
                aria-selected={editor.active === d}
                className={`fm-tab${dragTab === i ? " fm-dragging" : ""}`}
                draggable
                onDragStart={() => setDragTab(i)}
                onDragOver={(e) => dragTab !== undefined && e.preventDefault()}
                onDrop={() => {
                  if (dragTab !== undefined) editor.moveTab(dragTab, i);
                  setDragTab(undefined);
                }}
                onDragEnd={() => setDragTab(undefined)}
                onClick={() => editor.openDiagram(d)}
                onAuxClick={(e) => e.button === 1 && editor.closeDiagram(d)}
                title={editor.repo.name(d)}
              >
                <Icon name="Diagram" size={14} />
                <span>{editor.repo.name(d) || pick("(다이어그램)", "(diagram)")}</span>
                <button
                  className="fm-tab-close"
                  title={t("close")}
                  onClick={(e) => {
                    e.stopPropagation();
                    editor.closeDiagram(d);
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="fm-canvas-area">
            <Canvas
              key={`${keyOf(editor.repo)}:${editor.active ?? ""}`}
              editor={editor}
              revision={revision}
              theme={renderTheme}
              onContextMenu={setCanvasMenu}
              registerEdit={(fn) => (editSelected.current = fn)}
              registerFit={(fn) => (zoomFit.current = fn)}
              onViewport={panels.minimap ? setViewport : undefined}
              scrollRequest={scrollRequest}
            />
            {panels.minimap && editor.active !== undefined && <Minimap viewport={viewport} onNavigate={(p) => setScrollRequest([p[0], p[1]])} />}
          </div>
          {panels.validation && <ValidationPanel editor={editor} onClose={() => setPanels((p) => ({ ...p, validation: false }))} />}
        </main>

        {showSide && (
          <>
            <div className="fm-splitter" onPointerDown={startResize("right")} />
            <div className="fm-side" style={{ gridTemplateRows: panels.explorer && panels.properties ? `${panels.explorerShare}fr 4px ${1 - panels.explorerShare}fr` : "1fr" }}>
              {panels.explorer && (
                <section className="fm-panel" aria-label={t("explorer")}>
                  <h2>{t("explorer")}</h2>
                  <Explorer key={keyOf(editor.repo)} editor={editor} />
                </section>
              )}
              {panels.explorer && panels.properties && <div className="fm-splitter fm-splitter-h" onPointerDown={startResize("explorerShare")} />}
              {panels.properties && (
                <section className="fm-panel" aria-label={t("properties")}>
                  <h2>{t("properties")}</h2>
                  <Properties editor={editor} />
                </section>
              )}
            </div>
          </>
        )}
      </div>

      <StatusBar editor={editor} onToggleGrid={toggleGrid} onToggleSnap={toggleSnap} onShowIssues={() => setPanels((p) => ({ ...p, validation: !p.validation }))} />

      {canvasMenu && <ContextMenu x={canvasMenu.x} y={canvasMenu.y} items={canvasMenuItems(canvasMenu)} onClose={() => setCanvasMenu(undefined)} />}
      {dialog === "find" && <FindDialog editor={editor} onClose={() => setDialog(undefined)} />}
      {dialog === "palette" && <CommandPalette ctx={ctx} shortcutOf={shortcutOf} onClose={() => setDialog(undefined)} />}
      {dialog === "shortcuts" && <ShortcutsDialog overrides={overrides} onChange={setOverrides} onClose={() => setDialog(undefined)} />}
      {dialog === "settings" && <SettingsDialog editor={editor} settings={settings} onChange={setSettings} onClose={() => setDialog(undefined)} />}
      {dialog === "about" && <AboutDialog onClose={() => setDialog(undefined)} />}
      {recovery && (
        <RecoveryDialog
          savedAt={recovery.savedAt}
          name={recovery.name}
          onRestore={restore}
          onDiscard={() => {
            setRecovery(undefined);
            void clearRecovery();
          }}
        />
      )}
    </div>
  );
}
