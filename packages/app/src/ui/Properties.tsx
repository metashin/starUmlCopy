/**
 * Property editor (FR-UI-04): fields come from the metamodel, so every element
 * kind is editable without kind-specific forms. Also members, stereotypes,
 * tagged values and the format (style) of the selected figures. Several
 * selected elements of one kind are edited together.
 */
import { useEffect, useState } from "react";
import { classes, elements, search, text, type AttrFeature, type Feature, type Repository } from "@freemodeler/core";
import type { Editor } from "../editor/editor.ts";
import { pick, t } from "../editor/i18n.ts";
import { Icon } from "./icons.tsx";

const LABELS: Record<string, [string, string]> = {
  name: ["이름", "Name"],
  visibility: ["가시성", "Visibility"],
  isAbstract: ["추상", "Abstract"],
  isLeaf: ["리프", "Leaf"],
  isActive: ["능동", "Active"],
  isStatic: ["정적", "Static"],
  isQuery: ["조회 (query)", "Query"],
  isReadOnly: ["읽기 전용", "Read-only"],
  isDerived: ["유도 (/)", "Derived"],
  isOrdered: ["순서 있음", "Ordered"],
  isUnique: ["유일", "Unique"],
  isID: ["ID", "ID"],
  aggregation: ["집합 종류", "Aggregation"],
  multiplicity: ["다중성", "Multiplicity"],
  defaultValue: ["기본값", "Default Value"],
  direction: ["방향", "Direction"],
  type: ["타입", "Type"],
  documentation: ["설명", "Documentation"],
  body: ["본문", "Body"],
  specification: ["명세", "Specification"],
  messageSort: ["메시지 종류", "Message Sort"],
  signature: ["오퍼레이션", "Operation"],
  arguments: ["인자", "Arguments"],
  assignmentTarget: ["반환 대입", "Assignment Target"],
  interactionOperator: ["연산자", "Operator"],
  guard: ["가드", "Guard"],
  weight: ["가중치", "Weight"],
  kind: ["종류", "Kind"],
  trigger: ["트리거", "Trigger"],
  effect: ["효과", "Effect"],
  entry: ["entry", "entry"],
  doActivity: ["do", "do"],
  exit: ["exit", "exit"],
  condition: ["조건", "Condition"],
  isRequired: ["필수", "Required"],
  text: ["텍스트", "Text"],
  stereotype: ["스테레오타입", "Stereotype"],
  isDefault: ["기본 다이어그램", "Default Diagram"],
  represents: ["역할 (속성)", "Represents"],
  behavior: ["동작", "Behavior"],
  operation: ["오퍼레이션", "Operation"],
  signal: ["시그널", "Signal"],
  classifier: ["분류자", "Classifier"],
  submachine: ["하위 상태 머신", "Submachine"],
  refersTo: ["참조 상호작용", "Refers To"],
  general: ["상위", "General"],
  specific: ["하위", "Specific"],
  client: ["클라이언트", "Client"],
  supplier: ["공급자", "Supplier"],
  source: ["출발", "Source"],
  target: ["도착", "Target"],
  value: ["값", "Value"],
  definingFeature: ["정의 속성", "Defining Feature"],
  location: ["위치", "Location"],
  time: ["시간", "Time"],
  invariant: ["불변식", "Invariant"],
  extensionLocation: ["확장 지점", "Extension Location"],
  addition: ["포함 유스케이스", "Addition"],
  extendedCase: ["확장 대상", "Extended Case"],
  importedPackage: ["가져온 패키지", "Imported Package"],
  mergedPackage: ["병합 패키지", "Merged Package"],
};

/** Features edited elsewhere in the panel or not meant for users. */
const HIDDEN = new Set(["name", "appliedStereotype", "taggedValue", "style", "options", "points", "x", "y", "w", "h", "notation", "routing", "element", "views"]);

const MULTILINE = new Set(["documentation", "body", "specification", "text", "invariant", "entry", "doActivity", "exit", "condition"]);

export function featureLabel(key: string): string {
  const pair = LABELS[key];
  if (pair) return pick(...pair);
  return key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

/** Text input that commits on Enter or blur (one undo step per edit). */
function TextField({ value, onCommit, multiline, placeholder, disabled }: { value: string; onCommit(v: string): void; multiline?: boolean; placeholder?: string; disabled?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  const common = {
    value: draft,
    placeholder,
    disabled,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        commit();
      }
      if (e.key === "Escape") setDraft(value);
    },
  };
  return multiline ? <textarea rows={3} {...common} /> : <input {...common} />;
}

function refOptions(repo: Repository, target: string, limit = 400): string[] | undefined {
  const out: string[] = [];
  for (const id of repo.ofKind(target)) {
    out.push(id);
    if (out.length > limit) return undefined;
  }
  return out.sort((a, b) => search.qualifiedName(repo, a).localeCompare(search.qualifiedName(repo, b)));
}

function common<T>(values: T[]): T | undefined {
  return values.every((v) => JSON.stringify(v) === JSON.stringify(values[0])) ? values[0] : undefined;
}

function AttrInput({ editor, ids, keyName, feature }: { editor: Editor; ids: string[]; keyName: string; feature: AttrFeature }) {
  const repo = editor.repo;
  const values = ids.map((id) => repo.get<unknown>(id, keyName));
  const value = common(values);
  const mixed = value === undefined && values.some((v) => v !== undefined);
  const set = (v: unknown) => editor.setProperty(ids, keyName, v);
  switch (feature.type) {
    case "boolean":
      return (
        <input
          type="checkbox"
          checked={Boolean(value ?? feature.default)}
          ref={(el) => {
            if (el) el.indeterminate = mixed;
          }}
          onChange={(e) => set(e.target.checked)}
        />
      );
    case "enum":
      return (
        <select value={mixed ? "" : String(value ?? feature.default ?? "")} onChange={(e) => set(e.target.value || undefined)}>
          {(mixed || feature.default === undefined) && <option value="">{mixed ? "—" : t("none")}</option>}
          {feature.values!.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      );
    case "integer":
    case "real":
      return (
        <TextField
          value={value === undefined ? "" : String(value)}
          placeholder={mixed ? "—" : feature.default !== undefined ? String(feature.default) : ""}
          onCommit={(v) => {
            if (v.trim() === "") return set(undefined);
            const n = Number(v);
            if (Number.isFinite(n)) set(feature.type === "integer" ? Math.round(n) : n);
            else editor.notify("error", pick("숫자를 입력하세요.", "Enter a number."));
          }}
        />
      );
    case "json":
      return <code className="fm-json">{value === undefined ? "" : JSON.stringify(value)}</code>;
    default:
      return <TextField value={typeof value === "string" ? value : ""} placeholder={mixed ? "—" : ""} multiline={MULTILINE.has(keyName)} onCommit={set} />;
  }
}

function RefInput({ editor, ids, keyName, feature }: { editor: Editor; ids: string[]; keyName: string; feature: Extract<Feature, { kind: "ref" }> }) {
  const repo = editor.repo;
  if (feature.many) {
    const list = ids.length === 1 ? (repo.get<string[] | undefined>(ids[0]!, keyName) ?? []).filter((r) => repo.has(r)) : [];
    return (
      <ul className="fm-reflist">
        {list.length === 0 && <li className="fm-muted">{t("none")}</li>}
        {list.map((r) => (
          <li key={r}>
            <button className="fm-link" onClick={() => editor.reveal(r)}>
              {search.qualifiedName(repo, r) || `(${repo.data(r).mc})`}
            </button>
            <button className="fm-icon-button" title={t("remove")} onClick={() => editor.setProperty(ids, keyName, list.filter((x) => x !== r))}>
              ×
            </button>
          </li>
        ))}
      </ul>
    );
  }
  const value = common(ids.map((id) => repo.get<string | undefined>(id, keyName)));
  const options = refOptions(repo, feature.target);
  if (!options) {
    return value !== undefined && repo.has(value) ? (
      <button className="fm-link" onClick={() => editor.reveal(value)}>
        {search.qualifiedName(repo, value)}
      </button>
    ) : (
      <span className="fm-muted">{t("none")}</span>
    );
  }
  return (
    <span className="fm-ref">
      <select value={value ?? ""} onChange={(e) => editor.setProperty(ids, keyName, e.target.value || undefined)}>
        <option value="">{t("none")}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {search.qualifiedName(repo, o) || `(${repo.data(o).mc})`}
          </option>
        ))}
      </select>
      {value !== undefined && repo.has(value) && (
        <button className="fm-icon-button" title={pick("탐색기에서 보기", "Show in explorer")} onClick={() => editor.reveal(value)}>
          ↗
        </button>
      )}
    </span>
  );
}

const MEMBER_ROLES: Array<[string, "Property" | "Operation" | "EnumerationLiteral" | "Parameter", Parameters<typeof t>[0]]> = [
  ["ownedLiteral", "EnumerationLiteral", "literals"],
  ["ownedAttribute", "Property", "attributes"],
  ["ownedOperation", "Operation", "operations"],
  ["ownedParameter", "Parameter", "parameters"],
];

function Members({ editor, element }: { editor: Editor; element: string }) {
  const repo = editor.repo;
  const mc = repo.metaclassOf(element);
  return (
    <>
      {MEMBER_ROLES.filter(([role]) => mc.features.get(role)?.kind === "contains").map(([role, kind, title]) => {
        const members = repo.children(element, role);
        const add = () =>
          editor.run(t("add"), (r) => {
            if (kind === "Parameter") return elements.createElement(r, "Parameter", element, { name: classes.uniqueName(r, element, role, "param") }, role);
            return classes.addMember(r, element, kind);
          });
        return (
          <section key={role} className="fm-prop-section">
            <h3>
              {t(title)}
              <button className="fm-icon-button" title={t("add")} onClick={add}>
                +
              </button>
            </h3>
            <ul className="fm-members">
              {members.map((m) => {
                let value = repo.name(m);
                try {
                  value = text.editableText(repo, { element: m }).text;
                } catch {
                  /* name only */
                }
                return (
                  <li key={m} className={editor.explorerSelection === m ? "fm-selected-row" : undefined}>
                    <Icon name={repo.data(m).mc} size={14} />
                    <TextField value={value} onCommit={(v) => editor.applyText({ element: m }, v)} />
                    <button className="fm-icon-button" title={pick("위로", "Up")} onClick={() => editor.run(pick("순서 변경", "Reorder"), (r) => classes.moveMemberBy(r, m, -1))}>
                      ↑
                    </button>
                    <button className="fm-icon-button" title={pick("아래로", "Down")} onClick={() => editor.run(pick("순서 변경", "Reorder"), (r) => classes.moveMemberBy(r, m, 1))}>
                      ↓
                    </button>
                    <button className="fm-icon-button" title={pick("속성 보기", "Details")} onClick={() => editor.selectInExplorer(m)}>
                      …
                    </button>
                    <button className="fm-icon-button" title={t("remove")} onClick={() => editor.deleteElement(m)}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function Stereotypes({ editor, element }: { editor: Editor; element: string }) {
  const repo = editor.repo;
  const all = [...repo.ofKind("Stereotype")];
  const applied = new Set(repo.get<string[] | undefined>(element, "appliedStereotype") ?? []);
  if (!all.length && !applied.size) return null;
  return (
    <section className="fm-prop-section">
      <h3>{t("stereotypes")}</h3>
      {all.length === 0 && <p className="fm-muted">{pick("프로파일에 스테레오타입을 먼저 만드세요.", "Create stereotypes in a profile first.")}</p>}
      <ul className="fm-checks">
        {all.map((s) => (
          <li key={s}>
            <label>
              <input type="checkbox" checked={applied.has(s)} onChange={(e) => editor.run(pick("스테레오타입 적용", "Apply Stereotype"), (r) => elements.applyStereotype(r, element, s, e.target.checked))} />
              «{repo.name(s)}» <span className="fm-muted">{search.qualifiedName(repo, repo.owner(s)!)}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TaggedValues({ editor, element }: { editor: Editor; element: string }) {
  const repo = editor.repo;
  const values = repo.get<Record<string, unknown> | undefined>(element, "taggedValue") ?? {};
  const [key, setKey] = useState("");
  const write = (next: Record<string, unknown>) => editor.setProperty([element], "taggedValue", Object.keys(next).length ? next : undefined);
  return (
    <section className="fm-prop-section">
      <h3>{t("taggedValues")}</h3>
      <table className="fm-tags">
        <tbody>
          {Object.entries(values).map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>
                <TextField value={String(v ?? "")} onCommit={(nv) => write({ ...values, [k]: nv })} />
              </td>
              <td>
                <button
                  className="fm-icon-button"
                  title={t("remove")}
                  onClick={() => {
                    const next = { ...values };
                    delete next[k];
                    write(next);
                  }}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <th>
              <input value={key} placeholder={pick("새 태그", "New tag")} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </th>
            <td colSpan={2}>
              <button
                className="fm-button"
                disabled={!key.trim() || key.trim() in values}
                onClick={() => {
                  write({ ...values, [key.trim()]: "" });
                  setKey("");
                }}
              >
                {t("add")}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function Format({ editor }: { editor: Editor }) {
  const repo = editor.repo;
  const targets = editor.selection.length ? editor.selection.filter((v) => repo.has(v)) : editor.active !== undefined ? [editor.active] : [];
  if (!targets.length) return null;
  const styles = targets.map((v) => repo.get<Record<string, unknown> | undefined>(v, "style") ?? {});
  const value = (k: string) => common(styles.map((s) => s[k]));
  const color = (k: "fill" | "line" | "text", label: [string, string]) => (
    <label className="fm-format-color">
      <span>{pick(...label)}</span>
      <input type="color" value={(value(k) as string | undefined) ?? (k === "fill" ? "#ffffff" : "#2e3742")} onChange={(e) => editor.setStyle({ [k]: e.target.value }, targets)} />
      <button className="fm-icon-button" title={pick("기본값", "Default")} onClick={() => editor.setStyle({ [k]: undefined }, targets)}>
        ↺
      </button>
    </label>
  );
  return (
    <section className="fm-prop-section">
      <h3>
        {t("format")}
        {editor.selection.length === 0 && <span className="fm-muted"> — {pick("다이어그램 기본값", "diagram default")}</span>}
      </h3>
      <div className="fm-format">
        {color("fill", ["채우기", "Fill"])}
        {color("line", ["선", "Line"])}
        {color("text", ["글자", "Text"])}
        <label>
          <span>{pick("글자 크기", "Font size")}</span>
          <input
            type="number"
            min={6}
            max={72}
            value={(value("fontSize") as number | undefined) ?? ""}
            placeholder="12"
            onChange={(e) => editor.setStyle({ fontSize: e.target.value ? Number(e.target.value) : undefined }, targets)}
          />
        </label>
        <label>
          <span>{pick("선 두께", "Line width")}</span>
          <input
            type="number"
            min={0.5}
            max={8}
            step={0.5}
            value={(value("lineWidth") as number | undefined) ?? ""}
            placeholder="1.2"
            onChange={(e) => editor.setStyle({ lineWidth: e.target.value ? Number(e.target.value) : undefined }, targets)}
          />
        </label>
        <label>
          <input type="checkbox" checked={value("bold") === true} onChange={(e) => editor.setStyle({ bold: e.target.checked || undefined }, targets)} />
          <b>{pick("굵게", "Bold")}</b>
        </label>
        <label>
          <input type="checkbox" checked={value("italic") === true} onChange={(e) => editor.setStyle({ italic: e.target.checked || undefined }, targets)} />
          <i>{pick("기울임", "Italic")}</i>
        </label>
        <button className="fm-button" onClick={() => editor.setStyle({ fill: undefined, line: undefined, text: undefined, fontSize: undefined, lineWidth: undefined, bold: undefined, italic: undefined, fontFamily: undefined }, targets)}>
          {pick("서식 지우기", "Clear Format")}
        </button>
      </div>
    </section>
  );
}

export function Properties({ editor }: { editor: Editor }) {
  const repo = editor.repo;
  const ids = editor.selectedElements();
  const noteViews = editor.selection.filter((v) => repo.has(v) && repo.data(v).mc === "Shape" && repo.get(v, "element") === undefined);
  const sameKind = ids.length > 0 && ids.every((id) => repo.data(id).mc === repo.data(ids[0]!).mc);

  if (!ids.length) {
    return (
      <div className="fm-props">
        {noteViews.length === 1 ? (
          <section className="fm-prop-section">
            <h3>{pick("노트", "Note")}</h3>
            <TextField value={repo.get<string | undefined>(noteViews[0]!, "text") ?? ""} multiline onCommit={(v) => editor.applyText({ view: noteViews[0]! }, v)} />
          </section>
        ) : (
          <p className="fm-empty">{t("noSelection")}</p>
        )}
        <Format editor={editor} />
      </div>
    );
  }

  if (!sameKind) {
    return (
      <div className="fm-props">
        <p className="fm-empty">{pick(`서로 다른 종류의 요소 ${ids.length}개가 선택되었습니다.`, `${ids.length} elements of different kinds are selected.`)}</p>
        <Format editor={editor} />
      </div>
    );
  }

  const first = ids[0]!;
  const mc = repo.metaclassOf(first);
  const single = ids.length === 1;
  const fields = [...mc.features.entries()].filter(([key, f]) => !HIDDEN.has(key) && f.kind !== "contains" && !(f.kind === "attr" && f.type === "json"));
  const hasName = mc.features.has("name");
  return (
    <div className="fm-props">
      <header className="fm-prop-header">
        <Icon name={mc.name} />
        <span className="fm-prop-kind">{mc.name}</span>
        {!single && <span className="fm-muted">× {ids.length}</span>}
        {single && <span className="fm-prop-path">{search.qualifiedName(repo, repo.owner(first) ?? first)}</span>}
      </header>
      <table className="fm-fields">
        <tbody>
          {hasName && (
            <tr>
              <th>{featureLabel("name")}</th>
              <td>
                <TextField value={common(ids.map((id) => repo.name(id))) ?? ""} placeholder={single ? "" : "—"} onCommit={(v) => editor.setProperty(ids, "name", v)} />
              </td>
            </tr>
          )}
          {fields.map(([key, feature]) => (
            <tr key={key}>
              <th title={key}>{featureLabel(key)}</th>
              <td>{mc.name === "Diagram" && key === "kind" ? <span className="fm-muted">{String(repo.get(first, "kind") ?? "")}</span> : feature.kind === "attr" ? <AttrInput editor={editor} ids={ids} keyName={key} feature={feature} /> : feature.kind === "ref" ? <RefInput editor={editor} ids={ids} keyName={key} feature={feature} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {single && <Members editor={editor} element={first} />}
      {single && mc.features.has("appliedStereotype") && <Stereotypes editor={editor} element={first} />}
      {single && mc.features.has("taggedValue") && <TaggedValues editor={editor} element={first} />}
      {editor.selection.length > 0 && <Format editor={editor} />}
    </div>
  );
}
