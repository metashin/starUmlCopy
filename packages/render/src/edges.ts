/**
 * Lines of UML notation: relationships, flows, transitions, messages and
 * note links, with their arrowheads and labels.
 */
import { elements, formatMultiplicity, sequence, type Repository } from "@freemodeler/core";
import type { Box, Point } from "./geometry.ts";
import { along } from "./geometry.ts";
import { el, fmt as n, polylinePath, type SvgNode } from "./scene.ts";
import type { Ctx, Region, Style } from "./shapes.ts";

export type Head = "none" | "open" | "triangle" | "filledTriangle" | "diamond" | "filledDiamond" | "cross" | "socket";

interface EdgeLook {
  dashed: boolean;
  sourceHead: Head;
  targetHead: Head;
  label: string[];
}

const KEYWORD_OF: Array<[string, string]> = [
  ["Usage", "use"],
  ["Include", "include"],
  ["Extend", "extend"],
  ["PackageMerge", "merge"],
  ["Deployment", "deploy"],
  ["Manifestation", "manifest"],
];

function look(ctx: Ctx, element: string | undefined, targetNotation: string): EdgeLook {
  const { repo } = ctx;
  const plain: EdgeLook = { dashed: false, sourceHead: "none", targetHead: "none", label: [] };
  if (element === undefined || !repo.has(element)) return { ...plain, dashed: true };
  const mc = repo.data(element).mc;
  const name = repo.name(element);
  const applied = elements.stereotypeNames(repo, element).map((s) => `«${s}»`);
  const ball = targetNotation === "interface.ball";
  const withName = (...extra: string[]) => [...extra, ...applied, ...(name ? [name] : [])];
  if (mc === "Generalization") return { ...plain, targetHead: "triangle", label: applied };
  if (mc === "InterfaceRealization") return ball ? { ...plain, label: applied } : { ...plain, dashed: true, targetHead: "triangle", label: applied };
  if (mc === "Realization" || mc === "ComponentRealization") return { ...plain, dashed: true, targetHead: "triangle", label: withName() };
  if (mc === "Usage" && ball) return { ...plain, targetHead: "socket", label: applied };
  if (mc === "PackageImport") return { ...plain, dashed: true, targetHead: "open", label: [repo.get(element, "visibility") === "private" ? "«access»" : "«import»", ...applied] };
  for (const [kind, word] of KEYWORD_OF) if (repo.isKindOf(element, kind)) return { ...plain, dashed: true, targetHead: "open", label: withName(`«${word}»`) };
  if (repo.isKindOf(element, "Dependency")) return { ...plain, dashed: true, targetHead: "open", label: withName(mc === "Abstraction" ? "«abstraction»" : "") .filter(Boolean) };
  if (mc === "Extension") return { ...plain, targetHead: "filledTriangle", label: withName(repo.get(element, "isRequired") ? "{required}" : "").filter(Boolean) };
  if (mc === "Link") return { ...plain, label: withName() };
  if (mc === "Connector") return repo.get(element, "kind") === "delegation" ? { ...plain, targetHead: "open", label: withName("«delegate»") } : { ...plain, label: withName() };
  if (mc === "ControlFlow" || mc === "ObjectFlow") {
    const guard = repo.get<string | undefined>(element, "guard");
    const weight = repo.get<string | undefined>(element, "weight");
    return { ...plain, targetHead: "open", label: [...applied, ...(name ? [name] : []), ...(guard ? [`[${guard}]`] : []), ...(weight ? [`{weight=${weight}}`] : [])] };
  }
  if (mc === "Transition") {
    const text = elements.transitionText(repo, element);
    return { ...plain, targetHead: "open", label: [...applied, ...(text ? [text] : [])] };
  }
  if (mc === "Message") {
    const sort = repo.get<string>(element, "messageSort");
    const text = sequence.messageText(repo, element);
    const label = [...applied, ...(sort === "createMessage" ? ["«create»"] : []), ...(text ? [text] : [])];
    if (sort === "synchCall") return { ...plain, targetHead: "filledTriangle", label };
    if (sort === "reply") return { ...plain, dashed: true, targetHead: "open", label };
    if (sort === "createMessage") return { ...plain, dashed: true, targetHead: "open", label };
    if (sort === "deleteMessage") return { ...plain, targetHead: "open", label };
    return { ...plain, targetHead: "open", label };
  }
  return { ...plain, label: withName() };
}

// ---------------------------------------------------------------- pieces

function head(kind: Head, tip: Point, from: Point, st: Style, background: string, ballRadius = 0): SvgNode | undefined {
  if (kind === "none") return undefined;
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const at = (back: number, side: number): Point => [
    tip[0] - back * Math.cos(angle) - side * Math.sin(angle),
    tip[1] - back * Math.sin(angle) + side * Math.cos(angle),
  ];
  const pts = (list: Point[]) => list.map(([x, y]) => `${n(x)},${n(y)}`).join(" ");
  const stroke = { stroke: st.line, "stroke-width": st.lineWidth };
  switch (kind) {
    case "open": {
      const [a, b] = [at(11, 6), at(11, -6)];
      return el("path", { d: `M${n(a[0])} ${n(a[1])}L${n(tip[0])} ${n(tip[1])}L${n(b[0])} ${n(b[1])}`, fill: "none", ...stroke });
    }
    case "triangle":
    case "filledTriangle":
      return el("polygon", { points: pts([tip, at(14, 8), at(14, -8)]), fill: kind === "triangle" ? background : st.line, ...stroke });
    case "diamond":
    case "filledDiamond":
      return el("polygon", { points: pts([tip, at(9, 6), at(18, 0), at(9, -6)]), fill: kind === "diamond" ? background : st.line, ...stroke });
    case "cross": {
      const [a, b, c, d] = [at(4, 6), at(16, -6), at(4, -6), at(16, 6)];
      return el("path", { d: `M${n(a[0])} ${n(a[1])}L${n(b[0])} ${n(b[1])}M${n(c[0])} ${n(c[1])}L${n(d[0])} ${n(d[1])}`, ...stroke });
    }
    case "socket": {
      // Half circle around the provided interface's ball, open towards it.
      const r = ballRadius + 5;
      const [cx, cy] = [tip[0] + Math.cos(angle) * ballRadius, tip[1] + Math.sin(angle) * ballRadius];
      const start: Point = [cx - r * Math.cos(angle) - r * Math.sin(angle), cy - r * Math.sin(angle) + r * Math.cos(angle)];
      const end: Point = [cx - r * Math.cos(angle) + r * Math.sin(angle), cy - r * Math.sin(angle) - r * Math.cos(angle)];
      return el("path", { d: `M${n(start[0])} ${n(start[1])}A${n(r)} ${n(r)} 0 0 1 ${n(end[0])} ${n(end[1])}`, fill: "none", ...stroke });
    }
  }
}

function labelNode(text: string, x: number, y: number, st: Style, background: string, anchor: "start" | "middle" | "end" = "middle"): SvgNode {
  return {
    tag: "text",
    attrs: {
      x: n(x),
      y: n(y),
      "font-family": st.font.family,
      "font-size": st.font.size,
      "text-anchor": anchor === "start" ? undefined : anchor,
      fill: st.text,
      stroke: background,
      "stroke-width": 3,
      "paint-order": "stroke",
      "stroke-linejoin": "round",
    },
    text,
  };
}

function textBox(ctx: Ctx, text: string, x: number, y: number, st: Style, anchor: "start" | "middle" | "end"): Box {
  const w = ctx.measure(text, st.font) + 4;
  const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  return { x: left, y: y - st.font.size, w, h: st.font.size * 1.4 };
}

/** Smooth path through the points (Catmull-Rom as cubic Béziers). */
function curvePath(points: readonly Point[]): string {
  if (points.length < 3) {
    const [a, b] = [points[0]!, points[points.length - 1]!];
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    return `M${n(a[0])} ${n(a[1])}Q${n(mx - dy * 0.2)} ${n(my + dx * 0.2)} ${n(b[0])} ${n(b[1])}`;
  }
  let d = `M${n(points[0]![0])} ${n(points[0]![1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    const c1: Point = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Point = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(p2[0])} ${n(p2[1])}`;
  }
  return d;
}

// ---------------------------------------------------------------- edges

export interface EdgeInput {
  view: string;
  element?: string;
  points: Point[];
  curved: boolean;
  sourceNotation: string;
  targetNotation: string;
  /** Radius of an interface ball at the target, for sockets. */
  targetBall?: number;
  /** The line runs from the model's second end to its first (e.g. an association drawn backwards). */
  reversed: boolean;
  /** Communication diagrams: the lifeline at the source end of the line. */
  sourceLifeline?: string;
}

export function drawEdge(ctx: Ctx, input: EdgeInput, st: Style): { nodes: SvgNode[]; regions: Region[] } {
  const { repo, theme } = ctx;
  const { view, element, points } = input;
  const background = theme.canvas;
  const lk = look(ctx, element, input.targetNotation);
  const nodes: SvgNode[] = [];
  const regions: Region[] = [];
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const isAssociation = element !== undefined && repo.has(element) && repo.isKindOf(element, "Association");

  let sourceHead: Head = lk.sourceHead;
  let targetHead: Head = lk.targetHead;
  if (isAssociation) [sourceHead, targetHead] = associationHeads(repo, element!, input.reversed);
  const isDelete = element !== undefined && repo.has(element) && repo.data(element).mc === "Message" && repo.get(element, "messageSort") === "deleteMessage";

  nodes.push(
    el("path", {
      d: input.curved ? curvePath(points) : polylinePath(points),
      fill: "none",
      stroke: st.line,
      "stroke-width": st.lineWidth,
      "stroke-dasharray": lk.dashed ? "6 4" : undefined,
      "stroke-linejoin": "round",
    }),
  );
  const s = head(sourceHead, first, points[1] ?? last, st, background);
  const t = head(targetHead, last, points[points.length - 2] ?? first, st, background, input.targetBall);
  if (s) nodes.push(s);
  if (t) nodes.push(t);
  if (isDelete) {
    // Destruction occurrence: an X at the end of the target lifeline's message.
    nodes.push(el("path", { d: `M${n(last[0] - 8)} ${n(last[1] - 8)}l16 16m0 -16l-16 16`, stroke: st.line, "stroke-width": 2 }));
  }

  // Labels.
  const isMessage = element !== undefined && repo.has(element) && repo.data(element).mc === "Message";
  const self = points.length === 4 && isMessage && Math.abs(first[0] - last[0]) < 1;
  const mid = self ? { at: [points[1]![0] + 4, (points[1]![1] + points[2]![1]) / 2] as Point, angle: 0 } : along(points, 0.5);
  const horizontal = Math.abs(Math.cos(mid.angle)) > 0.7;
  const labelLines = lk.label.filter(Boolean);
  if (labelLines.length) {
    const lh = st.font.size * 1.3;
    const anchor: "start" | "middle" = self || !horizontal ? "start" : "middle";
    const x = mid.at[0] + (anchor === "start" && !self ? 8 : 0);
    let y = isMessage && !self ? mid.at[1] - 6 - (labelLines.length - 1) * lh : mid.at[1] - (horizontal ? 6 + (labelLines.length - 1) * lh : 0);
    for (const text of labelLines) {
      nodes.push(labelNode(text, x, y, st, background, anchor));
      if (element !== undefined) regions.push({ box: textBox(ctx, text, x, y, st, anchor), view, element });
      y += lh;
    }
  } else if (element !== undefined && repo.has(element) && (isMessage || repo.isKindOf(element, "ActivityEdge") || repo.isKindOf(element, "Transition") || isAssociation)) {
    // An empty label still needs a place to click for editing.
    regions.push({ box: { x: mid.at[0] - 20, y: mid.at[1] - 16, w: 40, h: 14 }, view, element });
  }
  if (isAssociation) endLabels(ctx, element!, input, st, background, nodes, regions);
  if (element !== undefined && repo.has(element) && repo.data(element).mc === "Connector" && ctx.kind === "communication") {
    communicationMessages(ctx, element, input, st, background, nodes, regions);
  }
  return { nodes, regions };
}

/** Heads at the drawn [source, target] ends of an association. */
function associationHeads(repo: Repository, association: string, reversed: boolean): [Head, Head] {
  const ends = repo.children(association, "ownedEnd");
  const drawn = reversed ? [...ends].reverse() : ends;
  const heads: Head[] = ["none", "none"];
  const navigable = drawn.map((e) => repo.get(e, "navigability") === "navigable");
  drawn.forEach((end, i) => {
    if (navigable[i] && !navigable[1 - i]) heads[i] = "open";
    const aggregation = repo.get<string>(end, "aggregation");
    // UML 2.5.1: the diamond is drawn at the opposite end, the whole.
    if (aggregation === "shared") heads[1 - i] = "diamond";
    if (aggregation === "composite") heads[1 - i] = "filledDiamond";
  });
  return [heads[0]!, heads[1]!];
}

function endLabels(ctx: Ctx, association: string, input: EdgeInput, st: Style, background: string, nodes: SvgNode[], regions: Region[]): void {
  const { repo } = ctx;
  const ends = repo.children(association, "ownedEnd");
  const drawn = input.reversed ? [...ends].reverse() : ends;
  const pts = input.points;
  drawn.forEach((end, i) => {
    const tip = i === 0 ? pts[0]! : pts[pts.length - 1]!;
    const next = i === 0 ? pts[1]! : pts[pts.length - 2]!;
    const angle = Math.atan2(next[1] - tip[1], next[0] - tip[0]);
    const base: Point = [tip[0] + Math.cos(angle) * 22, tip[1] + Math.sin(angle) * 22];
    const side = (k: number): Point => [base[0] - Math.sin(angle) * k, base[1] + Math.cos(angle) * k];
    const name = repo.name(end);
    const mult = formatMultiplicity(repo.get<number | undefined>(end, "lower"), repo.get<number | undefined>(end, "upper")) ?? "";
    const applied = elements.stereotypeNames(repo, end).map((s) => `«${s}»`).join(" ");
    const nameText = [applied, name].filter(Boolean).join(" ");
    const [nx, ny] = side(-12);
    const [mx, my] = side(16);
    if (nameText) nodes.push(labelNode(nameText, nx, ny, st, background));
    regions.push({ box: textBox(ctx, nameText || "    ", nx, ny, st, "middle"), view: input.view, element: end });
    if (mult) nodes.push(labelNode(mult, mx, my, st, background));
  });
}

function communicationMessages(ctx: Ctx, connector: string, input: EdgeInput, st: Style, background: string, nodes: SvgNode[], regions: Region[]): void {
  const { repo } = ctx;
  const messages = repo.referrers(connector).filter((r) => r.key === "connector" && repo.data(r.id).mc === "Message").map((r) => r.id);
  if (!messages.length) return;
  const interaction = repo.owner(messages[0]!)!;
  const numbers = sequence.messageNumbers(repo, interaction);
  messages.sort((a, b) => (numbers.get(a) ?? 0) - (numbers.get(b) ?? 0));
  const mid = along(input.points, 0.5);
  const sourceLifeline = input.sourceLifeline;
  const lh = st.font.size * 1.4;
  const normal: Point = [-Math.sin(mid.angle), Math.cos(mid.angle)];
  messages.forEach((m, i) => {
    const forward = repo.get(m, "sender") === sourceLifeline;
    const offset = 14 + i * lh;
    const base: Point = [mid.at[0] + normal[0] * offset, mid.at[1] + normal[1] * offset];
    const dir = forward ? 1 : -1;
    const a: Point = [base[0] - Math.cos(mid.angle) * 10 * dir, base[1] - Math.sin(mid.angle) * 10 * dir];
    const b: Point = [base[0] + Math.cos(mid.angle) * 10 * dir, base[1] + Math.sin(mid.angle) * 10 * dir];
    nodes.push(el("path", { d: polylinePath([a, b]), stroke: st.line, "stroke-width": st.lineWidth }));
    const h = head("open", b, a, st, background);
    if (h) nodes.push(h);
    const text = `${numbers.get(m) ?? "?"}: ${sequence.messageText(repo, m)}`;
    const tx = Math.max(a[0], b[0]) + 6;
    const ty = base[1] + st.font.size * 0.35;
    nodes.push(labelNode(text, tx, ty, st, background, "start"));
    regions.push({ box: textBox(ctx, text, tx, ty, st, "start"), view: input.view, element: m });
  });
}

