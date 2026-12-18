/**
 * Figures of UML notation, drawn from the model. Each figure function gets
 * the stored box and returns the box actually drawn (grown to fit its text),
 * the SVG nodes, and the text regions that can be edited in place.
 * The look is FreeModeler's own, following the UML 2.5.1 notation.
 */
import { elements, notation as fmt, sequence, type Repository } from "@freemodeler/core";
import { arrange, diagrams } from "@freemodeler/core";
import type { Box, Outline, Point } from "./geometry.ts";
import type { FontSpec, Measure } from "./measure.ts";
import { wrapText } from "./measure.ts";
import { el, fmt as n, g, polylinePath, type SvgNode } from "./scene.ts";
import type { RenderTheme } from "./theme.ts";

export interface Region {
  box: Box;
  view: string;
  /** Element edited there; undefined for a note's own text. */
  element?: string;
}

export interface Activation {
  y1: number;
  y2: number;
  depth: number;
}

export interface Ctx {
  repo: Repository;
  theme: RenderTheme;
  measure: Measure;
  kind: string;
  /** Execution specifications of lifeline shapes, derived from the messages. */
  activations: Map<string, Activation[]>;
  /** Drag preview of combined fragment operand heights. */
  operandHeights?: ReadonlyMap<string, readonly number[]>;
}

export interface Style {
  fill: string;
  line: string;
  text: string;
  font: FontSpec;
  lineWidth: number;
}

export interface ShapeOut {
  box: Box;
  outline: Outline;
  nodes: SvgNode[];
  regions: Region[];
  /** Area that selects the figure (box plus outside labels, a lifeline's line). */
  hit?: Box;
}

const PAD = 8;

// ---------------------------------------------------------------- drawing helpers

function textNode(x: number, top: number, text: string, st: Style, opts: { anchor?: "start" | "middle" | "end"; bold?: boolean; italic?: boolean; underline?: boolean; size?: number; color?: string } = {}): SvgNode {
  const size = opts.size ?? st.font.size;
  return {
    tag: "text",
    attrs: {
      x: n(x),
      y: n(top + size * 0.86),
      "font-family": st.font.family,
      "font-size": size,
      "font-weight": (opts.bold ?? st.font.bold) ? "bold" : undefined,
      "font-style": (opts.italic ?? st.font.italic) ? "italic" : undefined,
      "text-decoration": opts.underline ? "underline" : undefined,
      "text-anchor": opts.anchor && opts.anchor !== "start" ? opts.anchor : undefined,
      fill: opts.color ?? st.text,
    },
    text,
  };
}

const lineHeight = (st: Style, size = st.font.size) => Math.round(size * 1.45);

const rect = (b: Box, st: Style, extra: Record<string, string | number | undefined> = {}) =>
  el("rect", { x: n(b.x), y: n(b.y), width: n(b.w), height: n(b.h), fill: st.fill, stroke: st.line, "stroke-width": st.lineWidth, ...extra });

const line = (x1: number, y1: number, x2: number, y2: number, st: Style, extra: Record<string, string | number | undefined> = {}) =>
  el("line", { x1: n(x1), y1: n(y1), x2: n(x2), y2: n(y2), stroke: st.line, "stroke-width": st.lineWidth, ...extra });

const polygon = (points: Point[], st: Style, fill = st.fill) =>
  el("polygon", { points: points.map(([x, y]) => `${n(x)},${n(y)}`).join(" "), fill, stroke: st.line, "stroke-width": st.lineWidth });

const circle = (cx: number, cy: number, r: number, st: Style, fill = st.fill, extra: Record<string, string | number | undefined> = {}) =>
  el("circle", { cx: n(cx), cy: n(cy), r: n(r), fill, stroke: st.line, "stroke-width": st.lineWidth, ...extra });

const width = (ctx: Ctx, text: string, st: Style, opts: { bold?: boolean; size?: number } = {}) =>
  ctx.measure(text, { ...st.font, size: opts.size ?? st.font.size, bold: opts.bold ?? st.font.bold });

const grow = (b: Box, w: number, h: number): Box => ({ x: b.x, y: b.y, w: Math.max(b.w, Math.ceil(w)), h: Math.max(b.h, Math.ceil(h)) });

/** «keyword» lines shown above a name: the metaclass keyword and applied stereotypes. */
export function keywords(repo: Repository, element: string | undefined): string[] {
  if (element === undefined || !repo.has(element)) return [];
  const mc = repo.data(element).mc;
  const keyword = KEYWORD[mc];
  const applied = elements.stereotypeNames(repo, element);
  const all = [...(keyword ? [keyword] : []), ...applied];
  return all.length ? [`«${all.join(", ")}»`] : [];
}

const KEYWORD: Record<string, string> = {
  Interface: "interface",
  Enumeration: "enumeration",
  DataType: "dataType",
  PrimitiveType: "primitive",
  Signal: "signal",
  Stereotype: "stereotype",
  MetaclassReference: "metaclass",
  Component: "component",
  Artifact: "artifact",
  Device: "device",
  ExecutionEnvironment: "executionEnvironment",
  Profile: "profile",
  Activity: "activity",
  StateMachine: "stateMachine",
  Interaction: "interaction",
  Collaboration: "collaboration",
  DataStoreNode: "datastore",
  CentralBufferNode: "centralBuffer",
};

/** Centred lines of text inside a box from `top`; returns the bottom. */
function centredLines(nodes: SvgNode[], cx: number, top: number, lines: Array<{ text: string; bold?: boolean; italic?: boolean; size?: number; color?: string; underline?: boolean }>, st: Style): number {
  let y = top;
  for (const l of lines) {
    nodes.push(textNode(cx, y, l.text, st, { anchor: "middle", ...l }));
    y += lineHeight(st, l.size);
  }
  return y;
}

function wrapped(ctx: Ctx, text: string, maxWidth: number, st: Style, bold = false): string[] {
  return text ? wrapText(text, Math.max(20, maxWidth), { ...st.font, bold }, ctx.measure) : [];
}

// ---------------------------------------------------------------- classifier boxes

interface Item {
  text: string;
  element: string;
  underline?: boolean;
  italic?: boolean;
}

function compartments(ctx: Ctx, view: string, element: string): Item[][] {
  const { repo } = ctx;
  const options = repo.get<Record<string, unknown> | undefined>(view, "options") ?? {};
  const mc = repo.metaclassOf(element);
  const out: Item[][] = [];
  if (repo.isKindOf(element, "Enumeration") && !options.suppressLiterals) {
    out.push(repo.children(element, "ownedLiteral").map((l) => ({ text: repo.name(l), element: l })));
  }
  const structural = ctx.kind === "compositeStructure" || repo.isKindOf(element, "Behavior");
  if (mc.features.has("ownedAttribute") && !options.suppressAttributes && !structural) {
    out.push(
      repo
        .children(element, "ownedAttribute")
        .filter((a) => repo.data(a).mc === "Property")
        .map((a) => ({ text: fmt.formatAttribute(repo, a), element: a, underline: repo.get<boolean>(a, "isStatic") })),
    );
  }
  if (mc.features.has("ownedOperation") && !options.suppressOperations && !structural) {
    out.push(
      repo.children(element, "ownedOperation").map((o) => ({
        text: fmt.formatOperation(repo, o),
        element: o,
        underline: repo.get<boolean>(o, "isStatic"),
        italic: repo.get<boolean>(o, "isAbstract"),
      })),
    );
  }
  return out;
}

function classifierBox(ctx: Ctx, view: string, b: Box, st: Style, element: string | undefined, opts: { icon?: "component" | "artifact" | "model"; sections?: boolean } = {}): ShapeOut {
  const { repo } = ctx;
  const nodes: SvgNode[] = [];
  const regions: Region[] = [];
  const name = element !== undefined ? repo.name(element) : "";
  const abstract = element !== undefined && repo.get<boolean>(element, "isAbstract");
  const kw = keywords(repo, element);
  const sections = element !== undefined && opts.sections !== false ? compartments(ctx, view, element) : [];
  const lh = lineHeight(st);
  const iconSpace = opts.icon ? 22 : 0;
  const headerH = PAD + (kw.length + 1) * lh + PAD / 2;
  let wantW = Math.max(...kw.map((k) => width(ctx, k, st, { size: st.font.size - 1 })), width(ctx, name, st, { bold: true }) + iconSpace * 2) + PAD * 2;
  let wantH = headerH;
  for (const items of sections) {
    for (const it of items) wantW = Math.max(wantW, width(ctx, it.text, st) + PAD * 2);
    wantH += Math.max(8, items.length * lh + PAD);
  }
  const box = grow(b, wantW, wantH);
  nodes.push(rect(box, st));
  const cx = box.x + box.w / 2;
  let y = box.y + PAD;
  for (const k of kw) {
    nodes.push(textNode(cx, y, k, st, { anchor: "middle", size: st.font.size - 1, color: st.text }));
    y += lh;
  }
  nodes.push(textNode(cx, y, name, st, { anchor: "middle", bold: true, italic: abstract }));
  if (element !== undefined) regions.push({ box: { x: box.x, y, w: box.w, h: lh }, view, element });
  if (opts.icon) nodes.push(icon(opts.icon, box.x + box.w - 20, box.y + 6, st));
  y = box.y + headerH;
  // Remaining height goes to the last compartment.
  sections.forEach((items, i) => {
    nodes.push(line(box.x, y, box.x + box.w, y, st));
    let iy = y + PAD / 2;
    for (const it of items) {
      nodes.push(textNode(box.x + PAD, iy, it.text, st, { underline: it.underline, italic: it.italic }));
      regions.push({ box: { x: box.x, y: iy, w: box.w, h: lh }, view, element: it.element });
      iy += lh;
    }
    y += i === sections.length - 1 ? 0 : Math.max(8, items.length * lh + PAD);
  });
  return { box, outline: "rect", nodes, regions };
}

function icon(kind: "component" | "artifact" | "model", x: number, y: number, st: Style): SvgNode {
  if (kind === "component") {
    return g({}, [
      rect({ x: x + 3, y, w: 12, h: 14 }, st, { "stroke-width": 1 }),
      rect({ x, y: y + 3, w: 6, h: 3 }, st, { "stroke-width": 1 }),
      rect({ x, y: y + 8, w: 6, h: 3 }, st, { "stroke-width": 1 }),
    ]);
  }
  if (kind === "artifact") {
    return el("path", { d: `M${x} ${y}h9l4 4v11h-13z M${x + 9} ${y}v4h4`, fill: st.fill, stroke: st.line, "stroke-width": 1 });
  }
  return el("path", { d: `M${x + 6} ${y}l7 12h-14z`, fill: "none", stroke: st.line, "stroke-width": 1 });
}

// ---------------------------------------------------------------- figures

type Figure = (ctx: Ctx, view: string, b: Box, st: Style, element: string | undefined) => ShapeOut;

const labelBelow = (ctx: Ctx, view: string, element: string | undefined, b: Box, st: Style, text: string): { nodes: SvgNode[]; region: Region[]; hit: Box } => {
  const w = Math.max(b.w, width(ctx, text, st) + 4);
  const top = b.y + b.h + 2;
  const box = { x: b.x + b.w / 2 - w / 2, y: top, w, h: lineHeight(st) };
  return {
    nodes: text ? [textNode(b.x + b.w / 2, top, text, st, { anchor: "middle" })] : [],
    region: element !== undefined ? [{ box, view, element }] : [],
    hit: { x: Math.min(b.x, box.x), y: b.y, w: Math.max(b.w, box.w), h: b.h + box.h + 2 },
  };
};

const FIGURES: Record<string, Figure> = {
  "class.box": (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  "interface.box": (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  "enumeration.box": (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  "datatype.box": (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  "primitivetype.box": (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  "signal.box": (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  stereotype: (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e),
  metaclass: (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e, { sections: false }),
  component: (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e, { icon: "component", sections: false }),
  artifact: (ctx, v, b, st, e) => classifierBox(ctx, v, b, st, e, { icon: "artifact", sections: false }),

  "interface.ball": (ctx, v, b, st, e) => {
    const r = Math.min(b.w, b.h) / 2;
    const label = labelBelow(ctx, v, e, b, st, e !== undefined ? ctx.repo.name(e) : "");
    return { box: b, outline: "ellipse", nodes: [circle(b.x + b.w / 2, b.y + b.h / 2, r, st), ...label.nodes], regions: label.region, hit: label.hit };
  },

  package: (ctx, v, b, st, e) => packageFigure(ctx, v, b, st, e, false),
  model: (ctx, v, b, st, e) => packageFigure(ctx, v, b, st, e, true),
  profile: (ctx, v, b, st, e) => packageFigure(ctx, v, b, st, e, false),

  note: (ctx, v, b, st) => {
    const text = ctx.repo.get<string | undefined>(v, "text") ?? "";
    const lines = wrapped(ctx, text, b.w - PAD * 2, st);
    const box = grow(b, 60, lines.length * lineHeight(st) + PAD * 2);
    const { x, y, w, h } = box;
    const nodes: SvgNode[] = [
      el("path", { d: `M${n(x)} ${n(y)}H${n(x + w - 12)}L${n(x + w)} ${n(y + 12)}V${n(y + h)}H${n(x)}Z`, fill: st.fill === ctx.theme.fill ? ctx.theme.noteFill : st.fill, stroke: st.line, "stroke-width": st.lineWidth }),
      el("path", { d: `M${n(x + w - 12)} ${n(y)}V${n(y + 12)}H${n(x + w)}`, fill: "none", stroke: st.line, "stroke-width": st.lineWidth }),
    ];
    lines.forEach((l, i) => nodes.push(textNode(x + PAD, y + PAD + i * lineHeight(st), l, st)));
    return { box, outline: "rect", nodes, regions: [{ box, view: v }] };
  },

  constraint: (ctx, v, b, st, e) => {
    const spec = e !== undefined ? (ctx.repo.get<string | undefined>(e, "specification") ?? "") : "";
    const text = spec.startsWith("{") ? spec : `{${spec}}`;
    const lines = wrapped(ctx, text, Math.max(b.w, 60) - 4, st);
    const box = grow(b, Math.max(...lines.map((l) => width(ctx, l, st))) + 6, lines.length * lineHeight(st) + 6);
    const nodes = lines.map((l, i) => textNode(box.x + 3, box.y + 3 + i * lineHeight(st), l, st));
    return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box, view: v, element: e }] : [] };
  },

  lifeline: (ctx, v, b, st, e) => {
    const label = e !== undefined ? sequence.lifelineLabel(ctx.repo, e) : "";
    const kw = keywords(ctx.repo, e);
    const lh = lineHeight(st);
    const head = grow(b, width(ctx, label, st) + PAD * 2, (kw.length + 1) * lh + PAD);
    const options = ctx.repo.get<{ lineLength?: number } | undefined>(v, "options") ?? {};
    const length = options.lineLength ?? 200;
    const cx = head.x + head.w / 2;
    const nodes: SvgNode[] = [rect(head, st)];
    const ty = centredLines(nodes, cx, head.y + (head.h - (kw.length + 1) * lh) / 2, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: label }], st);
    nodes.push(line(cx, head.y + head.h, cx, head.y + head.h + length, st, { "stroke-dasharray": "6 4" }));
    for (const a of ctx.activations.get(v) ?? []) nodes.push(rect({ x: cx - 5 + a.depth * 5, y: a.y1, w: 10, h: Math.max(6, a.y2 - a.y1) }, st));
    const regions = e !== undefined ? [{ box: { x: head.x, y: ty - lh, w: head.w, h: lh }, view: v, element: e }] : [];
    return { box: head, outline: "rect", nodes, regions, hit: { x: head.x, y: head.y, w: head.w, h: head.h + length } };
  },

  "lifeline.box": (ctx, v, b, st, e) => {
    const label = e !== undefined ? sequence.lifelineLabel(ctx.repo, e) : "";
    const box = grow(b, width(ctx, label, st) + PAD * 2, lineHeight(st) + PAD * 2);
    const nodes = [rect(box, st), textNode(box.x + box.w / 2, box.y + (box.h - lineHeight(st)) / 2, label, st, { anchor: "middle" })];
    return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box, view: v, element: e }] : [] };
  },

  timeline: (ctx, v, b, st, e) => timelineFigure(ctx, v, b, st, e),

  statechange: (_ctx, _v, b, st) => ({ box: b, outline: "ellipse", nodes: [circle(b.x + b.w / 2, b.y + b.h / 2, Math.min(b.w, b.h) / 2, st, st.line)], regions: [] }),

  fragment: (ctx, v, b, st, e) => {
    const { repo } = ctx;
    const operator = e !== undefined ? (repo.get<string>(e, "interactionOperator") ?? "seq") : "seq";
    const nodes: SvgNode[] = [rect(b, st, { fill: "none" })];
    const tagW = width(ctx, operator, st, { bold: true }) + 18;
    const tagH = 20;
    nodes.push(polygon([[b.x, b.y], [b.x + tagW, b.y], [b.x + tagW, b.y + tagH - 6], [b.x + tagW - 6, b.y + tagH], [b.x, b.y + tagH]], st));
    nodes.push(textNode(b.x + 6, b.y + 3, operator, st, { bold: true }));
    const regions: Region[] = [];
    const operands = e !== undefined ? repo.children(e, "operand") : [];
    const heights = arrange.operandHeights(repo, v, b.h, ctx.operandHeights?.get(v));
    let top = b.y;
    operands.forEach((op, i) => {
      if (i) top += heights[i - 1]!;
      if (i) nodes.push(line(b.x, top, b.x + b.w, top, st, { "stroke-dasharray": "6 4" }));
      const guard = repo.get<string | undefined>(op, "guard") ?? "";
      const gy = top + (i ? 4 : tagH + 4);
      if (guard) nodes.push(textNode(b.x + 10, gy, `[${guard}]`, st));
      regions.push({ box: { x: b.x + 6, y: gy, w: Math.max(60, width(ctx, `[${guard}]`, st) + 8), h: lineHeight(st) }, view: v, element: op });
    });
    return { box: b, outline: "rect", nodes, regions };
  },

  "interaction.use": (ctx, v, b, st, e) => {
    const { repo } = ctx;
    let label = e !== undefined ? repo.name(e) : "";
    if (e !== undefined) {
      const target = repo.get<string | undefined>(e, "refersTo") ?? repo.get<string | undefined>(e, "behavior");
      if (target !== undefined && repo.has(target)) label = repo.name(target);
    }
    const box = grow(b, width(ctx, label, st, { bold: true }) + 60, 50);
    const nodes: SvgNode[] = [rect(box, st)];
    nodes.push(polygon([[box.x, box.y], [box.x + 34, box.y], [box.x + 34, box.y + 14], [box.x + 28, box.y + 20], [box.x, box.y + 20]], st));
    nodes.push(textNode(box.x + 6, box.y + 3, "ref", st, { bold: true }));
    nodes.push(textNode(box.x + box.w / 2, box.y + box.h / 2 - lineHeight(st) / 2 + 4, label, st, { anchor: "middle" }));
    return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box: { x: box.x, y: box.y + 20, w: box.w, h: box.h - 20 }, view: v, element: e }] : [] };
  },

  stateinvariant: (ctx, v, b, st, e) => {
    const text = e !== undefined ? (ctx.repo.get<string | undefined>(e, "invariant") ?? "") : "";
    const box = grow(b, width(ctx, text, st) + PAD * 2, lineHeight(st) + PAD);
    return {
      box,
      outline: "rect",
      nodes: [rect(box, st, { rx: 10 }), textNode(box.x + box.w / 2, box.y + (box.h - lineHeight(st)) / 2, text, st, { anchor: "middle" })],
      regions: e !== undefined ? [{ box, view: v, element: e }] : [],
    };
  },

  instance: (ctx, v, b, st, e) => {
    const { repo } = ctx;
    const label = e !== undefined ? elements.instanceLabel(repo, e) : "";
    const slots = e !== undefined ? repo.children(e, "slot") : [];
    const slotText = (s: string) => {
      const f = repo.get<string | undefined>(s, "definingFeature");
      return `${f !== undefined && repo.has(f) ? repo.name(f) : "?"} = ${repo.get<string | undefined>(s, "value") ?? ""}`;
    };
    const lh = lineHeight(st);
    const kw = keywords(repo, e);
    const headerH = PAD + (kw.length + 1) * lh + PAD / 2;
    const texts = [label, ...kw, ...slots.map(slotText)];
    const box = grow(b, Math.max(...texts.map((t) => width(ctx, t, st, { bold: true }))) + PAD * 2, headerH + (slots.length ? slots.length * lh + PAD : 0));
    const nodes: SvgNode[] = [rect(box, st)];
    const ty = centredLines(nodes, box.x + box.w / 2, box.y + PAD, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: label, underline: true }], st);
    const regions: Region[] = e !== undefined ? [{ box: { x: box.x, y: ty - lh, w: box.w, h: lh }, view: v, element: e }] : [];
    if (slots.length) {
      let y = box.y + headerH;
      nodes.push(line(box.x, y, box.x + box.w, y, st));
      y += PAD / 2;
      for (const s of slots) {
        nodes.push(textNode(box.x + PAD, y, slotText(s), st));
        regions.push({ box: { x: box.x, y, w: box.w, h: lh }, view: v, element: s });
        y += lh;
      }
    }
    return { box, outline: "rect", nodes, regions };
  },

  subject: (ctx, v, b, st, e) => {
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const kw = keywords(ctx.repo, e).filter((k) => k !== "«component»");
    const nodes: SvgNode[] = [rect(b, st, { fill: "none" })];
    const y = centredLines(nodes, b.x + b.w / 2, b.y + PAD, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: name, bold: true }], st);
    return { box: b, outline: "rect", nodes, regions: e !== undefined ? [{ box: { x: b.x, y: y - lineHeight(st), w: b.w, h: lineHeight(st) }, view: v, element: e }] : [] };
  },

  port: (ctx, v, b, st, e) => {
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const lw = width(ctx, name, st);
    const label = { x: b.x + b.w + 3, y: b.y - lineHeight(st) + 2, w: lw + 4, h: lineHeight(st) };
    return {
      box: b,
      outline: "rect",
      nodes: [rect(b, st), ...(name ? [textNode(label.x, label.y, name, st, { size: st.font.size - 1 })] : [])],
      regions: e !== undefined ? [{ box: label, view: v, element: e }] : [],
      hit: { x: b.x, y: label.y, w: b.w + label.w + 3, h: b.h + label.h },
    };
  },

  part: (ctx, v, b, st, e) => {
    const { repo } = ctx;
    let label = e !== undefined ? repo.name(e) : "";
    if (e !== undefined) {
      const type = fmt.typeText(repo, e);
      if (type) label += `: ${type}`;
      const mult = fmt.formatMember(repo, e).match(/\[[^\]]*\]/)?.[0];
      if (mult) label += mult;
    }
    const box = grow(b, width(ctx, label, st) + PAD * 2, lineHeight(st) + PAD * 2);
    const composite = e === undefined || repo.get(e, "aggregation") === "composite";
    return {
      box,
      outline: "rect",
      nodes: [rect(box, st, composite ? {} : { "stroke-dasharray": "6 4" }), textNode(box.x + box.w / 2, box.y + PAD, label, st, { anchor: "middle" })],
      regions: e !== undefined ? [{ box: { x: box.x, y: box.y + PAD, w: box.w, h: lineHeight(st) }, view: v, element: e }] : [],
    };
  },

  node: (ctx, v, b, st, e) => {
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const kw = keywords(ctx.repo, e);
    const d = 10;
    const lh = lineHeight(st);
    const box = grow(b, Math.max(width(ctx, name, st, { bold: true }), ...kw.map((k) => width(ctx, k, st))) + PAD * 2 + d, (kw.length + 1) * lh + PAD * 2 + d);
    const { x, y, w, h } = box;
    const nodes: SvgNode[] = [
      polygon([[x, y + d], [x + d, y], [x + w, y], [x + w - d, y + d]], st),
      polygon([[x + w - d, y + d], [x + w, y], [x + w, y + h - d], [x + w - d, y + h]], st),
      rect({ x, y: y + d, w: w - d, h: h - d }, st),
    ];
    const ty = centredLines(nodes, x + (w - d) / 2, y + d + PAD, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: name, bold: true }], st);
    return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box: { x, y: ty - lh, w: w - d, h: lh }, view: v, element: e }] : [] };
  },

  collaboration: (ctx, v, b, st, e) => {
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const box = grow(b, width(ctx, name, st, { bold: true }) * 1.5 + PAD * 2, 60);
    const nodes: SvgNode[] = [
      el("ellipse", { cx: n(box.x + box.w / 2), cy: n(box.y + box.h / 2), rx: n(box.w / 2), ry: n(box.h / 2), fill: st.fill, stroke: st.line, "stroke-width": st.lineWidth, "stroke-dasharray": "6 4" }),
      textNode(box.x + box.w / 2, box.y + box.h * 0.18, name, st, { anchor: "middle", bold: true }),
      line(box.x + box.w * 0.1, box.y + box.h * 0.18 + lineHeight(st) + 2, box.x + box.w * 0.9, box.y + box.h * 0.18 + lineHeight(st) + 2, st, { "stroke-dasharray": "6 4" }),
    ];
    return { box, outline: "ellipse", nodes, regions: e !== undefined ? [{ box: { x: box.x, y: box.y + box.h * 0.18, w: box.w, h: lineHeight(st) }, view: v, element: e }] : [] };
  },

  collaborationuse: (ctx, v, b, st, e) => {
    const { repo } = ctx;
    let label = e !== undefined ? repo.name(e) : "";
    const type = e !== undefined ? repo.get<string | undefined>(e, "type") : undefined;
    if (type !== undefined && repo.has(type)) label += `: ${repo.name(type)}`;
    const box = grow(b, width(ctx, label, st) * 1.4 + PAD * 2, 44);
    return {
      box,
      outline: "ellipse",
      nodes: [
        el("ellipse", { cx: n(box.x + box.w / 2), cy: n(box.y + box.h / 2), rx: n(box.w / 2), ry: n(box.h / 2), fill: st.fill, stroke: st.line, "stroke-width": st.lineWidth, "stroke-dasharray": "6 4" }),
        textNode(box.x + box.w / 2, box.y + box.h / 2 - lineHeight(st) / 2, label, st, { anchor: "middle" }),
      ],
      regions: e !== undefined ? [{ box, view: v, element: e }] : [],
    };
  },

  actor: (ctx, v, b, st, e) => {
    const cx = b.x + b.w / 2;
    const r = Math.min(b.w * 0.3, b.h * 0.12);
    const top = b.y;
    const neck = top + r * 2;
    const hip = b.y + b.h * 0.62;
    const arms = neck + (hip - neck) * 0.3;
    const nodes: SvgNode[] = [
      circle(cx, top + r, r, st),
      el("path", {
        d: `M${n(cx)} ${n(neck)}V${n(hip)} M${n(b.x)} ${n(arms)}H${n(b.x + b.w)} M${n(cx)} ${n(hip)}L${n(b.x)} ${n(b.y + b.h)} M${n(cx)} ${n(hip)}L${n(b.x + b.w)} ${n(b.y + b.h)}`,
        fill: "none",
        stroke: st.line,
        "stroke-width": st.lineWidth,
      }),
    ];
    const kw = keywords(ctx.repo, e);
    const label = labelBelow(ctx, v, e, b, st, [...kw, e !== undefined ? ctx.repo.name(e) : ""].join(" "));
    return { box: b, outline: "rect", nodes: [...nodes, ...label.nodes], regions: label.region, hit: label.hit };
  },

  usecase: (ctx, v, b, st, e) => {
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const kw = keywords(ctx.repo, e);
    const lines = wrapped(ctx, name, Math.max(b.w * 0.75, 80), st);
    const textW = Math.max(0, ...lines.map((l) => width(ctx, l, st)), ...kw.map((k) => width(ctx, k, st)));
    const textH = (lines.length + kw.length) * lineHeight(st);
    const box = grow(b, textW / 0.72, textH / 0.65);
    const nodes: SvgNode[] = [el("ellipse", { cx: n(box.x + box.w / 2), cy: n(box.y + box.h / 2), rx: n(box.w / 2), ry: n(box.h / 2), fill: st.fill, stroke: st.line, "stroke-width": st.lineWidth })];
    centredLines(nodes, box.x + box.w / 2, box.y + (box.h - textH) / 2, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), ...lines.map((text) => ({ text }))], st);
    return { box, outline: "ellipse", nodes, regions: e !== undefined ? [{ box, view: v, element: e }] : [] };
  },

  action: (ctx, v, b, st, e) => actionFigure(ctx, v, b, st, e, "round"),
  "action.send": (ctx, v, b, st, e) => actionFigure(ctx, v, b, st, e, "send"),
  "action.accept": (ctx, v, b, st, e) => actionFigure(ctx, v, b, st, e, "accept"),

  initial: (_c, _v, b, st) => ({ box: b, outline: "ellipse", nodes: [circle(b.x + b.w / 2, b.y + b.h / 2, Math.min(b.w, b.h) / 2, st, st.line)], regions: [] }),
  final: (_c, _v, b, st) => {
    const r = Math.min(b.w, b.h) / 2;
    return { box: b, outline: "ellipse", nodes: [circle(b.x + b.w / 2, b.y + b.h / 2, r, st), circle(b.x + b.w / 2, b.y + b.h / 2, Math.max(2, r - 4), st, st.line, { stroke: "none" })], regions: [] };
  },
  flowfinal: (_c, _v, b, st) => {
    const r = Math.min(b.w, b.h) / 2;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const k = r * 0.7;
    return { box: b, outline: "ellipse", nodes: [circle(cx, cy, r, st), el("path", { d: `M${n(cx - k)} ${n(cy - k)}L${n(cx + k)} ${n(cy + k)}M${n(cx + k)} ${n(cy - k)}L${n(cx - k)} ${n(cy + k)}`, stroke: st.line, "stroke-width": st.lineWidth })], regions: [] };
  },
  decision: (_c, _v, b, st) => ({
    box: b,
    outline: "diamond",
    nodes: [polygon([[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]], st)],
    regions: [],
  }),
  bar: (_c, _v, b, st) => ({ box: b, outline: "rect", nodes: [rect(b, st, { fill: st.line })], regions: [] }),

  objectnode: (ctx, v, b, st, e) => {
    const { repo } = ctx;
    let label = e !== undefined ? repo.name(e) : "";
    if (e !== undefined) {
      const type = fmt.typeText(repo, e);
      if (type) label += `: ${type}`;
    }
    const kw = keywords(repo, e);
    const lh = lineHeight(st);
    const box = grow(b, Math.max(width(ctx, label, st), ...kw.map((k) => width(ctx, k, st))) + PAD * 2, (kw.length + 1) * lh + PAD * 2);
    const nodes: SvgNode[] = [rect(box, st)];
    const ty = centredLines(nodes, box.x + box.w / 2, box.y + (box.h - (kw.length + 1) * lh) / 2, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: label }], st);
    return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box: { x: box.x, y: ty - lh, w: box.w, h: lh }, view: v, element: e }] : [] };
  },

  partition: (ctx, v, b, st, e) => {
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const header = lineHeight(st) + PAD;
    return {
      box: b,
      outline: "rect",
      nodes: [rect(b, st, { fill: "none" }), line(b.x, b.y + header, b.x + b.w, b.y + header, st), textNode(b.x + b.w / 2, b.y + PAD / 2, name, st, { anchor: "middle", bold: true })],
      regions: e !== undefined ? [{ box: { x: b.x, y: b.y, w: b.w, h: header }, view: v, element: e }] : [],
    };
  },

  state: (ctx, v, b, st, e) => {
    const { repo } = ctx;
    const name = e !== undefined ? repo.name(e) : "";
    const lh = lineHeight(st);
    const activities = e !== undefined
      ? (["entry", "doActivity", "exit"] as const)
          .map((k) => [k === "doActivity" ? "do" : k, repo.get<string | undefined>(e, k)] as const)
          .filter(([, t]) => t)
          .map(([k, t]) => `${k} / ${t}`)
      : [];
    const composite = e !== undefined && repo.children(e, "region").some((r) => repo.children(r, "subvertex").length);
    const kw = keywords(repo, e);
    const headerH = PAD + (kw.length + 1) * lh;
    const wantW = Math.max(width(ctx, name, st, { bold: true }), ...activities.map((a) => width(ctx, a, st)), ...kw.map((k) => width(ctx, k, st))) + PAD * 2;
    const box = grow(b, wantW, headerH + (activities.length ? activities.length * lh + PAD : PAD) + (composite ? 30 : 0));
    const nodes: SvgNode[] = [rect(box, st, { rx: 12 })];
    const ty = centredLines(nodes, box.x + box.w / 2, box.y + PAD / 2 + 2, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: name, bold: true }], st);
    const regions: Region[] = e !== undefined ? [{ box: { x: box.x, y: ty - lh, w: box.w, h: lh }, view: v, element: e }] : [];
    if (activities.length || composite) {
      const sep = box.y + headerH + 2;
      nodes.push(line(box.x, sep, box.x + box.w, sep, st));
      activities.forEach((a, i) => nodes.push(textNode(box.x + PAD, sep + 3 + i * lh, a, st)));
    }
    return { box, outline: "rect", nodes, regions };
  },

  pseudostate: (ctx, v, b, st, e) => {
    const kind = e !== undefined ? (ctx.repo.get<string>(e, "kind") ?? "initial") : "initial";
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const r = Math.min(b.w, b.h) / 2;
    const name = e !== undefined ? ctx.repo.name(e) : "";
    const nodes: SvgNode[] = [];
    let outline: Outline = "ellipse";
    switch (kind) {
      case "initial":
        nodes.push(circle(cx, cy, r, st, st.line));
        break;
      case "junction":
        nodes.push(circle(cx, cy, r * 0.7, st, st.line));
        break;
      case "choice":
        outline = "diamond";
        nodes.push(polygon([[cx, b.y], [b.x + b.w, cy], [cx, b.y + b.h], [b.x, cy]], st));
        break;
      case "shallowHistory":
      case "deepHistory":
        nodes.push(circle(cx, cy, r, st), textNode(cx, cy - st.font.size * 0.55, kind === "deepHistory" ? "H*" : "H", st, { anchor: "middle", bold: true }));
        break;
      case "fork":
      case "join":
        outline = "rect";
        nodes.push(rect(b, st, { fill: st.line }));
        break;
      case "entryPoint":
        nodes.push(circle(cx, cy, r, st));
        break;
      case "exitPoint": {
        const k = r * 0.7;
        nodes.push(circle(cx, cy, r, st), el("path", { d: `M${n(cx - k)} ${n(cy - k)}L${n(cx + k)} ${n(cy + k)}M${n(cx + k)} ${n(cy - k)}L${n(cx - k)} ${n(cy + k)}`, stroke: st.line, "stroke-width": st.lineWidth }));
        break;
      }
      case "terminate":
        outline = "rect";
        nodes.push(el("path", { d: `M${n(b.x)} ${n(b.y)}L${n(b.x + b.w)} ${n(b.y + b.h)}M${n(b.x + b.w)} ${n(b.y)}L${n(b.x)} ${n(b.y + b.h)}`, stroke: st.line, "stroke-width": st.lineWidth * 1.5 }));
        break;
    }
    if (!name || kind === "fork" || kind === "join") return { box: b, outline, nodes, regions: [] };
    const label = labelBelow(ctx, v, e, b, st, name);
    return { box: b, outline, nodes: [...nodes, ...label.nodes], regions: label.region, hit: label.hit };
  },
};

function packageFigure(ctx: Ctx, v: string, b: Box, st: Style, e: string | undefined, model: boolean): ShapeOut {
  const name = e !== undefined ? ctx.repo.name(e) : "";
  const kw = keywords(ctx.repo, e).filter((k) => !(e !== undefined && ctx.repo.data(e).mc === "Package"));
  const lh = lineHeight(st);
  const tabW = Math.min(b.w * 0.6, Math.max(40, width(ctx, name, st, { bold: true }) * 0.5));
  const tabH = 16;
  const box = grow(b, Math.max(width(ctx, name, st, { bold: true }), ...kw.map((k) => width(ctx, k, st))) + PAD * 2, tabH + (kw.length + 1) * lh + PAD * 2);
  const nodes: SvgNode[] = [rect({ x: box.x, y: box.y, w: tabW, h: tabH }, st), rect({ x: box.x, y: box.y + tabH, w: box.w, h: box.h - tabH }, st)];
  const ty = centredLines(nodes, box.x + box.w / 2, box.y + tabH + PAD / 2, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), { text: name, bold: true }], st);
  if (model) nodes.push(icon("model", box.x + box.w - 20, box.y + tabH + 6, st));
  return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box: { x: box.x, y: ty - lh, w: box.w, h: lh }, view: v, element: e }] : [] };
}

function actionFigure(ctx: Ctx, v: string, b: Box, st: Style, e: string | undefined, kind: "round" | "send" | "accept"): ShapeOut {
  const { repo } = ctx;
  let name = e !== undefined ? repo.name(e) : "";
  if (e !== undefined && !name) {
    const target = repo.get<string | undefined>(e, "behavior") ?? repo.get<string | undefined>(e, "operation") ?? repo.get<string | undefined>(e, "signal");
    if (target !== undefined && repo.has(target)) name = repo.name(target);
    else name = repo.get<string | undefined>(e, "body") ?? repo.get<string | undefined>(e, "trigger") ?? "";
  }
  const kw = keywords(repo, e);
  const lines = wrapped(ctx, name, Math.max(b.w - PAD * 2 - (kind === "round" ? 0 : 15), 60), st);
  const lh = lineHeight(st);
  const textH = (lines.length + kw.length) * lh;
  const textW = Math.max(0, ...lines.map((l) => width(ctx, l, st)), ...kw.map((k) => width(ctx, k, st)));
  const box = grow(b, textW + PAD * 2 + (kind === "round" ? 0 : 15), textH + PAD * 2);
  const { x, y, w, h } = box;
  const nodes: SvgNode[] = [];
  if (kind === "round") nodes.push(rect(box, st, { rx: 10 }));
  else if (kind === "send") nodes.push(polygon([[x, y], [x + w - 15, y], [x + w, y + h / 2], [x + w - 15, y + h], [x, y + h]], st));
  else nodes.push(polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x + 15, y + h / 2]], st));
  const cx = kind === "accept" ? x + 7 + w / 2 : kind === "send" ? x + (w - 15) / 2 : x + w / 2;
  centredLines(nodes, cx, y + (h - textH) / 2, [...kw.map((k) => ({ text: k, size: st.font.size - 1 })), ...lines.map((text) => ({ text }))], st);
  if (e !== undefined && repo.data(e).mc === "CallBehaviorAction") {
    // The rake symbol of a call behaviour action.
    const rx = x + w - 18;
    const ry = y + h - 16;
    nodes.push(el("path", { d: `M${rx + 6} ${ry}v12 M${rx} ${ry + 12}v-6h12v6`, fill: "none", stroke: st.line, "stroke-width": 1 }));
  }
  return { box, outline: "rect", nodes, regions: e !== undefined ? [{ box, view: v, element: e }] : [] };
}

function timelineFigure(ctx: Ctx, v: string, b: Box, st: Style, e: string | undefined): ShapeOut {
  const { repo } = ctx;
  const states = diagrams.timelineStates(repo, v);
  const { labelWidth, headerHeight } = diagrams.TIMELINE;
  const nodes: SvgNode[] = [rect(b, st)];
  const label = e !== undefined ? sequence.lifelineLabel(repo, e) : "";
  nodes.push(line(b.x + labelWidth, b.y, b.x + labelWidth, b.y + b.h, st));
  nodes.push(textNode(b.x + PAD, b.y + 4, label, st, { bold: true }));
  const rowH = (b.h - headerHeight) / states.length;
  states.forEach((s, i) => {
    const y = b.y + headerHeight + rowH * (i + 0.5);
    nodes.push(textNode(b.x + labelWidth - PAD, y - st.font.size * 0.6, s, st, { anchor: "end", color: ctx.theme.muted }));
    nodes.push(line(b.x + labelWidth, y, b.x + b.w, y, st, { stroke: ctx.theme.muted, "stroke-width": 0.5, "stroke-dasharray": "2 4" }));
  });
  // Time ticks every 50 units.
  for (let t = 0; labelWidth + t <= b.w; t += 50) {
    const x = b.x + labelWidth + t;
    nodes.push(line(x, b.y + b.h, x, b.y + b.h - 5, st));
    if (t % 100 === 0) nodes.push(textNode(x, b.y + b.h + 2, String(t), st, { anchor: "middle", size: st.font.size - 2, color: ctx.theme.muted }));
  }
  // The state line: steps through the state invariants on this lifeline, by time.
  if (e !== undefined) {
    const changes = repo
      .referrers(e)
      .filter((r) => r.key === "covered" && repo.data(r.id).mc === "StateInvariant")
      .map((r) => ({ time: repo.get<number>(r.id, "time") ?? 0, state: repo.get<string>(r.id, "invariant") ?? "" }))
      .sort((p, q) => p.time - q.time);
    if (changes.length) {
      const pts: Point[] = [];
      changes.forEach((c, i) => {
        const [x, y] = diagrams.timelinePosition(repo, v, c.time, c.state);
        if (i) pts.push([x, pts[pts.length - 1]![1]]);
        pts.push([x, y]);
      });
      pts.push([b.x + b.w, pts[pts.length - 1]![1]]);
      nodes.push(el("path", { d: polylinePath(pts), fill: "none", stroke: ctx.theme.accent, "stroke-width": 2 }));
    }
  }
  return { box: b, outline: "rect", nodes, regions: e !== undefined ? [{ box: { x: b.x, y: b.y, w: labelWidth, h: headerHeight }, view: v, element: e }] : [] };
}

export function drawShape(ctx: Ctx, view: string, notationName: string, b: Box, st: Style, element: string | undefined): ShapeOut {
  const figure = FIGURES[notationName] ?? FIGURES["class.box"]!;
  return figure(ctx, view, b, st, element);
}

export const KNOWN_NOTATIONS = Object.keys(FIGURES);
