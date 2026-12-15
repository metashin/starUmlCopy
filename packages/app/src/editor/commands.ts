/**
 * Every user command in one table: menus, the command palette (FR-UI-06) and
 * keyboard shortcuts (FR-EDT-14) all come from here.
 */
import { DIAGRAM_KIND_IDS, DIAGRAM_KINDS, type DiagramKind } from "@freemodeler/core";
import type { Editor } from "./editor.ts";

export type MenuId = "file" | "edit" | "view" | "model" | "arrange" | "help";
export type DialogId = "find" | "palette" | "shortcuts" | "about" | "export" | "settings";
export type PanelId = "explorer" | "properties" | "toolbox" | "minimap" | "validation";

export interface AppContext {
  editor: Editor;
  files: {
    newProject(): void;
    open(): void;
    save(): void;
    saveAs(): void;
    exportMdj(): void;
    exportImage(format: "png" | "svg" | "pdf"): void;
    exportAllPdf(): void;
  };
  ui: {
    show(dialog: DialogId): void;
    toggle(panel: PanelId): void;
    /** Hide every panel but the canvas, or bring them back (F11). */
    focusMode(): void;
    toggleTheme(): void;
    toggleLanguage(): void;
    zoomFit(selectionOnly: boolean): void;
    editSelected(): void;
    copyToSystem(): void;
  };
}

export interface Command {
  id: string;
  label: [string, string];
  menu?: MenuId;
  /** Starts a group in its menu. */
  group?: boolean;
  shortcut?: string;
  run(ctx: AppContext): void;
  enabled?(ctx: AppContext): boolean;
}

const hasSelection = ({ editor }: AppContext) => editor.selection.length > 0;
const hasShapes = (n: number) => ({ editor }: AppContext) => editor.selection.filter((v) => editor.repo.has(v) && editor.repo.data(v).mc === "Shape").length >= n;
const hasDiagram = ({ editor }: AppContext) => editor.active !== undefined;
const hasEdges = ({ editor }: AppContext) => editor.selection.some((v) => editor.repo.has(v) && editor.repo.data(v).mc === "Edge");

export const COMMANDS: Command[] = [
  // File
  { id: "file.new", label: ["새 프로젝트", "New Project"], menu: "file", shortcut: "Ctrl+N", run: (c) => c.files.newProject() },
  { id: "file.open", label: ["열기…", "Open…"], menu: "file", shortcut: "Ctrl+O", run: (c) => c.files.open() },
  { id: "file.save", label: ["저장", "Save"], menu: "file", group: true, shortcut: "Ctrl+S", run: (c) => c.files.save() },
  { id: "file.saveAs", label: ["다른 이름으로 저장…", "Save As…"], menu: "file", shortcut: "Ctrl+Shift+S", run: (c) => c.files.saveAs() },
  { id: "file.exportMdj", label: [".mdj로 내보내기…", "Export as .mdj…"], menu: "file", group: true, run: (c) => c.files.exportMdj() },
  { id: "file.exportPng", label: ["PNG로 내보내기…", "Export PNG…"], menu: "file", run: (c) => c.files.exportImage("png"), enabled: hasDiagram },
  { id: "file.exportSvg", label: ["SVG로 내보내기…", "Export SVG…"], menu: "file", run: (c) => c.files.exportImage("svg"), enabled: hasDiagram },
  { id: "file.exportPdf", label: ["PDF로 내보내기 (현재 다이어그램)…", "Export PDF (this diagram)…"], menu: "file", run: (c) => c.files.exportImage("pdf"), enabled: hasDiagram },
  { id: "file.exportAllPdf", label: ["PDF로 내보내기 (모든 다이어그램)…", "Export PDF (all diagrams)…"], menu: "file", run: (c) => c.files.exportAllPdf() },
  { id: "file.settings", label: ["환경 설정…", "Settings…"], menu: "file", group: true, run: (c) => c.ui.show("settings") },

  // Edit
  { id: "edit.undo", label: ["실행 취소", "Undo"], menu: "edit", shortcut: "Ctrl+Z", run: (c) => c.editor.undo(), enabled: (c) => c.editor.commands.canUndo },
  { id: "edit.redo", label: ["다시 실행", "Redo"], menu: "edit", shortcut: "Ctrl+Y", run: (c) => c.editor.redo(), enabled: (c) => c.editor.commands.canRedo },
  { id: "edit.redo2", label: ["다시 실행", "Redo"], shortcut: "Ctrl+Shift+Z", run: (c) => c.editor.redo() },
  { id: "edit.cut", label: ["잘라내기", "Cut"], menu: "edit", group: true, shortcut: "Ctrl+X", run: (c) => c.editor.cut(), enabled: hasShapes(1) },
  {
    id: "edit.copy",
    label: ["복사", "Copy"],
    menu: "edit",
    shortcut: "Ctrl+C",
    run: (c) => {
      if (c.editor.copy()) c.ui.copyToSystem();
    },
    enabled: hasShapes(1),
  },
  { id: "edit.paste", label: ["붙여넣기 (같은 요소의 뷰)", "Paste (views)"], menu: "edit", shortcut: "Ctrl+V", run: (c) => c.editor.paste("views"), enabled: (c) => !!c.editor.clip && hasDiagram(c) },
  { id: "edit.pasteDuplicate", label: ["붙여넣기 (모델 복제)", "Paste (duplicate model)"], menu: "edit", shortcut: "Ctrl+Shift+V", run: (c) => c.editor.paste("duplicate"), enabled: (c) => !!c.editor.clip && hasDiagram(c) },
  { id: "edit.duplicate", label: ["복제", "Duplicate"], menu: "edit", shortcut: "Ctrl+D", run: (c) => c.editor.duplicate(), enabled: hasShapes(1) },
  { id: "edit.delete", label: ["다이어그램에서 삭제", "Delete from Diagram"], menu: "edit", group: true, shortcut: "Delete", run: (c) => c.editor.deleteSelection(false), enabled: hasSelection },
  { id: "edit.deleteModel", label: ["모델에서 삭제", "Delete from Model"], menu: "edit", shortcut: "Ctrl+Delete", run: (c) => c.editor.deleteSelection(true), enabled: (c) => hasSelection(c) || c.editor.explorerSelection !== undefined },
  { id: "edit.rename", label: ["이름 편집", "Edit Name"], menu: "edit", shortcut: "F2", run: (c) => c.ui.editSelected(), enabled: hasSelection },
  { id: "edit.selectAll", label: ["모두 선택", "Select All"], menu: "edit", group: true, shortcut: "Ctrl+A", run: (c) => c.editor.selectAll(), enabled: hasDiagram },
  { id: "edit.find", label: ["찾기…", "Find…"], menu: "edit", shortcut: "Ctrl+F", run: (c) => c.ui.show("find") },
  { id: "edit.revealInExplorer", label: ["탐색기에서 찾기", "Select in Explorer"], menu: "edit", group: true, shortcut: "Alt+F1", run: (c) => c.editor.selectInExplorer(c.editor.selectedElements()[0]), enabled: (c) => c.editor.selectedElements().length > 0 },
  { id: "edit.shortcuts", label: ["단축키 설정…", "Keyboard Shortcuts…"], menu: "edit", run: (c) => c.ui.show("shortcuts") },
  { id: "edit.escape", label: ["도구 취소·선택 해제", "Cancel Tool / Deselect"], shortcut: "Escape", run: (c) => (c.editor.tool ? c.editor.setTool(undefined) : c.editor.select([])) },
  { id: "edit.nudgeLeft", label: ["왼쪽으로 1 이동", "Nudge Left"], shortcut: "ArrowLeft", run: (c) => c.editor.moveSelection(-1, 0), enabled: hasShapes(1) },
  { id: "edit.nudgeRight", label: ["오른쪽으로 1 이동", "Nudge Right"], shortcut: "ArrowRight", run: (c) => c.editor.moveSelection(1, 0), enabled: hasShapes(1) },
  { id: "edit.nudgeUp", label: ["위로 1 이동", "Nudge Up"], shortcut: "ArrowUp", run: (c) => c.editor.moveSelection(0, -1), enabled: hasShapes(1) },
  { id: "edit.nudgeDown", label: ["아래로 1 이동", "Nudge Down"], shortcut: "ArrowDown", run: (c) => c.editor.moveSelection(0, 1), enabled: hasShapes(1) },
  { id: "edit.nudgeLeft10", label: ["왼쪽으로 10 이동", "Move Left"], shortcut: "Shift+ArrowLeft", run: (c) => c.editor.moveSelection(-10, 0), enabled: hasShapes(1) },
  { id: "edit.nudgeRight10", label: ["오른쪽으로 10 이동", "Move Right"], shortcut: "Shift+ArrowRight", run: (c) => c.editor.moveSelection(10, 0), enabled: hasShapes(1) },
  { id: "edit.nudgeUp10", label: ["위로 10 이동", "Move Up"], shortcut: "Shift+ArrowUp", run: (c) => c.editor.moveSelection(0, -10), enabled: hasShapes(1) },
  { id: "edit.nudgeDown10", label: ["아래로 10 이동", "Move Down"], shortcut: "Shift+ArrowDown", run: (c) => c.editor.moveSelection(0, 10), enabled: hasShapes(1) },

  // View
  { id: "view.zoomIn", label: ["확대", "Zoom In"], menu: "view", shortcut: "Ctrl+=", run: (c) => c.editor.setZoom(c.editor.zoom * 1.25) },
  { id: "view.zoomOut", label: ["축소", "Zoom Out"], menu: "view", shortcut: "Ctrl+-", run: (c) => c.editor.setZoom(c.editor.zoom / 1.25) },
  { id: "view.zoom100", label: ["100 %", "100 %"], menu: "view", shortcut: "Ctrl+0", run: (c) => c.editor.setZoom(1) },
  { id: "view.zoomFit", label: ["화면에 맞춤", "Fit to Window"], menu: "view", shortcut: "Ctrl+Shift+0", run: (c) => c.ui.zoomFit(false), enabled: hasDiagram },
  { id: "view.zoomSelection", label: ["선택 영역에 맞춤", "Fit Selection"], menu: "view", shortcut: "Ctrl+Shift+9", run: (c) => c.ui.zoomFit(true), enabled: hasSelection },
  {
    id: "view.grid",
    label: ["그리드 표시", "Show Grid"],
    menu: "view",
    group: true,
    shortcut: "Ctrl+'",
    run: (c) => {
      c.editor.grid = { ...c.editor.grid, show: !c.editor.grid.show };
      c.editor.changed();
    },
  },
  {
    id: "view.snap",
    label: ["그리드에 맞춤 (스냅)", "Snap to Grid"],
    menu: "view",
    run: (c) => {
      c.editor.grid = { ...c.editor.grid, snap: !c.editor.grid.snap };
      c.editor.changed();
    },
  },
  { id: "view.explorer", label: ["모델 탐색기", "Model Explorer"], menu: "view", group: true, run: (c) => c.ui.toggle("explorer") },
  { id: "view.properties", label: ["속성 편집기", "Property Editor"], menu: "view", run: (c) => c.ui.toggle("properties") },
  { id: "view.toolbox", label: ["도구 상자", "Toolbox"], menu: "view", run: (c) => c.ui.toggle("toolbox") },
  { id: "view.minimap", label: ["전체 보기 (미니맵)", "Overview (Minimap)"], menu: "view", run: (c) => c.ui.toggle("minimap") },
  { id: "view.validation", label: ["검증 결과", "Validation Results"], menu: "view", run: (c) => c.ui.toggle("validation") },
  { id: "view.theme", label: ["라이트/다크 테마 전환", "Toggle Light/Dark Theme"], menu: "view", group: true, run: (c) => c.ui.toggleTheme() },
  { id: "view.language", label: ["English / 한국어", "한국어 / English"], menu: "view", run: (c) => c.ui.toggleLanguage() },
  { id: "view.focus", label: ["편집 영역 최대화", "Maximize Editing Area"], menu: "view", group: true, shortcut: "F11", run: (c) => c.ui.focusMode() },
  { id: "view.palette", label: ["명령 팔레트…", "Command Palette…"], menu: "view", shortcut: "Ctrl+K", run: (c) => c.ui.show("palette") },
  { id: "view.palette2", label: ["명령 팔레트…", "Command Palette…"], shortcut: "Ctrl+Shift+P", run: (c) => c.ui.show("palette") },

  // Model
  ...DIAGRAM_KIND_IDS.map(
    (kind, i): Command => ({
      id: `model.diagram.${kind}`,
      label: [`${DIAGRAM_KINDS[kind].label} 다이어그램 추가`, `Add ${DIAGRAM_KINDS[kind].labelEn} Diagram`],
      menu: "model",
      group: i === 0,
      run: (c) => c.editor.createDiagram(kind as DiagramKind),
    }),
  ),
  { id: "model.addAttribute", label: ["속성 추가", "Add Attribute"], menu: "model", group: true, run: (c) => c.editor.addMember("Property"), enabled: (c) => canHave(c, "ownedAttribute") },
  { id: "model.addOperation", label: ["오퍼레이션 추가", "Add Operation"], menu: "model", run: (c) => c.editor.addMember("Operation"), enabled: (c) => canHave(c, "ownedOperation") },
  { id: "model.addLiteral", label: ["리터럴 추가", "Add Literal"], menu: "model", run: (c) => c.editor.addMember("EnumerationLiteral"), enabled: (c) => canHave(c, "ownedLiteral") },
  { id: "model.validate", label: ["모델 검증", "Validate Model"], menu: "model", group: true, shortcut: "F7", run: (c) => {
    c.editor.runValidation();
    c.ui.toggle("validation");
  } },
  { id: "model.classesFromSequences", label: ["생명선 타입을 클래스로 만들기", "Classes from Lifeline Types"], menu: "model", run: (c) => c.editor.classesFromSequences() },

  // Arrange
  { id: "arrange.left", label: ["왼쪽 맞춤", "Align Left"], menu: "arrange", shortcut: "Alt+Shift+L", run: (c) => c.editor.align("left"), enabled: hasShapes(2) },
  { id: "arrange.center", label: ["가운데 맞춤", "Align Center"], menu: "arrange", shortcut: "Alt+Shift+C", run: (c) => c.editor.align("center"), enabled: hasShapes(2) },
  { id: "arrange.right", label: ["오른쪽 맞춤", "Align Right"], menu: "arrange", shortcut: "Alt+Shift+R", run: (c) => c.editor.align("right"), enabled: hasShapes(2) },
  { id: "arrange.top", label: ["위쪽 맞춤", "Align Top"], menu: "arrange", run: (c) => c.editor.align("top"), enabled: hasShapes(2) },
  { id: "arrange.middle", label: ["중간 맞춤", "Align Middle"], menu: "arrange", run: (c) => c.editor.align("middle"), enabled: hasShapes(2) },
  { id: "arrange.bottom", label: ["아래쪽 맞춤", "Align Bottom"], menu: "arrange", run: (c) => c.editor.align("bottom"), enabled: hasShapes(2) },
  { id: "arrange.distributeH", label: ["가로 간격 같게", "Distribute Horizontally"], menu: "arrange", group: true, run: (c) => c.editor.distribute("horizontal"), enabled: hasShapes(3) },
  { id: "arrange.distributeV", label: ["세로 간격 같게", "Distribute Vertically"], menu: "arrange", run: (c) => c.editor.distribute("vertical"), enabled: hasShapes(3) },
  { id: "arrange.sameWidth", label: ["같은 너비", "Same Width"], menu: "arrange", group: true, run: (c) => c.editor.sameSize("width"), enabled: hasShapes(2) },
  { id: "arrange.sameHeight", label: ["같은 높이", "Same Height"], menu: "arrange", run: (c) => c.editor.sameSize("height"), enabled: hasShapes(2) },
  { id: "arrange.sameSize", label: ["같은 크기", "Same Size"], menu: "arrange", run: (c) => c.editor.sameSize("both"), enabled: hasShapes(2) },
  { id: "arrange.straight", label: ["선: 사선", "Line: Straight"], menu: "arrange", group: true, run: (c) => c.editor.setRouting("straight"), enabled: hasEdges },
  { id: "arrange.orthogonal", label: ["선: 직각", "Line: Orthogonal"], menu: "arrange", run: (c) => c.editor.setRouting("orthogonal"), enabled: hasEdges },
  { id: "arrange.curved", label: ["선: 곡선", "Line: Curved"], menu: "arrange", run: (c) => c.editor.setRouting("curved"), enabled: hasEdges },
  { id: "arrange.front", label: ["맨 앞으로", "Bring to Front"], menu: "arrange", group: true, run: (c) => c.editor.order(true), enabled: hasSelection },
  { id: "arrange.back", label: ["맨 뒤로", "Send to Back"], menu: "arrange", run: (c) => c.editor.order(false), enabled: hasSelection },
  { id: "arrange.layout", label: ["자동 배치", "Auto Layout"], menu: "arrange", group: true, shortcut: "Ctrl+L", run: (c) => c.editor.autoLayout(), enabled: hasDiagram },

  // Help
  { id: "help.shortcuts", label: ["단축키 목록", "Keyboard Shortcuts"], menu: "help", run: (c) => c.ui.show("shortcuts") },
  { id: "help.about", label: ["FreeModeler 정보·라이선스", "About FreeModeler / Licenses"], menu: "help", run: (c) => c.ui.show("about") },
];

function canHave(c: AppContext, role: string): boolean {
  const target = c.editor.selectedElements()[0];
  return target !== undefined && c.editor.repo.metaclassOf(target).features.get(role)?.kind === "contains";
}

export const COMMAND_BY_ID = new Map(COMMANDS.map((c) => [c.id, c]));
