import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CommandManager,
  exportMdj,
  formatMultiplicity,
  importMdj,
  ModelError,
  parseMultiplicity,
  readProject,
  type Repository,
  writeProject,
} from "../src/index.ts";
import { fixture, hasPrivateSample, PRIVATE_SAMPLE } from "./helpers.ts";

const byName = (repo: Repository, mc: string, name: string): string => {
  const id = [...repo.ofKind(mc)].find((x) => repo.name(x) === name);
  if (!id) throw new Error(`${mc} ${name} not found`);
  return id;
};

describe(".mdj import/export", () => {
  it.each(["class.mdj", "sequence.mdj"])("writes an unedited %s back identically", (name) => {
    const text = fixture(name);
    const { repository } = importMdj(text);
    expect(exportMdj(repository).text).toBe(text);
  });

  it.skipIf(!hasPrivateSample)("writes the private sample back identically", () => {
    const text = readFileSync(PRIVATE_SAMPLE, "utf8");
    const { repository } = importMdj(text);
    expect(exportMdj(repository).text).toBe(text);
  });

  it("survives a trip through .fmproj", () => {
    const text = fixture("class.mdj");
    const { repository } = readProject(writeProject(importMdj(text).repository));
    expect(exportMdj(repository).text).toBe(text);
  });

  it("maps class models to UML", () => {
    const { repository: repo, warnings } = importMdj(fixture("class.mdj"));
    expect(warnings).toEqual(["FreeModeler가 아직 다루지 않는 요소 SomethingUnknown 1개는 그대로 보존합니다."]);
    const order = byName(repo, "Class", "Order");
    const item = byName(repo, "Class", "Item");
    const priced = byName(repo, "Interface", "Priced");

    const [id, items] = repo.children(order, "ownedAttribute");
    expect(repo.data(id!).props).toMatchObject({ name: "id", typeName: "Long", visibility: "private", lower: 0, upper: 1 });
    expect(repo.data(items!).props).toMatchObject({ lower: 0, upper: -1 });
    expect(repo.children(repo.children(order, "ownedOperation")[0]!, "ownedParameter")).toHaveLength(1);

    const gen = [...repo.ofKind("Generalization")][0]!;
    expect(repo.data(gen).props).toMatchObject({ specific: item, general: order });
    expect(repo.owner(gen)).toBe(item);
    const real = [...repo.ofKind("InterfaceRealization")][0]!;
    expect(repo.data(real).props).toMatchObject({ implementingClassifier: order, contract: priced });

    // The .mdj file marks the whole (Order) end; UML marks the part end.
    const assoc = [...repo.ofKind("Association")][0]!;
    const [end1, end2] = repo.children(assoc, "ownedEnd");
    expect(repo.data(end1!).props).toMatchObject({ type: order });
    expect(repo.get(end1!, "aggregation")).toBe("none");
    expect(repo.data(end2!).props).toMatchObject({ type: item, aggregation: "composite", navigability: "navigable" });

    const diagram = [...repo.ofKind("Diagram")][0]!;
    expect(repo.get(diagram, "kind")).toBe("class");
    const shapes = repo.children(diagram, "views").filter((v) => repo.data(v).mc === "Shape");
    expect(shapes.map((s) => repo.get(s, "notation"))).toEqual(["class.box", "interface.box", "class.box"]);
    const genEdge = repo.referrers(gen).find((r) => r.key === "element")!.id;
    expect(repo.get(repo.get<string>(genEdge, "source"), "element")).toBe(item);
    expect(repo.get(repo.get<string>(genEdge, "target"), "element")).toBe(order);
  });

  it("maps sequence models to UML", () => {
    const { repository: repo } = importMdj(fixture("sequence.mdj"));
    const client = byName(repo, "Lifeline", "client");
    const server = byName(repo, "Lifeline", "server");
    const login = byName(repo, "Message", "login");
    expect(repo.data(login).props).toMatchObject({ sender: client, receiver: server, messageSort: "synchCall", argumentText: "id, pw" });
    expect(repo.isKindOf(repo.get<string>(client, "represents"), "Property")).toBe(true);
    const fragment = [...repo.ofKind("CombinedFragment")][0]!;
    expect(repo.get(fragment, "interactionOperator")).toBe("alt");
    // Message views are attached to the lifelines' sub-views in the file; they resolve to the lifeline shapes.
    const view = repo.referrers(login).find((r) => r.key === "element")!.id;
    expect(repo.get(repo.get<string>(view, "source"), "element")).toBe(client);
    expect(repo.get(repo.get<string>(view, "target"), "element")).toBe(server);
  });

  it("writes edits and keeps everything else verbatim", () => {
    const text = fixture("class.mdj");
    const { repository: repo } = importMdj(text);
    const commands = new CommandManager(repo);
    const order = byName(repo, "Class", "Order");
    const items = repo.children(order, "ownedAttribute")[1]!;
    commands.run("편집", (r) => {
      r.set(order, "name", "Purchase");
      r.set(items, "lower", 1);
    });
    const out = JSON.parse(exportMdj(repo).text);
    const original = JSON.parse(text);
    const cls = out.ownedElements[0].ownedElements.find((e: { _id: string }) => e._id === order);
    expect(cls.name).toBe("Purchase");
    expect(cls.futureProperty).toEqual({ nested: [1, 2, { x: true }] });
    expect(cls.attributes[1].multiplicity).toBe("1..*");
    expect(cls.attributes[0].multiplicity).toBe("0..1");
    // Nothing else changed.
    const strip = (o: unknown): unknown => JSON.parse(JSON.stringify(o).replaceAll('"Purchase"', '"Order"').replaceAll('"1..*"', '"*"'));
    expect(strip(out)).toEqual(original);
  });

  it("writes deletions and new elements", () => {
    const { repository: repo } = importMdj(fixture("class.mdj"));
    const commands = new CommandManager(repo);
    const item = byName(repo, "Class", "Item");
    const model = repo.owner(item)!;
    commands.run("삭제", (r) => r.delete(item));
    const added = commands.run("추가", (r) => {
      const c = r.create("Class", model, "packagedElement", { name: "Invoice" });
      r.create("Property", c, "ownedAttribute", { name: "no", typeName: "String", lower: 1, upper: 1 });
      return c;
    });
    const { text, warnings } = exportMdj(repo);
    expect(warnings).toEqual([]);
    expect(text).not.toContain('"Item"');
    const reimported = importMdj(text).repository;
    expect(reimported.has(item)).toBe(false);
    const invoice = JSON.parse(text).ownedElements[0].ownedElements.find((e: { _id: string }) => e._id === added);
    expect(invoice).toMatchObject({
      _type: "UMLClass",
      _parent: { $ref: model },
      name: "Invoice",
      attributes: [{ _type: "UMLAttribute", _parent: { $ref: added }, name: "no", type: "String", multiplicity: "1" }],
    });
    // Views and relationships of the deleted class are gone, the rest still resolves.
    const views = JSON.parse(text).ownedElements[0].ownedElements[0].ownedViews;
    expect(views).toHaveLength(3); // Order, Priced, realization
  });

  it("rejects files that are not projects", () => {
    expect(() => importMdj("{")).toThrow(ModelError);
    expect(() => importMdj('{"_type":"UMLClass","_id":"x"}')).toThrow(/Project/);
  });

  it("parses and formats multiplicities", () => {
    expect(parseMultiplicity("0..*")).toEqual({ lower: 0, upper: -1 });
    expect(parseMultiplicity("*")).toEqual({ lower: 0, upper: -1 });
    expect(parseMultiplicity(" 1 .. 3 ")).toEqual({ lower: 1, upper: 3 });
    expect(parseMultiplicity("n")).toBeNull();
    expect(formatMultiplicity(0, -1)).toBe("0..*");
    expect(formatMultiplicity(1, 1)).toBe("1");
    expect(formatMultiplicity(undefined, undefined)).toBeUndefined();
  });
});
