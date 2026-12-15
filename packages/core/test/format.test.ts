import { describe, expect, it } from "vitest";
import { PROJECT_FORMAT, isProjectHeader, newId, isId } from "../src/index.ts";
import { isGeneratedId } from "../src/model/id.ts";

describe("ids", () => {
  it("are unique UUIDs", () => {
    const ids = new Set(Array.from({ length: 1000 }, newId));
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(isGeneratedId(id)).toBe(true);
  });

  it("accept foreign id formats from imported files", () => {
    expect(isId("AAAAAAFF+h6SjaM2Hec=")).toBe(true);
    expect(isId("")).toBe(false);
    expect(isGeneratedId("AAAAAAFF+h6SjaM2Hec=")).toBe(false);
  });
});

describe("project header", () => {
  it("recognises the native format", () => {
    expect(isProjectHeader({ format: PROJECT_FORMAT.name, version: 1, metamodel: PROJECT_FORMAT.metamodel })).toBe(true);
    expect(isProjectHeader({ format: "other", version: 1, metamodel: "x" })).toBe(false);
    expect(isProjectHeader(null)).toBe(false);
  });
});
