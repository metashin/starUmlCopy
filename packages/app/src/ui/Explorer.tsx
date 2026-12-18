/**
 * Model explorer (FR-UI-02, FR-PRJ-03): the containment tree with filtering,
 * drag to re-own or to show on the diagram, and a context menu for adding
 * diagrams and elements.
 */
import { useEffect, useRef, useState } from "react";
import { DIAGRAM_KIND_IDS, DIAGRAM_KINDS, elements, search, type Repository } from "@freemodeler/core";
import type { Editor } from "../editor/editor.ts";
import { pick, t } from "../editor/i18n.ts";
import { ELEMENT_DRAG_TYPE } from "./Canvas.tsx";
import { Icon } from "./icons.tsx";
import { ContextMenu, SEPARATOR, type MenuItem } from "./Menu.tsx";

/** Element kinds offered in "Add Element", in menu order. */
const ADDABLE: Array<[string, string, string]> = [
  ["Package", "패키지", "Package"],
  ["Model", "모델", "Model"],
  ["Class", "클래스", "Class"],
  ["Interface", "인터페이스", "Interface"],
  ["Enumeration", "열거형", "Enumeration"],
  ["DataType", "데이터 타입", "Data Type"],
  ["PrimitiveType", "기본 타입", "Primitive Type"],
  ["Signal", "시그널", "Signal"],
  ["Actor", "액터", "Actor"],
  ["UseCase", "유스케이스", "Use Case"],
  ["Component", "컴포넌트", "Component"],
  ["Artifact", "아티팩트", "Artifact"],
  ["Node", "노드", "Node"],
  ["Device", "장치", "Device"],
  ["ExecutionEnvironment", "실행 환경", "Execution Environment"],
  ["InstanceSpecification", "객체", "Object"],
  ["Collaboration", "협업", "Collaboration"],
  ["Activity", "활동", "Activity"],
  ["StateMachine", "상태 머신", "State Machine"],
  ["Interaction", "상호작용", "Interaction"],
  ["Profile", "프로파일", "Profile"],
  ["Stereotype", "스테레오타입", "Stereotype"],
  ["Property", "속성", "Attribute"],
  ["Operation", "오퍼레이션", "Operation"],
  ["EnumerationLiteral", "리터럴", "Literal"],
  ["Constraint", "제약", "Constraint"],
];

export function childrenOf(repo: Repository, id: string): string[] {
  const out: string[] = [];
  const diagrams: string[] = [];
  for (const [role, feature] of repo.metaclassOf(id).features) {
    if (feature.kind !== "contains") continue;
    for (const child of repo.children(id, role)) {
      const mc = repo.metaclassOf(child);
      if (mc.name === "Diagram") diagrams.push(child);
      else if (!mc.notation) out.push(child);
    }
  }
  return [...diagrams, ...out];
}

export function labelOf(repo: Repository, id: string): string {
  const name = repo.name(id);
  const mc = repo.data(id).mc;
  if (mc === "Diagram") return name || pick("(다이어그램)", "(diagram)");
  return name || `(${mc})`;
}

function iconOf(repo: Repository, id: string): string {
  const data = repo.data(id);
  if (data.mc === "Pseudostate") {
    const kind = repo.get<string | undefined>(id, "kind") ?? "initial";
    return { choice: "Choice", junction: "Junction", shallowHistory: "ShallowHistory", deepHistory: "DeepHistory", fork: "PseudoFork", join: "PseudoJoin", entryPoint: "EntryPoint", exitPoint: "ExitPoint", terminate: "Terminate" }[kind] ?? "Initial";
  }
  return data.mc;
}

let dragged: string[] = [];

export function Explorer({ editor }: { editor: Editor }) {
  const repo = editor.repo;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([repo.rootId, ...repo.children(repo.rootId, "packagedElement")]));
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | undefined>();
  const [renaming, setRenaming] = useState<{ id: string; value: string } | undefined>();
  const [dropTarget, setDropTarget] = useState<string | undefined>();
  const treeRef = useRef<HTMLDivElement>(null);

  // Show the selected element: expand its owners.
  const selected = editor.explorerSelection;
  useEffect(() => {
    if (selected === undefined || !repo.has(selected)) return;
    let changed = false;
    const next = new Set(expanded);
    for (let o = repo.owner(selected); o !== undefined; o = repo.owner(o)) {
      if (!next.has(o)) {
        next.add(o);
        changed = true;
      }
    }
    if (changed) setExpanded(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, repo]);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };

  const open = (id: string) => {
    if (repo.isKindOf(id, "Diagram")) editor.openDiagram(id);
    else editor.reveal(id);
  };

  const commitRename = () => {
    if (!renaming) return;
    const { id, value } = renaming;
    setRenaming(undefined);
    if (value !== repo.name(id)) editor.run(pick("이름 바꾸기", "Rename"), (r) => r.set(id, "name", value));
  };

  const addElement = (owner: string, metaclass: string) => {
    const id = editor.run(`${metaclass} 추가`, (r) => {
      if (metaclass === "Activity") return elements.createActivity(r, owner);
      if (metaclass === "StateMachine") return elements.createStateMachine(r, owner);
      return elements.createElement(r, metaclass, owner);
    });
    if (id !== undefined) {
      setExpanded(new Set([...expanded, owner]));
      editor.selectInExplorer(id);
      setRenaming({ id, value: repo.name(id) });
    }
  };

  const menuFor = (id: string): MenuItem[] => {
    const addable = ADDABLE.filter(([mc]) => elements.roleFor(repo, id, mc) !== undefined);
    const isRoot = id === repo.rootId;
    const items: MenuItem[] = [];
    if (repo.isKindOf(id, "Diagram")) items.push({ label: pick("열기", "Open"), run: () => editor.openDiagram(id) });
    else {
      const views = repo.referrers(id).filter((r) => r.key === "element").length;
      items.push({ label: pick("다이어그램에서 찾기", "Show in Diagram"), run: () => editor.reveal(id), disabled: views === 0 });
    }
    if (!repo.isKindOf(id, "Diagram") && !isRoot) {
      items.push({
        label: t("newDiagram"),
        submenu: DIAGRAM_KIND_IDS.map((kind) => ({ label: pick(DIAGRAM_KINDS[kind].label, DIAGRAM_KINDS[kind].labelEn), run: () => editor.createDiagram(kind, id) })),
      });
    }
    if (addable.length) items.push({ label: t("addElement"), submenu: addable.map(([mc, ko, en]) => ({ label: pick(ko, en), run: () => addElement(id, mc) })) });
    if (!isRoot) {
      items.push(SEPARATOR);
      items.push({ label: pick("이름 바꾸기", "Rename"), shortcut: "F2", run: () => setRenaming({ id, value: repo.name(id) }) });
      items.push({ label: pick("모델에서 삭제", "Delete from Model"), shortcut: "Ctrl+Delete", run: () => editor.deleteElement(id) });
    }
    return items;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const id = editor.explorerSelection;
    if (id === undefined || renaming) return;
    if (e.key === "F2") {
      e.preventDefault();
      e.stopPropagation();
      setRenaming({ id, value: repo.name(id) });
    } else if (e.key === "Enter") {
      e.stopPropagation();
      open(id);
    } else if (e.key === "Delete" && id !== repo.rootId) {
      e.preventDefault();
      e.stopPropagation();
      editor.deleteElement(id);
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.stopPropagation();
      const isOpen = expanded.has(id);
      if (e.key === "ArrowRight" && !isOpen) toggle(id);
      if (e.key === "ArrowLeft" && isOpen) toggle(id);
      if (e.key === "ArrowLeft" && !isOpen) {
        const owner = repo.owner(id);
        if (owner !== undefined) editor.selectInExplorer(owner);
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      const visible: string[] = [];
      const walk = (n: string) => {
        visible.push(n);
        if (expanded.has(n)) childrenOf(repo, n).forEach(walk);
      };
      walk(repo.rootId);
      const i = visible.indexOf(id);
      const next = visible[Math.max(0, Math.min(visible.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next !== undefined) {
        editor.selectInExplorer(next);
        treeRef.current?.querySelector(`[data-id="${next}"]`)?.scrollIntoView({ block: "nearest" });
      }
    }
  };

  const row = (id: string, depth: number): React.ReactNode => {
    const kids = childrenOf(repo, id);
    const isOpen = expanded.has(id);
    const isSelected = selected === id;
    return (
      <li key={id} role="treeitem" aria-expanded={kids.length ? isOpen : undefined} aria-selected={isSelected}>
        <div
          className={`fm-tree-row${isSelected ? " fm-selected-row" : ""}${dropTarget === id ? " fm-drop" : ""}${editor.active === id ? " fm-active-diagram" : ""}`}
          style={{ paddingLeft: 4 + depth * 14 }}
          data-id={id}
          draggable={id !== repo.rootId}
          onDragStart={(e) => {
            dragged = [id];
            e.dataTransfer.setData(ELEMENT_DRAG_TYPE, JSON.stringify([id]));
            e.dataTransfer.setData("text/plain", labelOf(repo, id));
            e.dataTransfer.effectAllowed = "copyMove";
          }}
          onDragEnd={() => {
            dragged = [];
            setDropTarget(undefined);
          }}
          onDragOver={(e) => {
            if (!dragged.length || dragged.includes(id)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget(id);
          }}
          onDragLeave={() => setDropTarget((d) => (d === id ? undefined : d))}
          onDrop={(e) => {
            e.preventDefault();
            setDropTarget(undefined);
            for (const d of dragged) if (d !== id && repo.owner(d) !== id) editor.moveElement(d, id);
            dragged = [];
          }}
          onClick={() => editor.selectInExplorer(id)}
          onDoubleClick={() => open(id)}
          onContextMenu={(e) => {
            e.preventDefault();
            editor.selectInExplorer(id);
            setMenu({ x: e.clientX, y: e.clientY, id });
          }}
        >
          <span
            className="fm-twisty"
            onClick={(e) => {
              e.stopPropagation();
              if (kids.length) toggle(id);
            }}
          >
            {kids.length ? (isOpen ? "▾" : "▸") : ""}
          </span>
          <Icon name={id === repo.rootId ? "Project" : iconOf(repo, id)} size={16} />
          {renaming?.id === id ? (
            <input
              className="fm-rename"
              autoFocus
              value={renaming.value}
              onChange={(e) => setRenaming({ id, value: e.target.value })}
              onBlur={commitRename}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setRenaming(undefined);
              }}
            />
          ) : (
            <span className="fm-tree-label">{labelOf(repo, id)}</span>
          )}
        </div>
        {isOpen && kids.length > 0 && <ul role="group">{kids.map((k) => row(k, depth + 1))}</ul>}
      </li>
    );
  };

  const hits = filter.trim() ? search.search(repo, { text: filter.trim(), limit: 300 }) : undefined;

  return (
    <div className="fm-explorer">
      <input className="fm-filter" type="search" placeholder={pick("이름으로 찾기", "Filter by name")} value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="fm-tree-scroll" ref={treeRef} tabIndex={0} onKeyDown={onKeyDown}>
        {hits ? (
          <ul className="fm-tree" role="listbox">
            {hits.length === 0 && <li className="fm-empty">{pick("찾은 요소가 없습니다.", "No matches.")}</li>}
            {hits.map((h) => (
              <li key={h.id} role="option" aria-selected={selected === h.id}>
                <div
                  className={`fm-tree-row${selected === h.id ? " fm-selected-row" : ""}`}
                  draggable
                  onDragStart={(e) => {
                    dragged = [h.id];
                    e.dataTransfer.setData(ELEMENT_DRAG_TYPE, JSON.stringify([h.id]));
                  }}
                  onClick={() => editor.selectInExplorer(h.id)}
                  onDoubleClick={() => open(h.id)}
                  title={h.path}
                >
                  <Icon name={iconOf(repo, h.id)} size={16} />
                  <span className="fm-tree-label">{h.name || `(${h.mc})`}</span>
                  <span className="fm-tree-path">{h.path}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="fm-tree" role="tree">
            {row(repo.rootId, 0)}
          </ul>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.id)} onClose={() => setMenu(undefined)} />}
    </div>
  );
}
