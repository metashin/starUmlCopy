/** Modal dialogs: find, command palette, shortcuts, settings, about, recovery. */
import { useEffect, useMemo, useRef, useState } from "react";
import { PROJECT_FORMAT, search } from "@freemodeler/core";
import { COMMANDS, type AppContext } from "../editor/commands.ts";
import type { Editor, Language } from "../editor/editor.ts";
import { pick, t } from "../editor/i18n.ts";
import { comboOfEvent, formatCombo, parseCombo, sameCombo } from "../editor/shortcuts.ts";
import type { ThemeSetting } from "../theme/theme.ts";
import { Icon } from "./icons.tsx";
import { APP_VERSION } from "../version.ts";

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div className="fm-modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`fm-modal${wide ? " fm-modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => e.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button className="fm-icon-button" title={t("close")} onClick={onClose}>
            ×
          </button>
        </header>
        <div className="fm-modal-body">{children}</div>
      </div>
    </div>
  );
}

/** Up/Down/Enter over a result list. */
function useListKeys<T>(items: T[], onPick: (item: T) => void) {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [items.length]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && items[index] !== undefined) {
      e.preventDefault();
      onPick(items[index]!);
    }
  };
  return { index, setIndex, onKeyDown };
}

const FIND_KINDS = ["", "Package", "Classifier", "Class", "Interface", "Enumeration", "Property", "Operation", "Actor", "UseCase", "Component", "Node", "Lifeline", "Message", "Activity", "ActivityNode", "StateMachine", "State", "Stereotype", "Diagram"];

export function FindDialog({ editor, onClose }: { editor: Editor; onClose(): void }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState("");
  const [stereotype, setStereotype] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [includeText, setIncludeText] = useState(false);
  const hits = useMemo(
    () => (text.trim() || kind || stereotype ? editor.find({ text: text.trim(), ...(kind ? { kinds: [kind] } : {}), ...(stereotype ? { stereotype } : {}), regex, caseSensitive, includeText, limit: 500 }) : []),
    [editor, text, kind, stereotype, regex, caseSensitive, includeText],
  );
  const open = (hit: search.SearchHit) => {
    editor.reveal(hit.id);
    onClose();
  };
  const list = useListKeys(hits, open);
  return (
    <Modal title={t("search")} onClose={onClose} wide>
      <div className="fm-find-form">
        <input autoFocus type="search" value={text} placeholder={pick("이름 (설명 포함 선택 가능)", "Name (optionally text)")} onChange={(e) => setText(e.target.value)} onKeyDown={list.onKeyDown} />
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t("kind")}>
          {FIND_KINDS.map((k) => (
            <option key={k} value={k}>
              {k || pick("모든 종류", "All kinds")}
            </option>
          ))}
        </select>
        <input value={stereotype} placeholder={pick("스테레오타입", "Stereotype")} onChange={(e) => setStereotype(e.target.value)} />
        <label>
          <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} /> {pick("대소문자 구분", "Match case")}
        </label>
        <label>
          <input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> {pick("정규식", "Regex")}
        </label>
        <label>
          <input type="checkbox" checked={includeText} onChange={(e) => setIncludeText(e.target.checked)} /> {pick("설명·노트 포함", "Include text")}
        </label>
      </div>
      <ul className="fm-results">
        {hits.map((h, i) => (
          <li key={h.id} aria-selected={i === list.index} onMouseEnter={() => list.setIndex(i)} onClick={() => open(h)}>
            <Icon name={h.mc} size={16} />
            <span>{h.name || `(${h.mc})`}</span>
            <span className="fm-muted">{h.path}</span>
          </li>
        ))}
        {(text.trim() || kind || stereotype) && hits.length === 0 && <li className="fm-empty">{pick("찾은 요소가 없습니다.", "No matches.")}</li>}
      </ul>
      <p className="fm-muted">{pick(`${hits.length}개`, `${hits.length} found`)}</p>
    </Modal>
  );
}

export function CommandPalette({ ctx, shortcutOf, onClose }: { ctx: AppContext; shortcutOf(id: string): string | undefined; onClose(): void }) {
  const [query, setQuery] = useState("");
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return COMMANDS.filter((c) => (c.menu !== undefined || c.shortcut !== undefined) && (!q || c.label.some((l) => l.toLowerCase().includes(q)) || c.id.toLowerCase().includes(q)));
  }, [query]);
  const run = (c: (typeof COMMANDS)[number]) => {
    onClose();
    if (!c.enabled || c.enabled(ctx)) c.run(ctx);
  };
  const list = useListKeys(items, run);
  return (
    <Modal title={t("commandPalette")} onClose={onClose}>
      <input className="fm-palette-input" autoFocus value={query} placeholder={pick("명령 이름", "Command name")} onChange={(e) => setQuery(e.target.value)} onKeyDown={list.onKeyDown} />
      <ul className="fm-results">
        {items.map((c, i) => {
          const disabled = c.enabled ? !c.enabled(ctx) : false;
          return (
            <li key={c.id} aria-selected={i === list.index} aria-disabled={disabled || undefined} className={disabled ? "fm-disabled" : undefined} onMouseEnter={() => list.setIndex(i)} onClick={() => run(c)}>
              <span>{pick(...c.label)}</span>
              <span className="fm-muted">{c.menu ? t(c.menu) : ""}</span>
              <kbd>{shortcutOf(c.id) ?? ""}</kbd>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

export function ShortcutsDialog({ overrides, onChange, onClose }: { overrides: Record<string, string>; onChange(next: Record<string, string>): void; onClose(): void }) {
  const [recording, setRecording] = useState<string | undefined>();
  const [filter, setFilter] = useState("");
  const effective = (id: string) => overrides[id] ?? COMMANDS.find((c) => c.id === id)?.shortcut ?? "";
  const conflicts = (id: string): string[] => {
    const combo = parseCombo(effective(id));
    if (!combo) return [];
    return COMMANDS.filter((c) => c.id !== id && parseCombo(effective(c.id)) && sameCombo(parseCombo(effective(c.id))!, combo)).map((c) => pick(...c.label));
  };
  useEffect(() => {
    if (recording === undefined) return;
    const key = (e: KeyboardEvent) => {
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRecording(undefined);
      onChange({ ...overrides, [recording]: formatCombo(comboOfEvent(e)) });
      setRecording(undefined);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [recording, overrides, onChange]);
  const q = filter.trim().toLowerCase();
  return (
    <Modal title={t("shortcuts")} onClose={() => recording === undefined && onClose()} wide>
      <input type="search" value={filter} placeholder={pick("명령 찾기", "Filter commands")} onChange={(e) => setFilter(e.target.value)} />
      <table className="fm-shortcuts">
        <tbody>
          {COMMANDS.filter((c) => !q || c.label.some((l) => l.toLowerCase().includes(q))).map((c) => {
            const clash = conflicts(c.id);
            return (
              <tr key={c.id}>
                <th>{pick(...c.label)}</th>
                <td>
                  <kbd>{recording === c.id ? pick("키를 누르세요… (Esc 취소)", "Press keys… (Esc cancels)") : effective(c.id) || "—"}</kbd>
                  {clash.length > 0 && <span className="fm-warn"> ⚠ {pick("중복", "Conflict")}: {clash.join(", ")}</span>}
                </td>
                <td>
                  <button className="fm-button" onClick={() => setRecording(c.id)}>
                    {pick("변경", "Change")}
                  </button>
                  <button className="fm-button" onClick={() => onChange({ ...overrides, [c.id]: "" })}>
                    {pick("없음", "None")}
                  </button>
                  {c.id in overrides && (
                    <button
                      className="fm-button"
                      onClick={() => {
                        const next = { ...overrides };
                        delete next[c.id];
                        onChange(next);
                      }}
                    >
                      {pick("기본값", "Default")}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        <button className="fm-button" onClick={() => onChange({})}>
          {pick("모두 기본값으로", "Reset All")}
        </button>
      </p>
    </Modal>
  );
}

export interface Settings {
  autosaveMinutes: number;
  language: Language;
  theme: ThemeSetting;
}

export function SettingsDialog({ editor, settings, onChange, onClose }: { editor: Editor; settings: Settings; onChange(s: Settings): void; onClose(): void }) {
  const grid = editor.grid;
  const setGrid = (patch: Partial<typeof grid>) => {
    editor.grid = { ...grid, ...patch };
    localStorage.setItem("freemodeler.grid", JSON.stringify(editor.grid));
    editor.changed();
  };
  return (
    <Modal title={pick("환경 설정", "Settings")} onClose={onClose}>
      <table className="fm-fields">
        <tbody>
          <tr>
            <th>{pick("언어", "Language")}</th>
            <td>
              <select value={settings.language} onChange={(e) => onChange({ ...settings, language: e.target.value as Language })}>
                <option value="ko">한국어</option>
                <option value="en">English</option>
              </select>
            </td>
          </tr>
          <tr>
            <th>{pick("테마", "Theme")}</th>
            <td>
              <select value={settings.theme} onChange={(e) => onChange({ ...settings, theme: e.target.value as ThemeSetting })}>
                <option value="system">{pick("시스템 설정 따르기", "Follow system")}</option>
                <option value="light">{pick("라이트", "Light")}</option>
                <option value="dark">{pick("다크", "Dark")}</option>
              </select>
            </td>
          </tr>
          <tr>
            <th>{pick("자동 저장 (복구용)", "Autosave (recovery)")}</th>
            <td>
              <select value={settings.autosaveMinutes} onChange={(e) => onChange({ ...settings, autosaveMinutes: Number(e.target.value) })}>
                <option value={0}>{pick("끄기", "Off")}</option>
                {[1, 2, 5, 10].map((m) => (
                  <option key={m} value={m}>
                    {pick(`${m}분마다`, `Every ${m} min`)}
                  </option>
                ))}
              </select>
            </td>
          </tr>
          <tr>
            <th>{pick("그리드 간격", "Grid size")}</th>
            <td>
              <input type="number" min={2} max={100} value={grid.size} onChange={(e) => setGrid({ size: Math.max(2, Math.min(100, Number(e.target.value) || 10)) })} />
            </td>
          </tr>
          <tr>
            <th>{pick("그리드 표시", "Show grid")}</th>
            <td>
              <input type="checkbox" checked={grid.show} onChange={(e) => setGrid({ show: e.target.checked })} />
            </td>
          </tr>
          <tr>
            <th>{pick("그리드에 맞춤", "Snap to grid")}</th>
            <td>
              <input type="checkbox" checked={grid.snap} onChange={(e) => setGrid({ snap: e.target.checked })} />
            </td>
          </tr>
        </tbody>
      </table>
      <p className="fm-muted">{pick("자동 저장은 프로젝트 파일을 덮어쓰지 않고 복구용 사본만 남깁니다. 비정상 종료 뒤 다시 시작하면 복구할지 묻습니다.", "Autosave keeps a recovery copy only; it never overwrites your project file.")}</p>
    </Modal>
  );
}

export function AboutDialog({ onClose }: { onClose(): void }) {
  return (
    <Modal title={t("about")} onClose={onClose}>
      <div className="fm-about">
        <img src="/icon.svg" alt="" width={48} height={48} />
        <div>
          <h3>FreeModeler {APP_VERSION}</h3>
          <p>{pick("UML 2.5.1 모델링 도구 — MIT 라이선스", "UML 2.5.1 modeling tool — MIT License")}</p>
          <p className="fm-muted">
            {pick("프로젝트 형식", "Project format")} {PROJECT_FORMAT.extension} v{PROJECT_FORMAT.version}
          </p>
        </div>
      </div>
      <p>
        {pick(
          "FreeModeler는 UML 명세를 바탕으로 처음부터 독자적으로 만든 프로그램입니다. StarUML 및 MKLabs와 관련이 없으며 그 프로그램 코드·아이콘·화면 자원을 사용하지 않습니다. .mdj 파일은 상호 운용을 위해 파일 구조만 읽고 씁니다.",
          "FreeModeler is an independent implementation based on the UML specification. It is not affiliated with StarUML or MKLabs and uses none of their code, icons or screen assets. .mdj files are read and written for interoperability only.",
        )}
      </p>
      <h3>{pick("사용한 오픈소스", "Open source used")}</h3>
      <ul className="fm-licenses">
        <li>React, React DOM — MIT</li>
        <li>Tauri, tauri-plugin-dialog, @tauri-apps/api — MIT OR Apache-2.0</li>
        <li>Vite, TypeScript, Vitest — MIT / Apache-2.0 ({pick("빌드 도구", "build tools")})</li>
        <li>WebKitGTK / WebView2 / WKWebView — {pick("운영체제 구성요소 (배포물에 포함하지 않음)", "OS components (not bundled)")}</li>
      </ul>
      <p className="fm-muted">{pick("전체 목록은 THIRD_PARTY_NOTICES.md에 있습니다.", "See THIRD_PARTY_NOTICES.md for the full list.")}</p>
    </Modal>
  );
}

export function RecoveryDialog({ savedAt, name, onRestore, onDiscard }: { savedAt: string; name: string; onRestore(): void; onDiscard(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <Modal title={t("recovery")} onClose={onDiscard}>
      <p>
        {pick(
          `저장하지 않고 종료된 작업이 있습니다: ${name} (${new Date(savedAt).toLocaleString()}). 복구할까요?`,
          `Unsaved work was found: ${name} (${new Date(savedAt).toLocaleString()}). Restore it?`,
        )}
      </p>
      <p className="fm-dialog-buttons">
        <button ref={ref} className="fm-button fm-primary" onClick={onRestore}>
          {pick("복구", "Restore")}
        </button>
        <button className="fm-button" onClick={onDiscard}>
          {pick("버리기", "Discard")}
        </button>
      </p>
    </Modal>
  );
}
