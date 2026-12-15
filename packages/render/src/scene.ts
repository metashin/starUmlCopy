/**
 * A tiny SVG scene tree. The renderer builds it once; the canvas turns it into
 * DOM elements and export serialises it, so screen and files always match.
 */
import { escapeXml } from "./svg.ts";

export type Attrs = Record<string, string | number | undefined>;

export interface SvgNode {
  tag: string;
  attrs?: Attrs;
  children?: SvgNode[];
  /** Text content (for <text>, <tspan>, <title>). */
  text?: string;
}

export const el = (tag: string, attrs: Attrs = {}, children: SvgNode[] = []): SvgNode => ({ tag, attrs, children });
export const g = (attrs: Attrs, children: SvgNode[]): SvgNode => ({ tag: "g", attrs, children });

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, ""));

function attrText(attrs: Attrs | undefined): string {
  if (!attrs) return "";
  let out = "";
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined) continue;
    out += ` ${k}="${escapeXml(typeof v === "number" ? num(v) : v)}"`;
  }
  return out;
}

/** Serialise a scene to SVG markup. */
export function toSvg(node: SvgNode): string {
  const open = `<${node.tag}${attrText(node.attrs)}`;
  const inner = (node.text !== undefined ? escapeXml(node.text) : "") + (node.children ?? []).map(toSvg).join("");
  return inner ? `${open}>${inner}</${node.tag}>` : `${open}/>`;
}

export const fmt = num;

/** "M x y L x y ..." for a polyline. */
export function polylinePath(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${num(x)} ${num(y)}`).join(" ");
}
