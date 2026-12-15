import { describe, expect, it } from "vitest";
import { ModelError } from "../src/index.ts";
import { newProject } from "./helpers.ts";

describe("repository", () => {
  it("creates elements with containment and attribute checks", () => {
    const { repo, commands, model } = newProject();
    const order = commands.run("클래스", (r) => r.create("Class", model, "packagedElement", { name: "Order" }));
    expect(repo.name(order)).toBe("Order");
    expect(repo.get(order, "isAbstract")).toBe(false); // default
    expect(repo.children(model, "packagedElement")).toEqual([order]);
    expect(repo.owner(order)).toBe(model);

    expect(() => commands.run("x", (r) => r.create("Property", model, "packagedElement"))).toThrow(ModelError);
    expect(() => commands.run("x", (r) => r.create("Classifier", model, "packagedElement"))).toThrow(/추상/);
    expect(() => commands.run("x", (r) => r.set(order, "isAbstract", "yes"))).toThrow(/참\/거짓/);
    expect(() => commands.run("x", (r) => r.set(order, "visibility", "secret"))).toThrow(ModelError);
    expect(() => commands.run("x", (r) => r.set(order, "nope", 1))).toThrow(/속성이 없습니다/);
  });

  it("checks reference targets", () => {
    const { commands, model } = newProject();
    commands.run("x", (r) => {
      const a = r.create("Class", model, "packagedElement", { name: "A" });
      const attr = r.create("Property", a, "ownedAttribute", { name: "b" });
      expect(() => r.set(attr, "type", "missing")).toThrow(/참조한 요소가 없습니다/);
      expect(() => r.set(attr, "type", attr)).toThrow(/Type 요소만/);
      r.set(attr, "type", a);
    });
  });

  it("refuses changes outside a command", () => {
    const { repo, model } = newProject();
    expect(() => repo.create("Class", model, "packagedElement")).toThrow(/CommandManager/);
  });

  it("moves elements and refuses cycles", () => {
    const { repo, commands, model } = newProject();
    const [pkg, cls] = commands.run("x", (r) => [
      r.create("Package", model, "packagedElement", { name: "p" }),
      r.create("Class", model, "packagedElement", { name: "C" }),
    ]);
    commands.run("이동", (r) => r.move(cls!, pkg!, "packagedElement"));
    expect(repo.owner(cls!)).toBe(pkg);
    expect(repo.children(model, "packagedElement")).toEqual([pkg]);
    expect(() => commands.run("x", (r) => r.move(pkg!, pkg!, "packagedElement"))).toThrow(/자기 안으로/);
    expect(() => commands.run("x", (r) => r.move(model, cls!, "nestedClassifier"))).toThrow(ModelError);
  });

  it("deletes dependents and clears other references", () => {
    const { repo, commands, model } = newProject();
    const ids = commands.run("준비", (r) => {
      const a = r.create("Class", model, "packagedElement", { name: "A" });
      const b = r.create("Class", model, "packagedElement", { name: "B" });
      const typed = r.create("Property", a, "ownedAttribute", { name: "b", type: b });
      const gen = r.create("Generalization", a, "generalization", { general: b, specific: a });
      const assoc = r.create("Association", a, "ownedRelationship", {});
      r.create("Property", assoc, "ownedEnd", { type: a });
      r.create("Property", assoc, "ownedEnd", { type: b });
      const diagram = r.create("Diagram", model, "ownedDiagram", { kind: "class" });
      const va = r.create("Shape", diagram, "views", { element: a });
      const vb = r.create("Shape", diagram, "views", { element: b });
      const edge = r.create("Edge", diagram, "views", { element: gen, source: va, target: vb });
      return { a, b, typed, gen, assoc, diagram, va, vb, edge };
    });
    const ends = [...repo.children(ids.assoc, "ownedEnd")];
    const deleted = commands.run("삭제", (r) => r.delete(ids.b));
    expect(deleted).toEqual(new Set([ids.b, ids.gen, ids.assoc, ...ends, ids.vb, ids.edge]));
    expect(repo.has(ids.typed)).toBe(true);
    expect(repo.get(ids.typed, "type")).toBeUndefined();
    expect(repo.children(ids.diagram, "views")).toEqual([ids.va]);
    expect(repo.referrers(ids.b)).toEqual([]);

    commands.undo();
    expect(repo.get(ids.typed, "type")).toBe(ids.b);
    expect(repo.children(ids.diagram, "views")).toEqual([ids.va, ids.vb, ids.edge]);
    expect(repo.children(ids.a, "ownedRelationship")).toEqual([ids.assoc]);
    expect(repo.referrers(ids.b).map((x) => x.key).sort()).toEqual(["element", "general", "type", "type"]);
  });

  it("does not delete the project", () => {
    const { repo, commands } = newProject();
    expect(() => commands.run("x", (r) => r.delete(repo.rootId))).toThrow(/프로젝트/);
  });
});
