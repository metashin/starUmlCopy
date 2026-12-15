import { describe, expect, it } from "vitest";
import { DIAGRAM_KIND_IDS, DIAGRAM_KINDS, TOOLS } from "@freemodeler/core";
import { COMMANDS, type AppContext } from "../src/editor/commands.ts";
import { Editor } from "../src/editor/editor.ts";
import { comboOfEvent, formatCombo, parseCombo, sameCombo } from "../src/editor/shortcuts.ts";

const shapeElement = (e: Editor, shape: string) => e.repo.get<string>(shape, "element");

function twoClasses(e: Editor) {
  const a = e.createNode("Class", 40, 40)!;
  const b = e.createNode("Class", 300, 40)!;
  return { a, b };
}

describe("Editor", () => {
  it("starts with the main class diagram open", () => {
    const e = new Editor();
    expect(e.tabs).toHaveLength(1);
    expect(e.activeKind).toBe("class");
    expect(e.modified).toBe(false);
  });

  it("creates figures with snapping, selects them, and undoes", () => {
    const e = new Editor();
    const shape = e.createNode("Class", 43, 57)!;
    expect(e.selection).toEqual([shape]);
    // The click point (snapped to 40, 60) becomes the centre of the figure.
    const [x, y, w, h] = ["x", "y", "w", "h"].map((k) => e.repo.get<number>(shape, k));
    expect([x! + w! / 2, y! + h! / 2]).toEqual([40, 60]);
    expect(e.tool).toBeUndefined();
    expect(e.modified).toBe(true);
    e.undo();
    expect(e.repo.has(shape)).toBe(false);
    expect(e.selection).toEqual([]);
  });

  it("keeps a sticky tool", () => {
    const e = new Editor();
    e.setTool("Class", true);
    e.createNode("Class", 0, 0);
    expect(e.tool).toBe("Class");
  });

  it("connects, reports rule violations as messages, and validates", () => {
    const e = new Editor();
    const { a, b } = twoClasses(e);
    const edge = e.connect("Generalization", a, b)!;
    expect(e.selection).toEqual([edge]);
    // A second generalization the other way would make a cycle.
    expect(e.connect("Generalization", b, a)).toBeUndefined();
    expect(e.message?.kind).toBe("error");
    const issues = e.runValidation();
    expect(issues.every((i) => i.severity !== "error")).toBe(true);
  });

  it("moves, resizes and deletes from the diagram or the model", () => {
    const e = new Editor();
    const { a, b } = twoClasses(e);
    const [x0, y0] = [e.repo.get<number>(a, "x"), e.repo.get<number>(a, "y")];
    e.select([a, b]);
    e.moveSelection(10, 20);
    expect([e.repo.get(a, "x"), e.repo.get(a, "y")]).toEqual([x0 + 10, y0 + 20]);
    e.resize(a, { x: 50, y: 60, w: 200, h: 120 });
    expect(e.repo.get(a, "w")).toBe(200);
    const element = shapeElement(e, a);
    e.select([a]);
    e.deleteSelection(false);
    expect(e.repo.has(a)).toBe(false);
    expect(e.repo.has(element)).toBe(true);
    e.select([b]);
    const other = shapeElement(e, b);
    e.deleteSelection(true);
    expect(e.repo.has(other)).toBe(false);
  });

  it("copies and pastes views or duplicates", () => {
    const e = new Editor();
    const { a } = twoClasses(e);
    e.select([a]);
    expect(e.copy()).toBe(true);
    const diagram = e.active!;
    e.createDiagram("class");
    e.paste("views");
    expect(e.selection).toHaveLength(1);
    expect(shapeElement(e, e.selection[0]!)).toBe(shapeElement(e, a));
    e.openDiagram(diagram);
    e.select([a]);
    e.duplicate();
    expect(shapeElement(e, e.selection[0]!)).not.toBe(shapeElement(e, a));
  });

  it("edits names in place", () => {
    const e = new Editor();
    const shape = e.createNode("Class", 0, 0)!;
    e.applyText({ view: shape, element: shapeElement(e, shape) }, "Order");
    expect(e.repo.name(shapeElement(e, shape))).toBe("Order");
  });

  it("selecting in the explorer clears the canvas selection", () => {
    const e = new Editor();
    const shape = e.createNode("Class", 0, 0)!;
    expect(e.explorerSelection).toBe(shapeElement(e, shape));
    e.selectInExplorer(e.repo.rootId);
    expect(e.selection).toEqual([]);
    expect(e.selectedElements()).toEqual([e.repo.rootId]);
  });

  it("creates every diagram kind and its first element tool", () => {
    const e = new Editor();
    for (const kind of DIAGRAM_KIND_IDS) {
      const diagram = e.createDiagram(kind);
      expect(diagram, kind).toBeDefined();
      expect(e.activeKind).toBe(kind);
      const first = DIAGRAM_KINDS[kind].nodes[0]!;
      const shape = e.createNode(first, 100, 100);
      expect(shape, `${kind}: ${first} — ${e.message?.text}`).toBeDefined();
    }
  });

  it("saves and opens .fmproj and .mdj text", () => {
    const e = new Editor();
    const { a, b } = twoClasses(e);
    e.connect("Association", a, b);
    const fmproj = e.serialize("fmproj").text;
    const mdj = e.serialize("mdj").text;
    const f = new Editor();
    f.openText(fmproj, "x.fmproj");
    expect([...f.repo.ofKind("Class")]).toHaveLength(2);
    expect(f.tabs).toHaveLength(1);
    f.openText(mdj, "x.mdj");
    expect([...f.repo.ofKind("Class")]).toHaveLength(2);
    expect(f.file.format).toBe("mdj");
    expect(() => f.openText("", "x.uml")).toThrow(/\.uml/);
  });

  it("closes and reorders tabs", () => {
    const e = new Editor();
    const first = e.active!;
    const second = e.createDiagram("usecase")!;
    e.moveTab(1, 0);
    expect(e.tabs).toEqual([second, first]);
    e.closeDiagram(second);
    expect(e.active).toBe(first);
  });
});

describe("commands and shortcuts", () => {
  it("has unique ids and no duplicate default shortcuts", () => {
    const ids = COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const combos = COMMANDS.filter((c) => c.shortcut).map((c) => parseCombo(c.shortcut!)!);
    for (let i = 0; i < combos.length; i++) for (let j = i + 1; j < combos.length; j++) expect(sameCombo(combos[i]!, combos[j]!), `${COMMANDS.filter((c) => c.shortcut)[i]!.id}`).toBe(false);
  });

  it("matches physical keys with a Korean keyboard layout", () => {
    const event = { key: "ㄴ", code: "KeyS", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    expect(sameCombo(comboOfEvent(event), parseCombo("Ctrl+S")!)).toBe(true);
    expect(formatCombo(parseCombo("ctrl+shift+z")!)).toBe("Ctrl+Shift+Z");
  });

  it("runs commands through the context", () => {
    const e = new Editor();
    e.createNode("Class", 0, 0);
    e.createNode("Class", 200, 0);
    const calls: string[] = [];
    const ctx: AppContext = {
      editor: e,
      files: { newProject: () => calls.push("new"), open: () => {}, save: () => {}, saveAs: () => {}, exportMdj: () => {}, exportImage: () => {}, exportAllPdf: () => {} },
      ui: { show: (d) => calls.push(d), toggle: () => {}, focusMode: () => {}, toggleTheme: () => {}, toggleLanguage: () => {}, zoomFit: () => {}, editSelected: () => {}, copyToSystem: () => {} },
    };
    const run = (id: string) => COMMANDS.find((c) => c.id === id)!.run(ctx);
    run("edit.selectAll");
    expect(e.selection).toHaveLength(2);
    expect(COMMANDS.find((c) => c.id === "arrange.left")!.enabled!(ctx)).toBe(true);
    run("arrange.top");
    run("file.new");
    run("edit.find");
    expect(calls).toEqual(["new", "find"]);
    for (const kind of DIAGRAM_KIND_IDS) expect(COMMANDS.some((c) => c.id === `model.diagram.${kind}`)).toBe(true);
    for (const tool of Object.keys(TOOLS)) expect(TOOLS[tool]!.label.length).toBeGreaterThan(0);
  });
});
