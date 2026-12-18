import { describe, expect, it } from "vitest";
import { escapeXml, svgDocument } from "../src/index.ts";

describe("svg", () => {
  it("escapes text", () => {
    expect(escapeXml(`a<b>&"c"'`)).toBe("a&lt;b&gt;&amp;&quot;c&quot;&apos;");
  });

  it("builds a standalone document", () => {
    const svg = svgDocument("<g/>", { width: 100, height: 50, background: "#fff", title: "Main <1>" });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"')).toBe(true);
    expect(svg).toContain("<title>Main &lt;1&gt;</title>");
    expect(svg.endsWith("<g/></svg>")).toBe(true);
  });
});
