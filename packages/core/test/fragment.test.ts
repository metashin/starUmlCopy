import { describe, expect, it } from "vitest";
import { arrange, CommandManager, exportMdj, importMdj, type Repository, sequence } from "../src/index.ts";
import { newProject } from "./helpers.ts";

/** An alt fragment with three operands drawn at (30, 100), 300 × 300. */
function altFragment() {
  const p = newProject();
  const ids = p.commands.run("준비", (r) => {
    const seq = sequence.createSequenceDiagram(r, p.model);
    const fragment = sequence.createFragment(r, seq.interaction, "alt", 3);
    const view = r.create("Shape", seq.diagram, "views", { element: fragment, notation: "fragment", x: 30, y: 100, w: 300, h: 300 });
    return { ...seq, fragment, view };
  });
  return { ...p, ...ids };
}

const fragmentView = (repo: Repository): string => [...repo.ofKind("Shape")].find((v) => repo.get(v, "notation") === "fragment")!;

describe("combined fragment operands", () => {
  it("splits evenly until the user sets heights, then keeps them", () => {
    expect(arrange.splitOperands(300, 3)).toEqual([100, 100, 100]);
    expect(arrange.splitOperands(300, 3, [40])).toEqual([40, 130, 130]);
    expect(arrange.splitOperands(300, 3, [40, 200])).toEqual([40, 200, 60]);
    // Every operand keeps the minimum height.
    expect(arrange.splitOperands(300, 3, [5, 290])).toEqual([24, 252, 24]);
    // Too small for the minimum: even split.
    expect(arrange.splitOperands(30, 3, [1, 1])).toEqual([10, 10, 10]);
    expect(arrange.splitOperands(120, 1, [50])).toEqual([120]);
  });

  it("moves one operand line without touching the others, undoably", () => {
    const { repo, commands, view } = altFragment();
    expect(arrange.operandHeights(repo, view)).toEqual([100, 100, 100]);
    commands.run("선", (r) => arrange.moveOperandBoundary(r, view, 1, 160));
    expect(arrange.operandHeights(repo, view)).toEqual([60, 140, 100]);
    commands.run("선", (r) => arrange.moveOperandBoundary(r, view, 2, 380));
    expect(arrange.operandHeights(repo, view)).toEqual([60, 216, 24]);
    commands.undo();
    commands.undo();
    expect(arrange.operandHeights(repo, view)).toEqual([100, 100, 100]);
  });

  it("keeps inner lines in place when the fragment is resized", () => {
    const { repo, commands, view } = altFragment();
    commands.run("선", (r) => arrange.moveOperandBoundary(r, view, 1, 160));
    // Bottom edge down by 50: the last operand grows.
    commands.run("크기", (r) => arrange.resizeShape(r, view, { x: 30, y: 100, w: 300, h: 350 }));
    expect(arrange.operandHeights(repo, view)).toEqual([60, 140, 150]);
    // Top edge up by 20: the first operand grows, the lines stay at y 160 and 300.
    commands.run("크기", (r) => arrange.resizeShape(r, view, { x: 30, y: 80, w: 300, h: 370 }));
    expect(arrange.operandHeights(repo, view)).toEqual([80, 140, 150]);
  });

  it("follows operands added after the heights were set", () => {
    const { repo, commands, view, fragment } = altFragment();
    commands.run("선", (r) => arrange.moveOperandBoundary(r, view, 1, 160));
    commands.run("칸", (r) => sequence.setOperandGuards(r, fragment, ["a", "b", "c", "d"]));
    expect(arrange.operandHeights(repo, view)).toEqual([60, 140, 50, 50]);
  });

  it("writes operand heights to .mdj and reads them back", () => {
    const { repo, commands, view } = altFragment();
    commands.run("선", (r) => {
      arrange.moveOperandBoundary(r, view, 1, 160);
      arrange.moveOperandBoundary(r, view, 2, 250);
    });
    const written = exportMdj(repo).text;
    const operandViews = (text: string) => {
      const found: Array<{ top: number; height: number }> = [];
      JSON.parse(text, (_key, value) => {
        if (value && typeof value === "object" && value._type === "UMLInteractionOperandView") found.push({ top: value.top, height: value.height });
        return value;
      });
      return found;
    };
    expect(operandViews(written)).toEqual([
      { top: 100, height: 60 },
      { top: 160, height: 90 },
      { top: 250, height: 150 },
    ]);

    // Edit the imported copy: the kept sub-views follow the new heights.
    const imported = importMdj(written).repository;
    const copy = fragmentView(imported);
    expect(arrange.operandHeights(imported, copy)).toEqual([60, 90, 150]);
    new CommandManager(imported).run("선", (r) => arrange.moveOperandBoundary(r, copy, 2, 300));
    expect(operandViews(exportMdj(imported).text)).toEqual([
      { top: 100, height: 60 },
      { top: 160, height: 140 },
      { top: 300, height: 100 },
    ]);
  });
});
