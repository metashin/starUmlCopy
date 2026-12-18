import { describe, expect, it } from "vitest";
import { ModelError, readProject, writeProject } from "../src/index.ts";
import { newProject } from "./helpers.ts";

function sampleProject() {
  const { repo, commands, model } = newProject();
  commands.run("준비", (r) => {
    const a = r.create("Class", model, "packagedElement", { name: "Order", isAbstract: true });
    const b = r.create("Class", model, "packagedElement", { name: "Item" });
    r.create("Property", a, "ownedAttribute", { name: "items", type: b, lower: 0, upper: -1 });
    const d = r.create("Diagram", model, "ownedDiagram", { name: "Main", kind: "class" });
    const va = r.create("Shape", d, "views", { element: a, x: 10, y: 20, w: 120, h: 80, notation: "class.box" });
    const vb = r.create("Shape", d, "views", { element: b, x: 10, y: 200, w: 120, h: 60, notation: "class.box" });
    r.create("Edge", d, "views", { source: va, target: vb, points: [[70, 100], [70, 200]] });
    r.setExt(a, "plugin", { note: "kept" });
  });
  return repo;
}

describe(".fmproj", () => {
  it("round-trips exactly", () => {
    const repo = sampleProject();
    const text = writeProject(repo);
    const { repository, readOnly, warnings } = readProject(text);
    expect(readOnly).toBe(false);
    expect(warnings).toEqual([]);
    expect(repository.snapshot()).toEqual(repo.snapshot());
    expect(writeProject(repository)).toBe(text);
  });

  it("writes model elements flat and diagrams separately", () => {
    const doc = JSON.parse(writeProject(sampleProject()));
    expect(doc.format).toBe("freemodeler-project");
    expect(doc.elements.map((e: { mc: string }) => e.mc)).toEqual(["Project", "Model", "Class", "Property", "Class"]);
    expect(doc.diagrams).toHaveLength(1);
    expect(doc.diagrams[0].views.map((v: { mc: string }) => v.mc)).toEqual(["Shape", "Shape", "Edge"]);
    expect(doc.diagrams[0].views[0].owner).toBeUndefined();
    expect(doc.elements[3]).toMatchObject({ mc: "Property", lower: 0, upper: -1 });
  });

  it("opens newer files read-only and rejects other files", () => {
    const doc = JSON.parse(writeProject(sampleProject()));
    doc.version = 99;
    expect(readProject(JSON.stringify(doc)).readOnly).toBe(true);
    expect(() => readProject("{}")).toThrow(ModelError);
    expect(() => readProject("not json")).toThrow(/JSON/);
    doc.version = 1;
    doc.elements[2].mc = "NoSuchThing";
    expect(() => readProject(JSON.stringify(doc))).toThrow(/알 수 없는 요소 종류/);
  });
});
