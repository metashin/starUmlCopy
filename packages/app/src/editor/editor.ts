/**
 * Editor state and actions (Application layer, docs/03 section 2). Holds the
 * project, open diagram tabs, selection and tool, and turns user actions into
 * model commands. Free of DOM and React so it can be tested headless; the UI
 * subscribes and re-renders on every change.
 */
import {
  arrange,
  classes,
  clipboard,
  CommandManager,
  DIAGRAM_KINDS,
  diagrams,
  elements,
  exportMdj,
  importMdj,
  kinds,
  layout,
  ModelError,
  readProject,
  Repository,
  search,
  sequence,
  text,
  validate,
  writeProject,
  type DiagramKind,
  type Issue,
} from "@freemodeler/core";

export type FileFormat = "fmproj" | "mdj";
export type Language = "ko" | "en";

export interface Message {
  kind: "info" | "warning" | "error";
  text: string;
}

export interface GridSettings {
  show: boolean;
  size: number;
  snap: boolean;
}

export interface FileInfo {
  name: string;
  path?: string;
  format: FileFormat;
  readOnly: boolean;
}

type Listener = () => void;

export class Editor {
  repo: Repository;
  commands: CommandManager;
  file: FileInfo = { name: "새 프로젝트.fmproj", format: "fmproj", readOnly: false };
  tabs: string[] = [];
  active: string | undefined;
  /** Selected views on the active diagram. */
  selection: string[] = [];
  /** Element selected in the model explorer (shown in the property editor when nothing is selected on the canvas). */
  explorerSelection: string | undefined;
  tool: string | undefined;
  /** Keep the tool after creating an element (double-click on a tool). */
  toolSticky = false;
  zoom = 1;
  grid: GridSettings = { show: true, size: 10, snap: true };
  issues: Issue[] = [];
  message: Message | undefined;
  clip: clipboard.ClipData | undefined;
  /** Bumps on every change; the UI re-renders when it changes. */
  revision = 0;
  private listeners = new Set<Listener>();
  private unsubscribe: () => void = () => {};
  /** Revision at the last autosave, to skip unchanged autosaves. */
  autosavedRevision = -1;
  /** Time of the last recovery copy (shown in the status bar). */
  lastAutosave: Date | undefined;

  constructor(repo?: Repository) {
    this.repo = repo ?? Editor.emptyProject();
    this.commands = new CommandManager(this.repo);
    this.attach();
    this.openFirstDiagram();
  }

  static emptyProject(): Repository {
    const repo = Repository.createProject("Untitled");
    const commands = new CommandManager(repo);
    const model = repo.children(repo.rootId, "packagedElement")[0]!;
    commands.run("새 프로젝트", (r) => diagrams.createDiagram(r, model, "class", "Main"));
    return repo;
  }

  // ---------------------------------------------------------------- change notification

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getRevision = (): number => this.revision;

  changed(): void {
    this.revision++;
    for (const l of this.listeners) l();
  }

  private attach(): void {
    this.unsubscribe();
    this.unsubscribe = this.commands.onChange(() => {
      // Views and diagrams deleted by the change leave the selection and tabs.
      this.selection = this.selection.filter((v) => this.repo.has(v));
      this.tabs = this.tabs.filter((d) => this.repo.has(d));
      if (this.active !== undefined && !this.repo.has(this.active)) this.active = this.tabs[0];
      if (this.explorerSelection !== undefined && !this.repo.has(this.explorerSelection)) this.explorerSelection = undefined;
      this.changed();
    });
  }

  notify(kind: Message["kind"], text: string): void {
    this.message = { kind, text };
    this.changed();
  }

  /** Run a model change as one undoable step; model errors become messages. */
  run<T>(label: string, fn: (repo: Repository) => T): T | undefined {
    try {
      return this.commands.run(label, fn);
    } catch (error) {
      if (error instanceof ModelError) {
        this.notify("error", error.message);
        return undefined;
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------- project

  get modified(): boolean {
    return this.commands.modified;
  }

  get title(): string {
    return `${this.modified ? "● " : ""}${this.file.name} — FreeModeler`;
  }

  load(repo: Repository, file: FileInfo, warnings: string[] = []): void {
    this.repo = repo;
    this.commands = new CommandManager(repo);
    this.attach();
    this.file = file;
    this.tabs = [];
    this.active = undefined;
    this.selection = [];
    this.explorerSelection = undefined;
    this.issues = [];
    this.tool = undefined;
    this.openFirstDiagram();
    this.message = warnings.length ? { kind: "warning", text: warnings.join(" ") } : { kind: "info", text: `${file.name}을(를) 열었습니다.` };
    this.changed();
  }

  newProject(): void {
    this.load(Editor.emptyProject(), { name: "새 프로젝트.fmproj", format: "fmproj", readOnly: false });
  }

  /** Open project text by its file name (.fmproj or .mdj). Throws ModelError for unreadable files. */
  openText(textContent: string, name: string, path?: string): void {
    if (/\.mdj$/i.test(name)) {
      const { repository, warnings } = importMdj(textContent);
      this.load(repository, { name, ...(path ? { path } : {}), format: "mdj", readOnly: false }, warnings);
    } else if (/\.uml$/i.test(name)) {
      throw new ModelError("StarUML 1.x(.uml) 파일은 아직 열 수 없습니다. 실제 샘플 파일을 받은 뒤 지원합니다 (docs/04 8절).");
    } else {
      const { repository, readOnly, warnings } = readProject(textContent);
      this.load(repository, { name, ...(path ? { path } : {}), format: "fmproj", readOnly }, warnings);
    }
  }

  /** Project text in a format; marks the project saved when it is the project's own file. */
  serialize(format: FileFormat = this.file.format): { text: string; warnings: string[] } {
    if (format === "mdj") return exportMdj(this.repo);
    return { text: writeProject(this.repo), warnings: [] };
  }

  saved(name: string, path: string | undefined, format: FileFormat): void {
    this.file = { name, ...(path ? { path } : {}), format, readOnly: false };
    this.commands.markSaved();
    this.notify("info", `${name}에 저장했습니다.`);
  }

  // ---------------------------------------------------------------- diagrams and tabs

  private openFirstDiagram(): void {
    const first = [...this.repo.ofKind("Diagram")].sort((a, b) => Number(this.repo.get(b, "isDefault") ?? false) - Number(this.repo.get(a, "isDefault") ?? false))[0];
    if (first !== undefined) this.openDiagram(first);
  }

  openDiagram(diagram: string): void {
    if (!this.tabs.includes(diagram)) this.tabs.push(diagram);
    if (this.active !== diagram) {
      this.active = diagram;
      this.selection = [];
      this.tool = undefined;
      // The property editor shows the diagram until something on it is selected.
      this.explorerSelection = diagram;
    }
    this.changed();
  }

  closeDiagram(diagram: string): void {
    const index = this.tabs.indexOf(diagram);
    if (index < 0) return;
    this.tabs.splice(index, 1);
    if (this.active === diagram) {
      this.active = this.tabs[Math.min(index, this.tabs.length - 1)];
      this.selection = [];
    }
    this.changed();
  }

  moveTab(from: number, to: number): void {
    const [tab] = this.tabs.splice(from, 1);
    if (tab === undefined) return;
    this.tabs.splice(Math.max(0, Math.min(to, this.tabs.length)), 0, tab);
    this.changed();
  }

  get activeKind(): DiagramKind | undefined {
    return this.active !== undefined ? kinds.diagramKind(this.repo, this.active) : undefined;
  }

  createDiagram(kind: DiagramKind, owner?: string): string | undefined {
    const target = owner ?? this.explorerSelection ?? this.defaultPackage();
    const id = this.run(`${DIAGRAM_KINDS[kind].label} 다이어그램 추가`, (r) => {
      const where = r.isKindOf(target, "Namespace") ? target : sequence.namespaceOf(r, target);
      return diagrams.createDiagram(r, where, kind);
    });
    if (id !== undefined) this.openDiagram(id);
    return id;
  }

  defaultPackage(): string {
    if (this.active !== undefined) {
      const owner = this.repo.owner(this.active)!;
      return this.repo.isKindOf(owner, "Package") ? owner : sequence.namespaceOf(this.repo, owner);
    }
    return this.repo.children(this.repo.rootId, "packagedElement").find((c) => this.repo.isKindOf(c, "Package")) ?? this.repo.rootId;
  }

  // ---------------------------------------------------------------- selection and tools

  select(views: readonly string[], mode: "replace" | "add" | "toggle" = "replace"): void {
    if (mode === "replace") this.selection = [...new Set(views)];
    else if (mode === "add") this.selection = [...new Set([...this.selection, ...views])];
    else {
      const set = new Set(this.selection);
      for (const v of views) {
        if (set.has(v)) set.delete(v);
        else set.add(v);
      }
      this.selection = [...set];
    }
    const element = this.selection.length === 1 ? this.repo.get<string | undefined>(this.selection[0]!, "element") : undefined;
    if (element !== undefined) this.explorerSelection = element;
    this.changed();
  }

  selectAll(): void {
    if (this.active !== undefined) this.select(this.repo.children(this.active, "views"));
  }

  /** Select a model element in the explorer; the property editor then shows it instead of the canvas selection. */
  selectInExplorer(element: string | undefined): void {
    this.explorerSelection = element;
    this.selection = [];
    this.changed();
  }

  /** Open a diagram showing the element and select its view there. */
  reveal(element: string): void {
    this.explorerSelection = element;
    if (this.repo.isKindOf(element, "Diagram")) {
      this.openDiagram(element);
      return;
    }
    const views = diagrams.viewsOf(this.repo, element);
    const inActive = views.filter((v) => this.active !== undefined && diagrams.diagramOf(this.repo, v) === this.active);
    if (inActive.length) {
      this.select(inActive);
      return;
    }
    if (views.length) {
      this.openDiagram(diagrams.diagramOf(this.repo, views[0]!));
      this.select([views[0]!]);
      return;
    }
    this.changed();
  }

  setTool(tool: string | undefined, sticky = false): void {
    this.tool = tool;
    this.toolSticky = sticky && tool !== undefined;
    this.changed();
  }

  /** Elements of the selected views (or the explorer selection). */
  selectedElements(): string[] {
    const fromViews = this.selection.map((v) => this.repo.get<string | undefined>(v, "element")).filter((e): e is string => e !== undefined && this.repo.has(e));
    if (fromViews.length) return [...new Set(fromViews)];
    return this.explorerSelection !== undefined && this.repo.has(this.explorerSelection) ? [this.explorerSelection] : [];
  }

  // ---------------------------------------------------------------- creating and connecting

  createNode(toolId: string, x: number, y: number, container?: string): string | undefined {
    const diagram = this.active;
    if (diagram === undefined) return undefined;
    const label = kinds.TOOLS[toolId]?.label ?? toolId;
    const [sx, sy] = this.grid.snap ? [arrange.snap(x, this.grid.size), arrange.snap(y, this.grid.size)] : [x, y];
    const created = this.run(`${label} 추가`, (r) => diagrams.createNode(r, diagram, toolId, sx, sy, container));
    if (!this.toolSticky) this.tool = undefined;
    if (created) this.select([created.shape]);
    return created?.shape;
  }

  connect(toolId: string, source: string, target: string, y?: number): string | undefined {
    const diagram = this.active;
    if (diagram === undefined) return undefined;
    const label = kinds.TOOLS[toolId]?.label ?? toolId;
    const result = this.run(`${label} 연결`, (r) => diagrams.connectByTool(r, diagram, toolId, source, target, y !== undefined ? { y } : {}));
    if (!this.toolSticky) this.tool = undefined;
    if (result) this.select([result.edge]);
    return result?.edge;
  }

  /** Show model elements (dragged from the explorer) at a point. */
  showElements(elementIds: readonly string[], x: number, y: number): void {
    const diagram = this.active;
    if (diagram === undefined) return;
    const shapes = this.run("다이어그램에 표시", (r) =>
      elementIds.map((e, i) => {
        const existing = diagrams.viewsOf(r, e, diagram).find((v) => r.data(v).mc === "Shape");
        return existing ?? diagrams.showElement(r, diagram, e, x + i * 30, y + i * 30);
      }),
    );
    if (shapes) this.select(shapes);
  }

  // ---------------------------------------------------------------- editing figures

  moveSelection(dx: number, dy: number, views = this.selection): void {
    const diagram = this.active;
    if (diagram === undefined || (!dx && !dy) || !views.length) return;
    const messageEdges = views.filter((v) => this.isMessageEdge(v));
    this.run("이동", (r) => {
      for (const e of messageEdges) diagrams.moveMessageTo(r, e, diagrams.messageY(r, e) + dy);
      const rest = views.filter((v) => !messageEdges.includes(v));
      // Lifeline heads stay at the top of a sequence diagram (arrange.movesSidewaysOnly).
      const moved = arrange.moveViews(r, rest, dx, dy);
      diagrams.afterMove(r, diagram, moved);
    });
  }

  isMessageEdge(view: string): boolean {
    if (!this.repo.has(view) || this.repo.data(view).mc !== "Edge") return false;
    const e = this.repo.get<string | undefined>(view, "element");
    return e !== undefined && this.repo.has(e) && this.repo.data(e).mc === "Message";
  }

  resize(view: string, box: arrange.Box): void {
    const diagram = this.active;
    this.run("크기 조절", (r) => {
      arrange.resizeShape(r, view, box);
      if (diagram !== undefined) diagrams.afterMove(r, diagram, [view]);
    });
  }

  /** Heights of the operands of a combined fragment view, top to bottom. */
  setOperandHeights(view: string, heights: readonly number[]): void {
    this.run("조각 칸 크기 조절", (r) => arrange.setOperandHeights(r, view, heights));
  }

  setEdgePoints(edge: string, points: number[][]): void {
    this.run("연결선 꺾임점", (r) => r.set(edge, "points", points.map(([x, y]) => [Math.round(x!), Math.round(y!)])));
  }

  reconnect(edge: string, end: "source" | "target", view: string): void {
    this.run("연결선 끝 다시 연결", (r) => diagrams.reconnect(r, edge, end, view));
  }

  deleteSelection(fromModel: boolean): void {
    const views = this.selection.filter((v) => this.repo.has(v));
    if (!views.length) {
      if (fromModel && this.explorerSelection !== undefined) this.deleteElement(this.explorerSelection);
      return;
    }
    this.run(fromModel ? "모델에서 삭제" : "다이어그램에서 삭제", (r) => (fromModel ? diagrams.deleteFromModel(r, views) : diagrams.removeViews(r, views)));
    this.selection = [];
    this.changed();
  }

  deleteElement(element: string): void {
    if (element === this.repo.rootId) return;
    this.run("모델에서 삭제", (r) => r.delete(element));
  }

  applyText(target: { view?: string; element?: string }, value: string): void {
    this.run("이름 편집", (r) => text.applyText(r, target, value));
  }

  // ---------------------------------------------------------------- clipboard

  copy(): boolean {
    const shapes = this.selection.filter((v) => this.repo.has(v) && this.repo.data(v).mc === "Shape");
    if (!shapes.length) return false;
    try {
      this.clip = clipboard.copyViews(this.repo, shapes);
      this.notify("info", `도형 ${shapes.length}개를 복사했습니다.`);
      return true;
    } catch (error) {
      if (error instanceof ModelError) this.notify("error", error.message);
      return false;
    }
  }

  cut(): void {
    if (this.copy()) this.deleteSelection(false);
  }

  paste(mode: "views" | "duplicate" = "views", data = this.clip): void {
    if (this.active === undefined || !data) return;
    const diagram = this.active;
    const views = this.run(mode === "views" ? "붙여넣기" : "복제하여 붙여넣기", (r) => clipboard.pasteViews(r, diagram, data, mode));
    if (views) this.select(views);
  }

  duplicate(): void {
    if (this.copy()) this.paste("duplicate");
  }

  // ---------------------------------------------------------------- arranging

  align(mode: arrange.AlignMode): void {
    this.run("정렬", (r) => arrange.align(r, this.selection, mode));
  }

  distribute(axis: "horizontal" | "vertical"): void {
    this.run("같은 간격", (r) => arrange.distribute(r, this.selection, axis));
  }

  sameSize(what: "width" | "height" | "both"): void {
    this.run("같은 크기", (r) => arrange.sameSize(r, this.selection, what));
  }

  setStyle(patch: arrange.ViewStyle, targets = this.selection.length ? this.selection : this.active !== undefined ? [this.active] : []): void {
    this.run("서식", (r) => arrange.setStyle(r, targets, patch));
  }

  setRouting(routing: "straight" | "orthogonal" | "curved"): void {
    this.run("선 모양", (r) => {
      for (const e of this.selection.filter((v) => r.data(v).mc === "Edge")) {
        r.set(e, "routing", routing);
        if (routing !== "curved" && (r.get<number[][] | undefined>(e, "points") ?? []).length > 2) r.set(e, "points", []);
      }
    });
  }

  /** Bring views to the front (end of the diagram's view list) or send them to the back. */
  order(toFront: boolean): void {
    const diagram = this.active;
    if (diagram === undefined) return;
    this.run(toFront ? "맨 앞으로" : "맨 뒤로", (r) => {
      for (const v of toFront ? this.selection : [...this.selection].reverse()) r.move(v, diagram, "views", toFront ? undefined : 0);
    });
  }

  autoLayout(): void {
    const diagram = this.active;
    if (diagram !== undefined) this.run("자동 배치", (r) => layout.autoLayout(r, diagram));
  }

  // ---------------------------------------------------------------- model

  setProperty(elementIds: readonly string[], key: string, value: unknown): void {
    this.run("속성 변경", (r) => {
      for (const id of elementIds) r.set(id, key, value === "" ? undefined : value);
    });
  }

  addMember(kind: "Property" | "Operation" | "EnumerationLiteral", classifier?: string): string | undefined {
    const target = classifier ?? this.selectedElements()[0];
    if (target === undefined) return undefined;
    return this.run(kind === "Property" ? "속성 추가" : kind === "Operation" ? "오퍼레이션 추가" : "리터럴 추가", (r) => classes.addMember(r, target, kind));
  }

  /** Move an element under another owner in the explorer (FR-PRJ-03). */
  moveElement(element: string, newOwner: string): void {
    this.run("소유 요소 변경", (r) => {
      if (r.isKindOf(element, "Diagram")) {
        r.move(element, newOwner, "ownedDiagram");
        return;
      }
      const role = elements.roleFor(r, newOwner, r.data(element).mc);
      if (role === undefined) throw new ModelError(`${r.name(newOwner) || r.data(newOwner).mc}에는 이 요소를 둘 수 없습니다.`);
      r.move(element, newOwner, role);
    });
  }

  createElementIn(owner: string, metaclass: string): string | undefined {
    const id = this.run(`${metaclass} 추가`, (r) => elements.createElement(r, metaclass, owner));
    if (id !== undefined) this.selectInExplorer(id);
    return id;
  }

  runValidation(): Issue[] {
    this.issues = validate(this.repo);
    const errors = this.issues.filter((i) => i.severity === "error").length;
    this.notify(errors ? "warning" : "info", `검증 결과: 오류 ${errors}개, 경고 ${this.issues.filter((i) => i.severity === "warning").length}개, 참고 ${this.issues.filter((i) => i.severity === "info").length}개`);
    return this.issues;
  }

  classesFromSequences(): void {
    const counts = this.run("생명선 타입을 클래스로", (r) => sequence.classesFromSequences(r));
    if (counts) this.notify("info", `클래스 ${counts.classes}개, 오퍼레이션 ${counts.operations}개를 만들고 생명선 ${counts.lifelines}개, 메시지 ${counts.messages}개를 연결했습니다.`);
  }

  find(query: search.SearchQuery): search.SearchHit[] {
    return search.search(this.repo, query);
  }

  undo(): void {
    if (!this.commands.undo()) this.notify("info", "되돌릴 작업이 없습니다.");
  }

  redo(): void {
    if (!this.commands.redo()) this.notify("info", "다시 실행할 작업이 없습니다.");
  }

  setZoom(zoom: number): void {
    this.zoom = Math.min(4, Math.max(0.1, Math.round(zoom * 100) / 100));
    this.changed();
  }
}
