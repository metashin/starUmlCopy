/**
 * Rendering a whole diagram: figures (containers behind their contents),
 * then lines between the drawn figures. Returns the SVG scene and the layout
 * the canvas uses for hit-testing, selection handles and containment.
 */
import { arrange, diagramKind, kinds, type Repository } from "@freemodeler/core";
import { drawEdge } from "./edges.ts";
import { type Box, type Outline, type Point, centre, clip, union } from "./geometry.ts";
import { approxMeasure, type Measure } from "./measure.ts";
import { el, g, toSvg, type SvgNode } from "./scene.ts";
import { type Activation, type Ctx, drawShape, type Region, type Style } from "./shapes.ts";
import { LIGHT, type RenderTheme } from "./theme.ts";

export interface ShapeGeom {
  box: Box;
  hit: Box;
  outline: Outline;
  notation: string;
  element?: string;
}

export interface EdgeGeom {
  points: Point[];
  source: string;
  target: string;
  element?: string;
}

export interface DiagramLayout {
  shapes: Map<string, ShapeGeom>;
  edges: Map<string, EdgeGeom>;
  /** Drawing order of shapes (back to front). */
  order: string[];
  regions: Region[];
  bounds: Box;
}

export interface RenderOptions {
  theme?: RenderTheme;
  measure?: Measure;
  /** Drag preview: views moved by (dx, dy) without changing the model. */
  offsets?: ReadonlyMap<string, readonly [number, number]>;
  /** Resize preview: new boxes of views. */
  boxes?: ReadonlyMap<string, Box>;
  /** Bend point preview of lines. */
  edgePoints?: ReadonlyMap<string, Point[]>;
  /** Operand height preview of combined fragments (all operands, top to bottom). */
  operandHeights?: ReadonlyMap<string, readonly number[]>;
}

export interface Rendered {
  node: SvgNode;
  layout: DiagramLayout;
}

function styleFor(repo: Repository, view: string, theme: RenderTheme): Style {
  const s = arrange.styleOf(repo, view);
  return {
    fill: s.fill ?? theme.fill,
    line: s.line ?? theme.line,
    text: s.text ?? theme.text,
    lineWidth: s.lineWidth ?? 1.2,
    font: {
      size: s.fontSize ?? theme.fontSize,
      family: s.fontFamily ?? theme.fontFamily,
      bold: s.bold,
      italic: s.italic,
    },
  };
}

const MESSAGE = (repo: Repository, e: string | undefined) => e !== undefined && repo.has(e) && repo.data(e).mc === "Message";

/** Execution specifications: from a synchronous call to the matching reply (or a short bar). */
function activations(repo: Repository, views: readonly string[], offsets?: RenderOptions["offsets"]): Map<string, Activation[]> {
  const out = new Map<string, Activation[]>();
  const messages = views
    .filter((v) => repo.data(v).mc === "Edge" && MESSAGE(repo, repo.get<string | undefined>(v, "element")))
    .map((v) => ({
      view: v,
      message: repo.get<string>(v, "element"),
      from: repo.get<string>(v, "source"),
      to: repo.get<string>(v, "target"),
      y: (repo.get<number[][] | undefined>(v, "points")?.[0]?.[1] ?? 0) + (offsets?.get(v)?.[1] ?? 0),
    }))
    .sort((a, b) => a.y - b.y);
  for (const m of messages) {
    if (repo.get(m.message, "messageSort") !== "synchCall") continue;
    const reply = messages.find((r) => r.y > m.y && r.from === m.to && r.to === m.from && repo.get(r.message, "messageSort") === "reply");
    const y1 = m.y;
    const y2 = reply ? reply.y : m.from === m.to ? m.y + 30 : m.y + 30;
    const list = out.get(m.to) ?? [];
    const depth = list.filter((a) => a.y1 <= y1 && a.y2 >= y1).length + (m.from === m.to ? 1 : 0);
    list.push({ y1: m.from === m.to ? y1 + 20 : y1, y2: Math.max(y2, y1 + 20), depth });
    out.set(m.to, list);
  }
  return out;
}

export function renderDiagram(repo: Repository, diagram: string, options: RenderOptions = {}): Rendered {
  const theme = options.theme ?? LIGHT;
  const measure = options.measure ?? approxMeasure;
  const kind = diagramKind(repo, diagram);
  const views = repo.children(diagram, "views");
  const ctx: Ctx = { repo, theme, measure, kind, activations: activations(repo, views, options.offsets), ...(options.operandHeights ? { operandHeights: options.operandHeights } : {}) };

  const shapes = views.filter((v) => repo.data(v).mc === "Shape");
  const boxOf = (v: string): Box => {
    const override = options.boxes?.get(v);
    if (override) return override;
    const b = arrange.boxOf(repo, v);
    const off = options.offsets?.get(v);
    return off ? { ...b, x: b.x + off[0], y: b.y + off[1] } : b;
  };
  const area = (v: string) => repo.get<number>(v, "w") * repo.get<number>(v, "h");
  const isContainer = (v: string) => kinds.CONTAINER_NOTATIONS.has(repo.get<string>(v, "notation") ?? "");
  const order = [...shapes.filter(isContainer).sort((a, b) => area(b) - area(a)), ...shapes.filter((v) => !isContainer(v))];

  const layout: DiagramLayout = { shapes: new Map(), edges: new Map(), order, regions: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
  const shapeNodes: SvgNode[] = [];
  for (const view of order) {
    const element = repo.get<string | undefined>(view, "element");
    const notation = repo.get<string>(view, "notation") ?? "class.box";
    const st = styleFor(repo, view, theme);
    const out = drawShape(ctx, view, notation, boxOf(view), st, element !== undefined && repo.has(element) ? element : undefined);
    layout.shapes.set(view, { box: out.box, hit: out.hit ?? out.box, outline: out.outline, notation, ...(element !== undefined ? { element } : {}) });
    layout.regions.push(...out.regions);
    shapeNodes.push(g({ "data-view": view }, out.nodes));
  }

  const edgeNodes: SvgNode[] = [];
  for (const view of views) {
    if (repo.data(view).mc !== "Edge") continue;
    const source = repo.get<string>(view, "source");
    const target = repo.get<string>(view, "target");
    const sg = layout.shapes.get(source);
    const tg = layout.shapes.get(target);
    if (!sg || !tg) continue;
    const element = repo.get<string | undefined>(view, "element");
    const points = edgePoints(repo, view, element, sg, tg, options);
    const st = styleFor(repo, view, theme);
    const ends = element !== undefined && repo.has(element) && repo.isKindOf(element, "Association") ? repo.children(element, "ownedEnd").map((e) => repo.get<string | undefined>(e, "type")) : [];
    const reversed = ends.length === 2 && sg.element === ends[1] && tg.element === ends[0] && ends[0] !== ends[1];
    const out = drawEdge(
      ctx,
      {
        view,
        ...(element !== undefined ? { element } : {}),
        points,
        curved: repo.get(view, "routing") === "curved",
        sourceNotation: sg.notation,
        targetNotation: tg.notation,
        targetBall: tg.notation === "interface.ball" ? Math.min(tg.box.w, tg.box.h) / 2 : undefined,
        reversed,
        ...(sg.element !== undefined ? { sourceLifeline: sg.element } : {}),
      },
      st,
    );
    layout.edges.set(view, { points, source, target, ...(element !== undefined ? { element } : {}) });
    layout.regions.push(...out.regions);
    edgeNodes.push(g({ "data-view": view }, out.nodes));
  }

  const boxes = [...layout.shapes.values()].map((s) => s.hit);
  for (const e of layout.edges.values()) {
    const xs = e.points.map((p) => p[0]);
    const ys = e.points.map((p) => p[1]);
    boxes.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
  }
  for (const r of layout.regions) boxes.push(r.box);
  layout.bounds = union(boxes) ?? { x: 0, y: 0, w: 0, h: 0 };
  return { node: g({ class: "fm-diagram" }, [g({ class: "fm-shapes" }, shapeNodes), g({ class: "fm-edges" }, edgeNodes)]), layout };
}

/** The drawn polyline of a line: stored bend points, ends clipped at the figures' outlines. */
function edgePoints(repo: Repository, view: string, element: string | undefined, sg: ShapeGeom, tg: ShapeGeom, options: RenderOptions): Point[] {
  const preview = options.edgePoints?.get(view);
  const stored = (preview ?? repo.get<number[][] | undefined>(view, "points") ?? []).map(([x, y]) => [x!, y!] as Point);
  const source = repo.get<string>(view, "source");
  const target = repo.get<string>(view, "target");
  const off = options.offsets?.get(view) ?? (options.offsets?.get(source) && options.offsets?.get(target) ? options.offsets.get(source) : undefined);
  const moved = off && !preview ? stored.map(([x, y]) => [x + off[0], y + off[1]] as Point) : stored;

  if (MESSAGE(repo, element)) {
    const y = moved[0]?.[1] ?? sg.box.y + sg.box.h + 40;
    const sx = centre(sg.box)[0];
    const tx = centre(tg.box)[0];
    if (source === target) {
      const h = moved.length === 4 ? moved[2]![1] - moved[0]![1] : 20;
      return [[sx, y], [sx + 40, y], [sx + 40, y + h], [sx + 5, y + h]];
    }
    const dir = tx > sx ? 1 : -1;
    return [[sx, y], [tx - dir * 5, y]];
  }

  let waypoints = moved.length > 2 ? moved.slice(1, -1) : [];
  if (source === target && !waypoints.length) {
    const b = sg.box;
    waypoints = [
      [b.x + b.w - 20, b.y - 25],
      [b.x + b.w + 25, b.y - 25],
      [b.x + b.w + 25, b.y + 20],
    ];
  } else if (!waypoints.length && repo.get(view, "routing") === "orthogonal") {
    const [sx, sy] = centre(sg.box);
    const [tx, ty] = centre(tg.box);
    const overlapX = Math.min(sg.box.x + sg.box.w, tg.box.x + tg.box.w) - Math.max(sg.box.x, tg.box.x);
    const overlapY = Math.min(sg.box.y + sg.box.h, tg.box.y + tg.box.h) - Math.max(sg.box.y, tg.box.y);
    if (overlapX > 10) {
      const x = Math.max(sg.box.x, tg.box.x) + overlapX / 2;
      const down = ty > sy;
      return [[x, down ? sg.box.y + sg.box.h : sg.box.y], [x, down ? tg.box.y : tg.box.y + tg.box.h]];
    }
    if (overlapY > 10) {
      const y = Math.max(sg.box.y, tg.box.y) + overlapY / 2;
      return [[tx > sx ? sg.box.x + sg.box.w : sg.box.x, y], [tx > sx ? tg.box.x : tg.box.x + tg.box.w, y]];
    }
    waypoints = Math.abs(tx - sx) >= Math.abs(ty - sy) ? [[(sx + tx) / 2, sy], [(sx + tx) / 2, ty]] : [[sx, (sy + ty) / 2], [tx, (sy + ty) / 2]];
  }
  const start = clip(sg.box, sg.outline, waypoints[0] ?? centre(tg.box));
  const end = clip(tg.box, tg.outline, waypoints[waypoints.length - 1] ?? centre(sg.box));
  return [start, ...waypoints, end];
}

// ---------------------------------------------------------------- export

export interface ExportOptions extends RenderOptions {
  padding?: number;
  /** Background colour; the theme's canvas colour by default. "none" for transparent. */
  background?: string;
  scale?: number;
}

/** A standalone SVG document of a diagram (FR-PRJ-07). */
export function diagramSvg(repo: Repository, diagram: string, options: ExportOptions = {}): { svg: string; width: number; height: number } {
  const theme = options.theme ?? LIGHT;
  const { node, layout } = renderDiagram(repo, diagram, options);
  const pad = options.padding ?? 20;
  const scale = options.scale ?? 1;
  const b = layout.bounds;
  const vx = Math.floor(b.x - pad);
  const vy = Math.floor(b.y - pad);
  const vw = Math.ceil(b.w + pad * 2);
  const vh = Math.ceil(b.h + pad * 2);
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));
  const background = options.background ?? theme.canvas;
  const doc = el("svg", { xmlns: "http://www.w3.org/2000/svg", width, height, viewBox: `${vx} ${vy} ${vw} ${vh}` }, [
    { tag: "title", text: repo.name(diagram) || "diagram" },
    ...(background !== "none" ? [el("rect", { x: vx, y: vy, width: vw, height: vh, fill: background })] : []),
    node,
  ]);
  return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${toSvg(doc)}`, width, height };
}
