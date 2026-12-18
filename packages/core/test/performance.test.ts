import { describe, expect, it } from "vitest";
import { CommandManager, exportMdj, importMdj, readProject, Repository, writeProject, type ElementData } from "../src/index.ts";

/** A project with `classes` classes of 4 attributes each (about 5 elements per class). */
function bigProject(classes: number): Repository {
  const records: ElementData[] = [
    { id: "p", mc: "Project", props: { name: "Big" }, children: {} },
    { id: "m", mc: "Model", owner: "p", role: "packagedElement", props: { name: "Model" }, children: {} },
  ];
  for (let i = 0; i < classes; i++) {
    records.push({ id: `c${i}`, mc: "Class", owner: "m", role: "packagedElement", props: { name: `C${i}` }, children: {} });
    for (let j = 0; j < 4; j++) {
      const type = `c${(i + j + 1) % classes}`;
      records.push({ id: `c${i}a${j}`, mc: "Property", owner: `c${i}`, role: "ownedAttribute", props: { name: `a${j}`, type }, children: {} });
    }
  }
  return Repository.fromElements(records);
}

const time = (fn: () => void): number => {
  const start = performance.now();
  fn();
  return performance.now() - start;
};

describe("performance (NFR-01, FR-EDT-09)", () => {
  const repo = bigProject(2_000); // 10,002 elements
  const commands = new CommandManager(repo);

  it("has 10,000 elements", () => {
    expect(repo.size).toBe(10_002);
  });

  it("records, undoes and redoes an edit in under 50 ms", () => {
    expect(time(() => commands.run("이름", (r) => r.set("c5", "name", "Renamed")))).toBeLessThan(50);
    expect(time(() => commands.undo())).toBeLessThan(50);
    expect(time(() => commands.redo())).toBeLessThan(50);
  });

  it("deletes a referenced class in under 50 ms", () => {
    expect(time(() => commands.run("삭제", (r) => r.delete("c7")))).toBeLessThan(50);
    expect(repo.get("c6a0", "type")).toBeUndefined();
    expect(time(() => commands.undo())).toBeLessThan(50);
    expect(repo.get("c6a0", "type")).toBe("c7");
  });

  it("saves and opens in well under 3 seconds", () => {
    let text = "";
    const save = time(() => (text = writeProject(repo)));
    const open = time(() => readProject(text));
    const mdj = time(() => importMdj(exportMdj(repo).text));
    expect(save + open).toBeLessThan(3_000);
    expect(mdj).toBeLessThan(3_000);
  });
});
