/** Toolbox of the active diagram kind (FR-UI-03): click picks a tool for one use, double-click keeps it. */
import { useState } from "react";
import { DIAGRAM_KINDS, TOOLS } from "@freemodeler/core";
import type { Editor } from "../editor/editor.ts";
import { pick, t } from "../editor/i18n.ts";
import { Icon } from "./icons.tsx";

export function Toolbox({ editor }: { editor: Editor }) {
  const [filter, setFilter] = useState("");
  const kind = editor.activeKind;
  if (kind === undefined) return <p className="fm-empty">{t("noDiagram")}</p>;
  const info = DIAGRAM_KINDS[kind];
  const q = filter.trim().toLowerCase();
  const button = (id: string) => {
    const tool = TOOLS[id];
    if (!tool) return null;
    const label = pick(tool.label, tool.labelEn);
    if (q && !tool.label.toLowerCase().includes(q) && !tool.labelEn.toLowerCase().includes(q)) return null;
    const active = editor.tool === id;
    return (
      <li key={id}>
        <button
          className="fm-tool"
          aria-pressed={active}
          title={`${label}${active && editor.toolSticky ? pick(" (계속 사용)", " (sticky)") : ""}`}
          onClick={() => editor.setTool(active && !editor.toolSticky ? undefined : id)}
          onDoubleClick={() => editor.setTool(id, true)}
        >
          <Icon name={id} />
          <span>{label}</span>
          {active && editor.toolSticky && <span className="fm-tool-pin">•</span>}
        </button>
      </li>
    );
  };
  return (
    <div className="fm-toolbox-body">
      <div className="fm-toolbox-kind">{pick(`${info.label} 다이어그램`, `${info.labelEn} Diagram`)}</div>
      <input className="fm-tool-filter" type="search" value={filter} placeholder={pick("도구 찾기", "Find tool")} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setFilter("")} />
      <ul>
        <li>
          <button className="fm-tool" aria-pressed={editor.tool === undefined} onClick={() => editor.setTool(undefined)}>
            <Icon name="select" />
            <span>{t("select")}</span>
          </button>
        </li>
      </ul>
      <h3>{t("elements")}</h3>
      <ul>{info.nodes.map(button)}</ul>
      <h3>{t("relationships")}</h3>
      <ul>{info.edges.map(button)}</ul>
    </div>
  );
}
