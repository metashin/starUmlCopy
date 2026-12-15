import { describe, expect, it } from "vitest";
import { arrange, classes, clipboard, diagrams, elements, layout, search, sequence, text, validate } from "../src/index.ts";
import { newProject } from "./helpers.ts";

function classDiagram() {
  const p = newProject();
  const ids = p.commands.run("준비", (r) => {
    const diagram = diagrams.createDiagram(r, p.model, "class");
    const pkg = diagrams.createNode(r, diagram, "Package", 600, 400);
    r.set(pkg.shape, "w", 400);
    r.set(pkg.shape, "h", 300);
    const a = diagrams.createNode(r, diagram, "Class", 100, 100);
    const b = diagrams.createNode(r, diagram, "Class", 100, 300);
    const inner = diagrams.createNode(r, diagram, "Class", 600, 400, pkg.shape);
    const g = diagrams.connectByTool(r, diagram, "Generalization", b.shape, a.shape);
    classes.addMember(r, a.element!, "Property", "id");
    return { diagram, pkg, a, b, inner, g };
  });
  return { ...p, ...ids };
}

describe("copy and paste", () => {
  it("pastes views of the same elements, with the lines between them", () => {
    const { repo, commands, diagram, a, b, g } = classDiagram();
    const clip = clipboard.copyViews(repo, [a.shape, b.shape]);
    expect(clipboard.isClipData(JSON.parse(JSON.stringify(clip)))).toBe(true);
    const target = commands.run("x", (r) => diagrams.createDiagram(r, r.owner(diagram)!, "class"));
    const pasted = commands.run("붙여넣기", (r) => clipboard.pasteViews(r, target, clip, "views"));
    expect(pasted.map((v) => repo.get(v, "element"))).toEqual([a.element, b.element, g.relationship]);
    expect(repo.get<number>(pasted[0]!, "x")).toBe(repo.get<number>(a.shape, "x") + 20);
  });

  it("duplicates elements with their members and the relationships between them", () => {
    const { repo, commands, diagram, a, b } = classDiagram();
    const clip = clipboard.copyViews(repo, [a.shape, b.shape]);
    const before = [...repo.ofKind("Class")].length;
    const pasted = commands.run("복제", (r) => clipboard.pasteViews(r, diagram, clip, "duplicate"));
    expect([...repo.ofKind("Class")].length).toBe(before + 2);
    const [newA, newB, newG] = pasted.map((v) => repo.get<string>(v, "element"));
    expect(newA).not.toBe(a.element);
    expect(repo.children(newA!, "ownedAttribute").map((m) => repo.name(m))).toEqual(["id"]);
    expect([repo.get(newG!, "specific"), repo.get(newG!, "general")]).toEqual([newB, newA]);
    commands.undo();
    expect([...repo.ofKind("Class")].length).toBe(before);
  });

  it("duplicates when the elements are not in the target project", () => {
    const source = classDiagram();
    const clip = clipboard.copyViews(source.repo, [source.a.shape]);
    const other = newProject();
    const diagram = other.commands.run("x", (r) => diagrams.createDiagram(r, other.model, "class"));
    const [shape] = other.commands.run("x", (r) => clipboard.pasteViews(r, diagram, clip, "views"));
    const element = other.repo.get<string>(shape!, "element");
    expect(other.repo.owner(element)).toBe(other.model);
    expect(other.repo.name(element)).toBe(source.repo.name(source.a.element!));
  });
});

describe("arranging figures", () => {
  it("moves notes and fragments of a sequence diagram freely, lifeline heads only sideways", () => {
    const { repo, commands, model } = newProject();
    const { lifeline, note, fragment } = commands.run("준비", (r) => {
      const seq = sequence.createSequenceDiagram(r, model);
      const lifeline = diagrams.placeLifeline(r, seq.diagram, sequence.createLifeline(r, seq.interaction, "a"), 60);
      const note = diagrams.addNote(r, seq.diagram, 400, 100, "메모");
      const element = sequence.createFragment(r, seq.interaction, "alt");
      const fragment = r.create("Shape", seq.diagram, "views", { element, notation: "fragment", x: 30, y: 300, w: 300, h: 100 });
      return { lifeline, note, fragment };
    });
    const at = (v: string) => [repo.get<number>(v, "x"), repo.get<number>(v, "y")];
    const [lx, ly] = at(lifeline);
    const [nx, ny] = at(note);
    const [fx, fy] = at(fragment);
    commands.run("이동", (r) => arrange.moveViews(r, [lifeline, note, fragment], 20, 50));
    expect(at(lifeline)).toEqual([lx! + 20, ly]);
    expect(at(note)).toEqual([nx! + 20, ny! + 50]);
    expect(at(fragment)).toEqual([fx! + 20, fy! + 50]);
  });

  it("moves the figures inside a container with it", () => {
    const { repo, commands, pkg, inner } = classDiagram();
    const x = repo.get<number>(inner.shape, "x");
    commands.run("이동", (r) => arrange.moveViews(r, [pkg.shape], 50, 0));
    expect(repo.get<number>(inner.shape, "x")).toBe(x + 50);
  });

  it("aligns, spaces and sizes", () => {
    const { repo, commands, a, b, inner } = classDiagram();
    const shapes = [a.shape, b.shape, inner.shape];
    commands.run("x", (r) => {
      r.set(b.shape, "x", 300);
      arrange.align(r, shapes, "top");
    });
    expect(new Set(shapes.map((s) => repo.get<number>(s, "y"))).size).toBe(1);
    commands.run("x", (r) => {
      r.set(b.shape, "w", 100);
      arrange.distribute(r, shapes, "horizontal");
    });
    const boxes = shapes.map((s) => arrange.boxOf(repo, s)).sort((p, q) => p.x - q.x);
    expect(boxes[1]!.x - (boxes[0]!.x + boxes[0]!.w)).toBeCloseTo(boxes[2]!.x - (boxes[1]!.x + boxes[1]!.w), 0);
    commands.run("x", (r) => arrange.sameSize(r, shapes, "both"));
    expect(new Set(shapes.map((s) => repo.get<number>(s, "w")))).toEqual(new Set([repo.get<number>(a.shape, "w")]));
    expect(arrange.snap(47, 10)).toBe(50);
  });

  it("keeps the minimum size of small figures and stores formats", () => {
    const { repo, commands, a, diagram } = classDiagram();
    commands.run("x", (r) => arrange.resizeShape(r, a.shape, { x: 0, y: 0, w: 1, h: 1 }));
    expect(repo.get<number>(a.shape, "w")).toBeGreaterThanOrEqual(20);
    commands.run("x", (r) => {
      arrange.setStyle(r, [diagram], { fill: "#ffeecc" });
      arrange.setStyle(r, [a.shape], { line: "#336699", bold: true });
    });
    expect(arrange.styleOf(repo, a.shape)).toEqual({ fill: "#ffeecc", line: "#336699", bold: true });
    commands.run("x", (r) => arrange.setStyle(r, [a.shape], { line: undefined, bold: undefined }));
    expect(repo.get(a.shape, "style")).toBeUndefined();
  });
});

describe("search", () => {
  it("finds by name, kind and stereotype", () => {
    const { repo, commands, model, a } = classDiagram();
    commands.run("x", (r) => r.set(a.element!, "name", "OrderService"));
    expect(search.search(repo, { text: "order" }).map((h) => h.name)).toEqual(["OrderService"]);
    expect(search.search(repo, { text: "order", caseSensitive: true })).toEqual([]);
    expect(search.search(repo, { text: "^Class\\d$", regex: true }).length).toBe(2);
    expect(search.search(repo, { text: "", kinds: ["Package"] }).map((h) => h.mc).sort()).toEqual(["Model", "Package"]); // a Model is a Package
    expect(search.qualifiedName(repo, a.element!)).toBe(`${repo.name(model)}::OrderService`);

    const profile = commands.run("x", (r) => {
      const prof = r.create("Profile", model, "packagedElement", { name: "Web" });
      const st = r.create("Stereotype", prof, "packagedElement", { name: "controller" });
      const mcRef = r.create("MetaclassReference", prof, "packagedElement", { name: "Class" });
      elements.createExtension(r, st, mcRef);
      elements.applyStereotype(r, a.element!, st);
      return { st };
    });
    expect(search.search(repo, { text: "", stereotype: "controller" }).map((h) => h.id)).toEqual([a.element]);
    expect(elements.stereotypeNames(repo, a.element!)).toEqual(["controller"]);
    const pkg = [...repo.ofKind("Package")].find((p) => repo.data(p).mc === "Package")!;
    expect(() => commands.run("x", (r) => elements.applyStereotype(r, pkg, profile.st))).toThrow(/Class에만/);
  });
});

describe("inline editing", () => {
  it("edits every kind of text in place", () => {
    const p = newProject();
    const r0 = p.repo;
    const ids = p.commands.run("x", (r) => {
      const cls = classes.createClassifier(r, "Class", p.model, "Order");
      const attr = classes.addMember(r, cls, "Property");
      const op = classes.addMember(r, cls, "Operation");
      const seq = sequence.createSequenceDiagram(r, p.model);
      const l1 = sequence.createLifeline(r, seq.interaction, "a");
      const l2 = sequence.createLifeline(r, seq.interaction, "b", "Order");
      const msg = sequence.createMessage(r, seq.interaction, l1, l2);
      const inst = r.create("InstanceSpecification", p.model, "packagedElement", { name: "o" });
      return { cls, attr, op, l2, msg, inst };
    });
    const edit = (element: string, value: string) => {
      p.commands.run("편집", (r) => text.applyText(r, { element }, value));
      return text.editableText(r0, { element }).text;
    };
    expect(edit(ids.attr, "-total: int[0..1] = 0")).toBe("-total: int[0..1] = 0");
    expect(edit(ids.op, "+submit(id: int): bool")).toBe("+submit(id: int): bool");
    expect(edit(ids.l2, "svc: Order")).toBe("svc: Order");
    expect(edit(ids.msg, "ok = submit(1)")).toBe("ok = submit(1)");
    expect(r0.get(ids.msg, "signature")).toBe(ids.op);
    expect(edit(ids.op, "+place(id: int): bool")).toBe("+place(id: int): bool");
    expect(r0.name(ids.msg)).toBe("place"); // messages follow operation renames
    expect(edit(ids.inst, "o1 : Order")).toBe("o1 : Order");
    expect(() => p.commands.run("x", (r) => text.applyText(r, { element: ids.inst }, "o : Missing"))).toThrow(/찾을 수 없습니다/);
    const slots = p.commands.run("슬롯", (r) => elements.addMissingSlots(r, ids.inst));
    expect(slots.map((s) => r0.get(s, "definingFeature"))).toEqual([ids.attr]);
    expect(edit(slots[0]!, "42")).toBe("42");
  });
});

describe("validation", () => {
  it("reports UML constraint violations with the element", () => {
    const p = newProject();
    const ids = p.commands.run("x", (r) => {
      const a = classes.createClassifier(r, "Class", p.model, "A");
      const b = classes.createClassifier(r, "Class", p.model, "A");
      const op = classes.addMember(r, a, "Operation", "run");
      r.set(op, "isAbstract", true);
      const attr = classes.addMember(r, a, "Property", "x");
      r.set(attr, "lower", 3);
      r.set(attr, "upper", 1);
      const sm = diagrams.createDiagram(r, p.model, "stateMachine");
      const region = r.children(r.owner(sm)!, "region")[0]!;
      r.create("State", region, "subvertex", { name: "S" });
      const act = diagrams.createDiagram(r, p.model, "activity");
      const activity = r.owner(act)!;
      const init = r.create("InitialNode", activity, "node");
      const action = r.create("OpaqueAction", activity, "node", { name: "do" });
      r.create("ControlFlow", activity, "edge", { source: action, target: init });
      return { a, b, attr, region, init };
    });
    const issues = validate(p.repo);
    const rules = (id: string) => issues.filter((i) => i.element === id).map((i) => i.rule);
    expect(rules(ids.b)).toContain("name.unique");
    expect(rules(ids.a)).toContain("Class.abstract_operations");
    expect(rules(ids.attr)).toContain("MultiplicityElement.upper_ge_lower");
    expect(rules(ids.region)).toContain("Region.initial");
    expect(rules(ids.init)).toContain("InitialNode.no_incoming_edges");
    expect(issues[0]!.severity).toBe("error");
    expect(validate(p.repo, { disabled: ["name.unique"] }).some((i) => i.rule === "name.unique")).toBe(false);
  });

  it("finds inheritance cycles in imported models", () => {
    const p = newProject();
    const [a] = p.commands.run("x", (r) => {
      const a = classes.createClassifier(r, "Class", p.model, "A");
      const b = classes.createClassifier(r, "Class", p.model, "B");
      classes.createGeneralization(r, a, b);
      // An imported file may already hold a cycle; the rule must catch it.
      r.create("Generalization", b, "generalization", { specific: b, general: a });
      return [a, b];
    });
    expect(validate(p.repo).filter((i) => i.rule === "Classifier.no_cycles_in_generalization").map((i) => i.element)).toContain(a);
  });
});

describe("automatic layout", () => {
  it("puts general classes above specific ones without overlaps", () => {
    const p = newProject();
    const { diagram, base, kids } = p.commands.run("x", (r) => {
      const diagram = diagrams.createDiagram(r, p.model, "class");
      const base = diagrams.createNode(r, diagram, "Class", 500, 500);
      const kids = [0, 1, 2].map((i) => diagrams.createNode(r, diagram, "Class", 30 * i, 30 * i));
      for (const k of kids) diagrams.connectByTool(r, diagram, "Generalization", k.shape, base.shape);
      return { diagram, base, kids };
    });
    p.commands.run("정렬", (r) => layout.autoLayout(r, diagram));
    const top = arrange.boxOf(p.repo, base.shape);
    const boxes = kids.map((k) => arrange.boxOf(p.repo, k.shape));
    for (const b of boxes) expect(b.y).toBeGreaterThan(top.y + top.h);
    boxes.sort((a, b) => a.x - b.x);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.x).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.w);
  });

  it("lays activity flows downwards", () => {
    const p = newProject();
    const { diagram, nodes } = p.commands.run("x", (r) => {
      const diagram = diagrams.createDiagram(r, p.model, "activity");
      const nodes = ["InitialNode", "Action", "Action", "ActivityFinalNode"].map((t, i) => diagrams.createNode(r, diagram, t, 400 - i * 90, 400 - i * 90));
      for (let i = 0; i < 3; i++) diagrams.connectByTool(r, diagram, "ControlFlow", nodes[i]!.shape, nodes[i + 1]!.shape);
      return { diagram, nodes };
    });
    p.commands.run("정렬", (r) => layout.autoLayout(r, diagram));
    const ys = nodes.map((n) => arrange.boxOf(p.repo, n.shape).y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  });
});
