import { describe, expect, it } from "vitest";
import { classes, CommandManager, DIAGRAM_KIND_IDS, DIAGRAM_KINDS, diagrams, importMdj, kinds, Repository, sequence, type DiagramKind } from "@freemodeler/core";
import { DARK, diagramSvg, KNOWN_NOTATIONS, pdfFromJpegs, renderDiagram, toSvg } from "../src/index.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const NEEDS_CONTAINER: Record<string, string> = { Port: "Class", Part: "Class", CollaborationUse: "Class", StateInvariant: "Lifeline", StateChange: "Lifeline" };

function project() {
  const repo = Repository.createProject("Render");
  const commands = new CommandManager(repo);
  const model = repo.children(repo.rootId, "packagedElement")[0]!;
  return { repo, commands, model };
}

/** A diagram with one of every element of its kind, connected where possible. */
function fullDiagram(kind: DiagramKind) {
  const p = project();
  const diagram = p.commands.run("x", (r) => diagrams.createDiagram(r, p.model, kind));
  const made: Record<string, { shape: string; element?: string }> = {};
  let x = 60;
  for (const toolId of DIAGRAM_KINDS[kind].nodes) {
    const containerTool = NEEDS_CONTAINER[toolId];
    let container: string | undefined;
    if (containerTool && DIAGRAM_KINDS[kind].nodes.includes(containerTool)) {
      container = (made[containerTool] ??= p.commands.run("x", (r) => diagrams.createNode(r, diagram, containerTool, 900, 500))).shape;
    }
    if (containerTool && container === undefined) continue;
    const at: [number, number] = container !== undefined ? [p.repo.get<number>(container, "x") + 40, p.repo.get<number>(container, "y") + 40] : [x, 80];
    made[toolId] = p.commands.run("x", (r) => diagrams.createNode(r, diagram, toolId, at[0], at[1], container));
    x += 220;
  }
  return { ...p, diagram, made };
}

const bad = (svg: string) => /NaN|undefined|Infinity/.test(svg);

describe("rendering", () => {
  it("knows a figure for every notation the tools create", () => {
    const used = new Set(Object.values(kinds.TOOLS).flatMap((t) => (t.kind === "node" ? [t.notation] : [])));
    for (const n of used) expect(KNOWN_NOTATIONS, n).toContain(n);
  });

  it.each(DIAGRAM_KIND_IDS.map((k) => [k]))("draws every figure of a %s diagram", (kind) => {
    const { repo, diagram, made } = fullDiagram(kind as DiagramKind);
    const { node, layout } = renderDiagram(repo, diagram);
    const svg = toSvg(node);
    expect(bad(svg)).toBe(false);
    for (const { shape } of Object.values(made)) expect(layout.shapes.has(shape), shape).toBe(true);
    expect(layout.bounds.w).toBeGreaterThan(0);
    expect(toSvg(renderDiagram(repo, diagram, { theme: DARK }).node)).toContain(DARK.line);
  });

  it("grows class boxes to fit their members, and offers member regions for editing", () => {
    const p = project();
    const { diagram, cls, attr } = p.commands.run("x", (r) => {
      const diagram = diagrams.createDiagram(r, p.model, "class");
      const { shape, element } = diagrams.createNode(r, diagram, "Class", 100, 100);
      const attr = classes.addMember(r, element!, "Property", "aVeryLongAttributeNameThatNeedsRoom");
      classes.addMember(r, element!, "Operation", "run");
      return { diagram, cls: shape, attr };
    });
    const { layout } = renderDiagram(p.repo, diagram);
    const geom = layout.shapes.get(cls)!;
    expect(geom.box.w).toBeGreaterThan(160);
    expect(geom.box.h).toBeGreaterThan(70);
    expect(layout.regions.some((r) => r.element === attr)).toBe(true);
  });

  it("draws relationship heads at the right ends", () => {
    const p = project();
    const { diagram, edges } = p.commands.run("x", (r) => {
      const diagram = diagrams.createDiagram(r, p.model, "class");
      const a = diagrams.createNode(r, diagram, "Class", 100, 100);
      const b = diagrams.createNode(r, diagram, "Class", 500, 100);
      const i = diagrams.createNode(r, diagram, "Interface", 300, 400);
      const edges = {
        g: diagrams.connectByTool(r, diagram, "Generalization", a.shape, b.shape).edge,
        c: diagrams.connectByTool(r, diagram, "Composition", b.shape, a.shape).edge,
        d: diagrams.connectByTool(r, diagram, "Dependency", a.shape, i.shape).edge,
      };
      return { diagram, edges };
    });
    const svg = toSvg(renderDiagram(p.repo, diagram).node);
    const part = (view: string) => svg.slice(svg.indexOf(`data-view="${view}"`), svg.indexOf("</g>", svg.indexOf(`data-view="${view}"`)));
    expect(part(edges.g)).toContain("<polygon"); // hollow triangle
    expect(part(edges.c)).toMatch(/<polygon[^>]*fill="#2e3742"/); // filled diamond
    expect(part(edges.d)).toContain('stroke-dasharray="6 4"');
  });

  it("follows moved figures in previews without changing the model", () => {
    const p = project();
    const { diagram, a, edge } = p.commands.run("x", (r) => {
      const diagram = diagrams.createDiagram(r, p.model, "class");
      const a = diagrams.createNode(r, diagram, "Class", 100, 100);
      const b = diagrams.createNode(r, diagram, "Class", 500, 100);
      return { diagram, a: a.shape, edge: diagrams.connectByTool(r, diagram, "Association", a.shape, b.shape).edge };
    });
    const before = renderDiagram(p.repo, diagram).layout;
    const after = renderDiagram(p.repo, diagram, { offsets: new Map([[a, [0, 200] as const]]) }).layout;
    expect(after.shapes.get(a)!.box.y).toBe(before.shapes.get(a)!.box.y + 200);
    expect(after.edges.get(edge)!.points[0]![1]).toBeGreaterThan(before.edges.get(edge)!.points[0]![1]);
    expect(p.repo.get(a, "y")).toBe(before.shapes.get(a)!.box.y);
  });

  it("draws execution specifications from synchronous calls to replies", () => {
    const p = project();
    const { diagram, lb } = p.commands.run("x", (r) => {
      const seq = sequence.createSequenceDiagram(r, p.model);
      const la = diagrams.placeLifeline(r, seq.diagram, sequence.createLifeline(r, seq.interaction, "a"), 50);
      const lb = diagrams.placeLifeline(r, seq.diagram, sequence.createLifeline(r, seq.interaction, "b"), 250);
      diagrams.sendMessage(r, seq.diagram, la, lb, "synchCall", 150);
      diagrams.sendMessage(r, seq.diagram, lb, la, "reply", 220);
      return { diagram: seq.diagram, lb };
    });
    const svg = toSvg(renderDiagram(p.repo, diagram).node);
    const part = svg.slice(svg.indexOf(`data-view="${lb}"`));
    expect(part).toMatch(/<rect[^>]*y="150"[^>]*height="70"/);
  });

  it("renders imported .mdj diagrams", () => {
    const text = readFileSync(fileURLToPath(new URL("../../core/test/fixtures/class.mdj", import.meta.url)), "utf8");
    const repo = importMdj(text).repository;
    for (const diagram of repo.ofKind("Diagram")) {
      const { svg } = diagramSvg(repo, diagram);
      expect(bad(svg)).toBe(false);
      expect(svg).toMatch(/^<\?xml[\s\S]*<svg [^>]*viewBox="[-\d]+ [-\d]+ \d+ \d+"/);
    }
  });

  it("renders 500 figures quickly enough for dragging", () => {
    const p = project();
    const diagram = p.commands.run("x", (r) => {
      const diagram = diagrams.createDiagram(r, p.model, "class");
      let prev: string | undefined;
      for (let i = 0; i < 500; i++) {
        const { shape, element } = diagrams.createNode(r, diagram, "Class", (i % 25) * 200, Math.floor(i / 25) * 150);
        classes.addMember(r, element!, "Property", "id: int");
        if (prev) diagrams.connectByTool(r, diagram, "Association", prev, shape);
        prev = shape;
      }
      return diagram;
    });
    renderDiagram(p.repo, diagram);
    const start = performance.now();
    for (let i = 0; i < 5; i++) renderDiagram(p.repo, diagram, { offsets: new Map([[p.repo.children(diagram, "views")[0]!, [i, i] as const]]) });
    const perFrame = (performance.now() - start) / 5;
    console.log(`render 500 figures + 499 lines: ${perFrame.toFixed(1)} ms/frame`);
    expect(perFrame).toBeLessThan(33); // 30 fps
  });
});

describe("PDF export", () => {
  it("writes a valid file structure with correct cross-reference offsets", () => {
    // Smallest JPEG-like payload: the writer embeds the bytes as they are.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = pdfFromJpegs([{ jpeg, width: 100, height: 50 }, { jpeg, width: 50, height: 100, pageWidth: 595.28, pageHeight: 841.89 }], "도면");
    const text = new TextDecoder("latin1").decode(pdf);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((offset, i) => expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});

describe("combined fragments", () => {
  it("draws operand lines at the stored heights, or the drag preview", () => {
    const { repo, commands, model } = project();
    const { diagram, view } = commands.run("x", (r) => {
      const seq = sequence.createSequenceDiagram(r, model);
      const fragment = sequence.createFragment(r, seq.interaction, "alt", 3);
      const view = r.create("Shape", seq.diagram, "views", { element: fragment, notation: "fragment", x: 30, y: 100, w: 300, h: 300, options: { operandHeights: [60, 140] } });
      return { diagram: seq.diagram, view };
    });
    const lineYs = (svg: string) => [...svg.matchAll(/<line x1="30" y1="(\d+)" x2="330" y2="\1"[^>]*stroke-dasharray/g)].map((m) => Number(m[1]));
    expect(lineYs(toSvg(renderDiagram(repo, diagram).node))).toEqual([160, 300]);
    const preview = renderDiagram(repo, diagram, { operandHeights: new Map([[view, [100, 100, 100]]]) });
    expect(lineYs(toSvg(preview.node))).toEqual([200, 300]);
  });
});
