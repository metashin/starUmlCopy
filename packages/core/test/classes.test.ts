import { describe, expect, it } from "vitest";
import { classes, exportMdj, importMdj, ModelError, notation } from "../src/index.ts";
import { newProject } from "./helpers.ts";

describe("member notation", () => {
  it("parses and formats attributes", () => {
    const { repo, commands, model } = newProject();
    const lines = ["-items: List[0..*] = []", "+count: int", "#flag", "~/total: Money[1]"];
    const cls = commands.run("x", (r) => {
      const c = classes.createClassifier(r, "Class", model, "Order");
      for (const line of lines) classes.editMemberText(r, classes.addMember(r, c, "Property"), line);
      return c;
    });
    expect(repo.children(cls, "ownedAttribute").map((a) => notation.formatAttribute(repo, a))).toEqual(lines);
    const items = repo.children(cls, "ownedAttribute")[0]!;
    expect(repo.data(items).props).toMatchObject({ name: "items", visibility: "private", typeName: "List", lower: 0, upper: -1, defaultValue: "[]" });
  });

  it("parses and formats operations, keeping parameter ids", () => {
    const { repo, commands, model } = newProject();
    const text = "+find(id: Long, out found: Map<K, V> = none): Order";
    const op = commands.run("x", (r) => {
      const c = classes.createClassifier(r, "Class", model, "Repo");
      const o = classes.addMember(r, c, "Operation");
      classes.editMemberText(r, o, text);
      return o;
    });
    expect(notation.formatOperation(repo, op)).toBe(text);
    const params = repo.children(op, "ownedParameter");
    expect(params.map((p) => repo.get(p, "direction"))).toEqual(["in", "out", "return"]);
    commands.run("x", (r) => classes.editMemberText(r, op, "-find(key: String)"));
    expect(repo.children(op, "ownedParameter")).toEqual([params[0]]);
    expect(notation.formatOperation(repo, op)).toBe("-find(key: String)");
    commands.run("x", (r) => classes.editMemberText(r, op, "run: bool"));
    expect(notation.formatOperation(repo, op)).toBe("+run(): bool");
  });

  it("links type names to existing classifiers", () => {
    const { repo, commands, model } = newProject();
    const [order, attr] = commands.run("x", (r) => {
      const o = classes.createClassifier(r, "Class", model, "Order");
      const item = classes.createClassifier(r, "Class", model, "Item");
      const a = classes.addMember(r, item, "Property");
      classes.editMemberText(r, a, "+order: Order");
      return [o, a];
    });
    expect(repo.get(attr!, "type")).toBe(order);
    expect(repo.get(attr!, "typeName")).toBeUndefined();
    commands.run("삭제", (r) => r.delete(order!));
    expect(notation.formatAttribute(repo, attr!)).toBe("+order");
  });

  it("rejects bad notation without changing anything", () => {
    const { repo, commands, model } = newProject();
    const cls = commands.run("x", (r) => classes.createClassifier(r, "Class", model));
    const before = repo.snapshot();
    expect(() =>
      commands.run("x", (r) => {
        r.set(cls, "name", "Renamed");
        classes.editMemberText(r, classes.addMember(r, cls, "Operation"), "broken(");
      }),
    ).toThrow(ModelError);
    expect(repo.snapshot()).toEqual(before);
    expect(() => commands.run("x", (r) => classes.editMemberText(r, classes.addMember(r, cls, "Property"), "x[abc]"))).toThrow(/다중성/);
  });

  it("names new elements uniquely and reorders members", () => {
    const { repo, commands, model } = newProject();
    const cls = commands.run("x", (r) => classes.createClassifier(r, "Class", model));
    expect(repo.name(cls)).toBe("Class1");
    const [a, b] = commands.run("x", (r) => [classes.addMember(r, cls, "Property"), classes.addMember(r, cls, "Property")]);
    expect([repo.name(a!), repo.name(b!)]).toEqual(["attribute1", "attribute2"]);
    expect(commands.run("x", (r) => classes.moveMemberBy(r, b!, -1))).toBe(true);
    expect(repo.children(cls, "ownedAttribute")).toEqual([b, a]);
    expect(commands.run("x", (r) => classes.moveMemberBy(r, b!, -1))).toBe(false);
    expect(() => commands.run("x", (r) => classes.addMember(r, cls, "EnumerationLiteral"))).toThrow(/리터럴/);
  });
});

describe("relationships and inheritance", () => {
  function hierarchy() {
    const p = newProject();
    const ids = p.commands.run("준비", (r) => {
      const animal = classes.createClassifier(r, "Class", p.model, "Animal");
      const dog = classes.createClassifier(r, "Class", p.model, "Dog");
      const pet = classes.createClassifier(r, "Interface", p.model, "Pet");
      classes.editMemberText(r, classes.addMember(r, animal, "Property"), "+age: int");
      classes.editMemberText(r, classes.addMember(r, animal, "Operation"), "+speak()");
      classes.editMemberText(r, classes.addMember(r, animal, "Operation"), "+eat()");
      classes.editMemberText(r, classes.addMember(r, dog, "Operation"), "+speak()");
      classes.editMemberText(r, classes.addMember(r, dog, "Operation"), "+fetch()");
      classes.editMemberText(r, classes.addMember(r, pet, "Operation"), "+play()");
      classes.createGeneralization(r, dog, animal);
      classes.createInterfaceRealization(r, dog, pet);
      return { animal, dog, pet };
    });
    return { ...p, ...ids };
  }

  it("finds ancestors, interfaces and inherited members", () => {
    const { repo, animal, dog, pet } = hierarchy();
    expect(classes.parents(repo, dog)).toEqual([animal]);
    expect(classes.ancestors(repo, dog)).toEqual([animal]);
    expect(classes.realizedInterfaces(repo, dog)).toEqual([pet]);
    const inherited = classes.inheritedMembers(repo, dog).map(({ member, from }) => `${repo.name(member)}@${repo.name(from)}`);
    expect(inherited).toEqual(["age@Animal", "eat@Animal", "play@Pet"]); // Dog.speak redefines Animal.speak
  });

  it("refuses duplicate, cyclic and mismatched relationships", () => {
    const { commands, animal, dog, pet } = hierarchy();
    expect(() => commands.run("x", (r) => classes.createGeneralization(r, dog, animal))).toThrow(/이미/);
    expect(() => commands.run("x", (r) => classes.createGeneralization(r, animal, dog))).toThrow(/순환/);
    expect(() => commands.run("x", (r) => classes.createGeneralization(r, dog, dog))).toThrow(/자기 자신/);
    expect(() => commands.run("x", (r) => classes.createGeneralization(r, dog, pet))).toThrow(/실체화/);
    expect(() => commands.run("x", (r) => classes.createInterfaceRealization(r, dog, pet))).toThrow(/이미/);
    expect(() => commands.run("x", (r) => classes.createInterfaceRealization(r, dog, animal))).toThrow(/인터페이스/);
  });

  it("creates associations following UML and exports them as .mdj ends", () => {
    const { repo, commands, animal, dog } = hierarchy();
    const assoc = commands.run("x", (r) => classes.createAssociation(r, animal, dog, { aggregation: "composite", directed: true }));
    const [wholeEnd, partEnd] = repo.children(assoc, "ownedEnd");
    expect(repo.get(wholeEnd!, "aggregation")).toBe("none");
    expect(repo.data(partEnd!).props).toMatchObject({ type: dog, aggregation: "composite", navigability: "navigable" });

    // .mdj marks the whole end, so the diamond stays at Animal after a round trip.
    const text = exportMdj(repo).text;
    const json = JSON.parse(text);
    const animalJson = json.ownedElements[0].ownedElements.find((e: { name: string }) => e.name === "Animal");
    const assocJson = animalJson.ownedElements.find((e: { _type: string }) => e._type === "UMLAssociation");
    expect(assocJson.end1).toMatchObject({ reference: { $ref: animal }, aggregation: "composite" });
    expect(assocJson.end2).toMatchObject({ reference: { $ref: dog }, navigable: "navigable" });
    expect(assocJson.end2.aggregation).toBeUndefined();
    const back = importMdj(text).repository;
    expect(back.get(back.children(assoc, "ownedEnd")[1]!, "aggregation")).toBe("composite");
  });

  it("removes relationships with their classes", () => {
    const { repo, commands, animal, dog } = hierarchy();
    commands.run("x", (r) => classes.createAssociation(r, animal, dog));
    commands.run("삭제", (r) => r.delete(animal));
    expect([...repo.ofKind("Generalization")]).toEqual([]);
    expect([...repo.ofKind("Association")]).toEqual([]);
    expect(classes.parents(repo, dog)).toEqual([]);
  });
});
