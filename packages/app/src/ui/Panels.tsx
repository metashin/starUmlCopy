/** Minimap (FR-UI-08), validation results (FR-VAL-01) and the status bar. */
import { PROJECT_FORMAT, search, type Issue } from "@freemodeler/core";
import type { DiagramLayout, Point } from "@freemodeler/render";
import type { Editor } from "../editor/editor.ts";
import { pick, t } from "../editor/i18n.ts";

export interface Viewport {
  x: number;
  y: number;
  w: number;
  h: number;
  layout: DiagramLayout;
  svg: string;
}

const MINI_W = 200;
const MINI_H = 140;

export function Minimap({ viewport, onNavigate }: { viewport: Viewport | undefined; onNavigate(centre: Point): void }) {
  if (!viewport) return null;
  const b = viewport.layout.bounds;
  const pad = 20;
  const box = { x: Math.min(b.x, viewport.x) - pad, y: Math.min(b.y, viewport.y) - pad, w: 0, h: 0 };
  box.w = Math.max(b.x + b.w, viewport.x + viewport.w) + pad - box.x;
  box.h = Math.max(b.y + b.h, viewport.y + viewport.h) + pad - box.y;
  const scale = Math.min(MINI_W / box.w, MINI_H / box.h);
  const go = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.buttons !== 1 && e.type !== "pointerdown") return;
    const rect = e.currentTarget.getBoundingClientRect();
    onNavigate([(e.clientX - rect.left) / scale + box.x, (e.clientY - rect.top) / scale + box.y]);
  };
  return (
    <div className="fm-minimap" aria-label={t("minimap")}>
      <svg width={box.w * scale} height={box.h * scale} onPointerDown={go} onPointerMove={go}>
        <g transform={`scale(${scale}) translate(${-box.x} ${-box.y})`}>
          <g dangerouslySetInnerHTML={{ __html: viewport.svg }} />
          <rect className="fm-minimap-view" x={viewport.x} y={viewport.y} width={viewport.w} height={viewport.h} strokeWidth={2 / scale} />
        </g>
      </svg>
    </div>
  );
}

const SEVERITY_ICON: Record<Issue["severity"], string> = { error: "⛔", warning: "⚠", info: "ℹ" };

export function ValidationPanel({ editor, onClose }: { editor: Editor; onClose(): void }) {
  const repo = editor.repo;
  const issues = editor.issues;
  return (
    <section className="fm-validation" aria-label={t("validation")}>
      <header>
        <h2>
          {t("validation")} <span className="fm-muted">({issues.length})</span>
        </h2>
        <button className="fm-button" onClick={() => editor.runValidation()}>
          {pick("다시 검증", "Validate Again")}
        </button>
        <button className="fm-icon-button" title={t("close")} onClick={onClose}>
          ×
        </button>
      </header>
      <ul>
        {issues.length === 0 && <li className="fm-empty">{pick("문제가 없습니다. (모델 → 모델 검증으로 다시 검사)", "No problems found.")}</li>}
        {issues.map((issue, i) => (
          <li key={i} className={`fm-issue fm-issue-${issue.severity}`} onClick={() => repo.has(issue.element) && editor.reveal(issue.element)}>
            <span className="fm-issue-icon">{SEVERITY_ICON[issue.severity]}</span>
            <span className="fm-issue-message">{issue.message}</span>
            <span className="fm-muted">{repo.has(issue.element) ? search.qualifiedName(repo, issue.element) || repo.data(issue.element).mc : ""}</span>
            <span className="fm-issue-rule">{issue.rule}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StatusBar({ editor, onToggleGrid, onToggleSnap, onShowIssues }: { editor: Editor; onToggleGrid(): void; onToggleSnap(): void; onShowIssues(): void }) {
  const message = editor.message;
  const kind = editor.activeKind;
  return (
    <footer className="fm-status" role="status">
      <span className={`fm-status-message fm-status-${message?.kind ?? "info"}`} title={message?.text}>
        {message?.text ?? t("ready")}
      </span>
      <span className="fm-spacer" />
      {editor.file.readOnly && <span className="fm-badge">{t("readOnly")}</span>}
      {editor.lastAutosave && <span title={pick("복구용 자동 저장", "Recovery autosave")}>{pick("자동 저장", "Autosaved")} {editor.lastAutosave.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
      {editor.issues.length > 0 && (
        <button className="fm-status-toggle" title={t("validation")} onClick={onShowIssues}>
          {pick("검증", "Issues")} ⛔{editor.issues.filter((i) => i.severity === "error").length} ⚠{editor.issues.filter((i) => i.severity === "warning").length}
        </button>
      )}
      <span>
        {editor.file.name}
        {editor.modified ? ` · ${t("modified")}` : ""}
      </span>
      <span>
        {editor.file.format === "mdj" ? ".mdj" : `${PROJECT_FORMAT.extension} v${PROJECT_FORMAT.version}`}
      </span>
      {kind && <span>{t("diagram")}: {kind}</span>}
      {editor.selection.length > 0 && <span>{pick(`선택 ${editor.selection.length}`, `${editor.selection.length} selected`)}</span>}
      <button className="fm-status-toggle" aria-pressed={editor.grid.show} onClick={onToggleGrid}>
        {t("grid")} {editor.grid.size}
      </button>
      <button className="fm-status-toggle" aria-pressed={editor.grid.snap} onClick={onToggleSnap}>
        {t("snap")}
      </button>
      <span>{Math.round(editor.zoom * 100)} %</span>
    </footer>
  );
}
