import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classes, CommandManager, diagrams, exportMdj, importMdj, ModelError, sequence, type Repository } from "../src/index.ts";
import { hasPrivateSample, newProject, PRIVATE_SAMPLE } from "./helpers.ts";

function sequenceProject() {
  const p = newProject();
  const parts = p.commands.run("준비", (r) => sequence.createSequenceDiagram(r, p.model, "Login"));
  return { ...p, ...parts };
}

/** Plain classes only: Interactions and Collaborations are Classes too in UML 2.5.1. */
const plainClasses = (repo: Repository) => [...repo.ofKind("Class")].filter((id) => repo.data(id).mc === "Class");

describe("sequence model", () => {
  it("creates lifelines with roles and types", () => {
    const { repo, commands, interaction, collaboration } = sequenceProject();
    const lifeline = commands.run("x", (r) => sequence.createLifeline(r, interaction, "order", "OrderService"));
    const role = repo.get<string>(lifeline, "represents");
    expect(repo.owner(role)).toBe(collaboration);
    expect(sequence.lifelineLabel(repo, lifeline)).toBe("order: OrderService");
    expect(sequence.lifelineTypeIsText(repo, lifeline)).toBe(true);
    commands.run("x", (r) => sequence.setLifelineText(r, lifeline, "svc: Billing"));
    expect(sequence.lifelineLabel(repo, lifeline)).toBe("svc: Billing");
    expect(repo.name(role)).toBe("svc");
  });

  it("turns a lifeline type into a class, reusing a class of the same name", () => {
    const { repo, commands, interaction, model } = sequenceProject();
    const [a, b, existing] = commands.run("x", (r) => [
      sequence.createLifeline(r, interaction, "a", "망제어"),
      sequence.createLifeline(r, interaction, "b", "Billing"),
      classes.createClassifier(r, "Class", model, "Billing"),
    ]);
    const made = commands.run("x", (r) => sequence.makeLifelineClassifier(r, a!));
    expect(repo.name(made)).toBe("망제어");
    expect(repo.owner(made)).toBe(model);
    expect(sequence.lifelineClassifier(repo, a!)).toBe(made);
    expect(commands.run("x", (r) => sequence.makeLifelineClassifier(r, b!))).toBe(existing);
  });

  it("links messages to operations, including inherited ones", () => {
    const { repo, commands, interaction, model } = sequenceProject();
    const ids = commands.run("x", (r) => {
      // A lifeline type must not resolve to the interaction that happens to share its name.
      expect(classes.findType(r, repo.name(interaction))).toBeUndefined();
      const base = classes.createClassifier(r, "Class", model, "Service");
      const auth = classes.createClassifier(r, "Class", model, "Auth");
      classes.createGeneralization(r, auth, base);
      const start = classes.addMember(r, base, "Operation", "start");
      const client = sequence.createLifeline(r, interaction, "c");
      const server = sequence.createLifeline(r, interaction, "s", "Auth");
      const msg = sequence.createMessage(r, interaction, client, server);
      return { auth, start, msg };
    });
    expect(sequence.availableOperations(repo, ids.msg).map((o) => repo.name(o.operation))).toEqual(["start"]);
    commands.run("x", (r) => sequence.setMessageText(r, ids.msg, "ok = start()"));
    expect(repo.get(ids.msg, "signature")).toBe(ids.start);
    expect(sequence.messageText(repo, ids.msg)).toBe("ok = start()");
    commands.run("x", (r) => sequence.renameOperation(r, ids.start, "begin"));
    expect(repo.name(ids.msg)).toBe("begin");
    commands.run("x", (r) => sequence.setMessageText(r, ids.msg, "login(id, pw)"));
    expect(repo.get(ids.msg, "signature")).toBeUndefined();
    const op = commands.run("x", (r) => sequence.createOperationForMessage(r, ids.msg));
    expect(repo.owner(op)).toBe(ids.auth);
    expect(sequence.messageText(repo, ids.msg)).toBe("login(id, pw)");
  });

  it("needs a typed receiver to create an operation", () => {
    const { commands, interaction } = sequenceProject();
    const msg = commands.run("x", (r) => {
      const a = sequence.createLifeline(r, interaction, "a");
      return sequence.createMessage(r, interaction, a, sequence.createLifeline(r, interaction, "b"));
    });
    expect(() => commands.run("x", (r) => sequence.createOperationForMessage(r, msg))).toThrow(/클래스/);
  });

  it("deletes messages with their lifelines and keeps fragments' operands in step with guards", () => {
    const { repo, commands, interaction } = sequenceProject();
    const [a, b] = commands.run("x", (r) => [sequence.createLifeline(r, interaction), sequence.createLifeline(r, interaction)]);
    commands.run("x", (r) => {
      sequence.createMessage(r, interaction, a!, b!);
      sequence.createMessage(r, interaction, b!, a!, "reply");
    });
    commands.run("x", (r) => r.delete(b!));
    expect(repo.children(interaction, "message")).toEqual([]);

    const fragment = commands.run("x", (r) => sequence.createFragment(r, interaction, "alt"));
    const first = repo.children(fragment, "operand")[0];
    commands.run("x", (r) => sequence.setOperandGuards(r, fragment, ["ok", "error", "else"]));
    expect(repo.children(fragment, "operand").map((o) => repo.get(o, "guard"))).toEqual(["ok", "error", "else"]);
    expect(repo.children(fragment, "operand")[0]).toBe(first);
    commands.run("x", (r) => sequence.setOperandGuards(r, fragment, ["only"]));
    expect(repo.children(fragment, "operand")).toEqual([first]);
    expect(() => commands.run("x", (r) => sequence.createMessage(r, interaction, a!, a!, "createMessage"))).toThrow(ModelError);
  });

  it("converts the lifeline types of a whole project", () => {
    const { repo, commands, interaction } = sequenceProject();
    commands.run("x", (r) => {
      const a = sequence.createLifeline(r, interaction, "ui", "화면");
      const b = sequence.createLifeline(r, interaction, "drm", "망제어");
      sequence.createMessage(r, interaction, a, b, "synchCall", { name: "망설정" });
      sequence.createMessage(r, interaction, a, b, "asynchSignal", { name: "망설정" });
      sequence.createMessage(r, interaction, b, a, "reply");
    });
    const counts = commands.run("x", (r) => sequence.classesFromSequences(r));
    expect(counts).toEqual({ classes: 2, lifelines: 2, operations: 1, messages: 2 });
    const drm = plainClasses(repo).find((c) => repo.name(c) === "망제어")!;
    expect(repo.children(drm, "ownedOperation").map((o) => repo.name(o))).toEqual(["망설정"]);
    commands.undo();
    expect(plainClasses(repo)).toEqual([]);
  });

  it.skipIf(!hasPrivateSample)("converts the private sample like the prototype did", () => {
    const { repository: repo } = importMdj(readFileSync(PRIVATE_SAMPLE, "utf8"));
    const counts = new CommandManager(repo).run("변환", (r) => sequence.classesFromSequences(r));
    expect(counts).toEqual({ classes: 3, lifelines: 6, operations: 12, messages: 19 });
    const names = plainClasses(repo).map((c) => repo.name(c)).sort();
    expect(names).toEqual(["FLM·CDM·RLD·RDP", "망관리", "망제어"].sort());
    expect(() => importMdj(exportMdj(repo).text)).not.toThrow();
  });
});

describe("sequence diagrams", () => {
  function drawn() {
    const p = sequenceProject();
    const ids = p.commands.run("그리기", (r) => {
      const a = sequence.createLifeline(r, p.interaction, "a");
      const b = sequence.createLifeline(r, p.interaction, "b");
      const va = diagrams.placeLifeline(r, p.diagram, a, 60);
      const vb = diagrams.placeLifeline(r, p.diagram, b, 260);
      const m1 = diagrams.sendMessage(r, p.diagram, va, vb, "synchCall", 150);
      const m2 = diagrams.sendMessage(r, p.diagram, vb, va, "reply", 152);
      const self = diagrams.sendMessage(r, p.diagram, va, va, "synchCall", 300);
      return { a, b, va, vb, m1, m2, self };
    });
    return { ...p, ...ids };
  }

  it("orders and spaces messages by height", () => {
    const { repo, interaction, m1, m2, self } = drawn();
    expect(repo.children(interaction, "message")).toEqual([m1.message, m2.message, self.message]);
    expect([m1.edge, m2.edge, self.edge].map((e) => diagrams.messageY(repo, e))).toEqual([150, 190, 300]);
    expect(repo.get(m1.edge, "points")).toEqual([[110, 150], [310, 150]]);
    expect(repo.get<number[][]>(self.edge, "points")).toHaveLength(4);
  });

  it("reorders the model when a message is dragged", () => {
    const { repo, commands, interaction, m1, m2, self } = drawn();
    commands.run("이동", (r) => diagrams.moveMessageTo(r, self.edge, 100));
    expect(repo.children(interaction, "message")).toEqual([self.message, m1.message, m2.message]);
    expect(sequence.messageNumbers(repo, interaction).get(m1.message)).toBe(2);
  });

  it("lengthens lifelines to the last message", () => {
    const { repo, commands, va, vb } = drawn();
    commands.run("x", (r) => diagrams.sendMessage(r, repo.owner(va)!, va, vb, "asynchCall", 600));
    expect(repo.get<{ lineLength: number }>(va, "options").lineLength).toBe(600 + 60 - 80);
  });
});
