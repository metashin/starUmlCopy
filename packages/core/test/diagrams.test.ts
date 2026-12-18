import { describe, expect, it } from "vitest";
import { classes, diagrams, exportMdj, importMdj, ModelError, sequence } from "../src/index.ts";
import { newProject } from "./helpers.ts";

function classDiagram() {
  const p = newProject();
  const ids = p.commands.run("준비", (r) => {
    const animal = classes.createClassifier(r, "Class", p.model, "Animal");
    const dog = classes.createClassifier(r, "Class", p.model, "Dog");
    const pet = classes.createClassifier(r, "Interface", p.model, "Pet");
    classes.createGeneralization(r, dog, animal);
    classes.createInterfaceRealization(r, dog, pet);
    return { animal, dog, pet, diagram: diagrams.createDiagram(r, p.model, "class") };
  });
  return { ...p, ...ids };
}

describe("class diagrams", () => {
  it("draws the relationships of an element dropped next to related ones", () => {
    const { repo, commands, diagram, animal, dog, pet } = classDiagram();
    const va = commands.run("x", (r) => diagrams.showElement(r, diagram, animal, 0, 0));
    expect(repo.children(diagram, "views")).toEqual([va]);
    commands.run("x", (r) => diagrams.showElement(r, diagram, dog, 0, 200));
    const edgeKinds = () =>
      repo
        .children(diagram, "views")
        .filter((v) => repo.data(v).mc === "Edge")
        .map((e) => repo.data(repo.get<string>(e, "element")).mc)
        .sort();
    expect(edgeKinds()).toEqual(["Generalization"]);
    commands.run("x", (r) => diagrams.showElement(r, diagram, pet, 300, 0));
    expect(edgeKinds()).toEqual(["Generalization", "InterfaceRealization"]);
    expect(diagrams.notationFor(repo, pet)).toBe("interface.box");
  });

  it("connects shapes with every relationship kind", () => {
    const { repo, commands, diagram, animal, pet } = classDiagram();
    const [va, vp] = commands.run("x", (r) => [diagrams.showElement(r, diagram, animal, 0, 0), diagrams.showElement(r, diagram, pet, 300, 0)]);
    for (const kind of ["Association", "DirectedAssociation", "Aggregation", "Composition", "Dependency"] as const) {
      const { relationship, edge } = commands.run(kind, (r) => diagrams.connect(r, diagram, va!, vp!, kind));
      expect(repo.get(edge, "element")).toBe(relationship);
      expect(diagrams.relationshipEnds(repo, relationship)).toEqual([animal, pet]);
    }
    const composition = [...repo.ofKind("Association")].at(-1)!;
    expect(repo.get(repo.children(composition, "ownedEnd")[1]!, "aggregation")).toBe("composite");
    expect(() => commands.run("x", (r) => diagrams.connect(r, diagram, va!, vp!, "Generalization"))).toThrow(/실체화/);
  });

  it("removes views only, or elements from the model", () => {
    const { repo, commands, diagram, animal, dog } = classDiagram();
    const [va, vd] = commands.run("x", (r) => [diagrams.showElement(r, diagram, animal, 0, 0), diagrams.showElement(r, diagram, dog, 0, 200)]);
    commands.run("x", (r) => diagrams.removeViews(r, [va!]));
    expect(repo.has(animal)).toBe(true);
    expect(repo.children(diagram, "views")).toEqual([vd]); // the generalization line went with the shape
    commands.run("x", (r) => diagrams.deleteFromModel(r, [vd!]));
    expect(repo.has(dog)).toBe(false);
    expect(repo.children(diagram, "views")).toEqual([]);
  });

  it("refuses elements it cannot draw", () => {
    const { commands, diagram, animal } = classDiagram();
    const attr = commands.run("x", (r) => classes.addMember(r, animal, "Property"));
    expect(() => commands.run("x", (r) => diagrams.showElement(r, diagram, attr, 0, 0))).toThrow(ModelError);
  });
});

describe(".mdj export of new diagrams", () => {
  it("writes complete views that read back to the same model", () => {
    const { repo, commands, diagram, animal, dog, pet, model } = classDiagram();
    commands.run("그리기", (r) => {
      const va = diagrams.showElement(r, diagram, animal, 0, 0);
      const vd = diagrams.showElement(r, diagram, dog, 0, 200);
      diagrams.showElement(r, diagram, pet, 300, 0);
      diagrams.connect(r, diagram, va, vd, "Composition");
      diagrams.addNote(r, diagram, 400, 300, "메모");
      const seq = sequence.createSequenceDiagram(r, model);
      const a = sequence.createLifeline(r, seq.interaction, "a");
      const b = sequence.createLifeline(r, seq.interaction, "b");
      const la = diagrams.placeLifeline(r, seq.diagram, a, 60);
      const lb = diagrams.placeLifeline(r, seq.diagram, b, 260);
      diagrams.sendMessage(r, seq.diagram, la, lb, "synchCall", 150);
      const fragment = sequence.createFragment(r, seq.interaction, "loop", 1);
      r.create("Shape", seq.diagram, "views", { element: fragment, notation: "fragment", x: 30, y: 200, w: 320, h: 100 });
    });
    const { text, warnings } = exportMdj(repo);
    expect(warnings).toEqual([]);
    const json = JSON.parse(text);
    const views = json.ownedElements[0].ownedElements.find((e: { _type: string }) => e._type === "UMLClassDiagram").ownedViews;
    expect(views.map((v: { _type: string }) => v._type)).toEqual([
      "UMLClassView",
      "UMLClassView",
      "UMLGeneralizationView", // drawn automatically when Dog joined Animal
      "UMLInterfaceView",
      "UMLInterfaceRealizationView",
      "UMLAssociationView",
      "UMLNoteView",
    ]);
    expect(views[0].nameCompartment.$ref).toBe(views[0].subViews[0]._id);
    expect(views[5].subViews).toHaveLength(11);

    // Message lines attach to the lifelines' line parts, and read back to the lifeline shapes.
    const back = importMdj(text).repository;
    const message = [...back.ofKind("Message")][0]!;
    const edge = back.referrers(message).find((r) => r.key === "element")!.id;
    const raw = (back.data(edge).ext!.mdj as { raw: Record<string, { $ref: string }> }).raw;
    expect(raw.tail!.$ref).toMatch(/-line$/);
    expect(back.data(back.get<string>(edge, "source")).mc).toBe("Shape");

    // Saving again gives the same file.
    expect(exportMdj(back).text).toBe(text);
  });

  it("keeps lifeline lengths and display options through .mdj", () => {
    const p = newProject();
    const seq = p.commands.run("x", (r) => sequence.createSequenceDiagram(r, p.model));
    const shape = p.commands.run("x", (r) => diagrams.placeLifeline(r, seq.diagram, sequence.createLifeline(r, seq.interaction, "a"), 60));
    p.commands.run("x", (r) => r.set(shape, "options", { lineLength: 333 }));
    const back = importMdj(exportMdj(p.repo).text).repository;
    expect(back.get(shape, "options")).toEqual({ lineLength: 333 });

    const c = classDiagram();
    const v = c.commands.run("x", (r) => diagrams.showElement(r, c.diagram, c.pet, 0, 0));
    c.commands.run("x", (r) => {
      r.set(v, "notation", "interface.ball");
      r.set(v, "options", { suppressAttributes: true });
    });
    const again = importMdj(exportMdj(c.repo).text).repository;
    expect(again.get(v, "notation")).toBe("interface.ball");
    expect(again.get(v, "options")).toEqual({ suppressAttributes: true });
  });
});
