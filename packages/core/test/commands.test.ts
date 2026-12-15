import { describe, expect, it } from "vitest";
import type { ChangeEvent } from "../src/index.ts";
import { newProject } from "./helpers.ts";

describe("command manager", () => {
  it("undoes and redoes to identical states", () => {
    const { repo, commands, model } = newProject();
    const s0 = repo.snapshot();
    const cls = commands.run("클래스", (r) => {
      const c = r.create("Class", model, "packagedElement", { name: "A" });
      r.create("Operation", c, "ownedOperation", { name: "run" });
      return c;
    });
    const s1 = repo.snapshot();
    commands.run("이름", (r) => r.set(cls, "name", "B"));
    const s2 = repo.snapshot();
    commands.run("삭제", (r) => r.delete(cls));

    expect(commands.undo()).toBe(true);
    expect(repo.snapshot()).toEqual(s2);
    commands.undo();
    expect(repo.snapshot()).toEqual(s1);
    commands.undo();
    expect(repo.snapshot()).toEqual(s0);
    expect(commands.undo()).toBe(false);
    commands.redo();
    commands.redo();
    expect(repo.snapshot()).toEqual(s2);
    expect(commands.undoLabel).toBe("이름");
    expect(commands.redoLabel).toBe("삭제");
  });

  it("rolls back a failed command completely", () => {
    const { repo, commands, model } = newProject();
    const before = repo.snapshot();
    expect(() =>
      commands.run("실패", (r) => {
        r.create("Class", model, "packagedElement", { name: "A" });
        r.set(model, "name", "Changed");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(repo.snapshot()).toEqual(before);
    expect(commands.canUndo).toBe(false);
  });

  it("skips no-op commands and joins nested ones", () => {
    const { repo, commands, model } = newProject();
    commands.run("같은 값", (r) => r.set(model, "name", repo.name(model)));
    expect(commands.canUndo).toBe(false);
    commands.run("바깥", () => {
      commands.run("안쪽", (r) => r.set(model, "name", "X"));
      commands.run("안쪽2", (r) => r.set(model, "name", "Y"));
    });
    commands.undo();
    expect(repo.name(model)).toBe("Model");
    expect(commands.canUndo).toBe(false);
  });

  it("reports changed elements and the modified state", () => {
    const { commands, model } = newProject();
    const events: ChangeEvent[] = [];
    commands.onChange((e) => events.push(e));
    commands.markSaved();
    expect(commands.modified).toBe(false);
    const c = commands.run("만들기", (r) => r.create("Class", model, "packagedElement"));
    expect(commands.modified).toBe(true);
    expect(events[0]!.changed).toEqual(new Set([model, c]));
    commands.undo();
    expect(events[1]!.kind).toBe("undo");
    expect(commands.modified).toBe(false);
  });
});
