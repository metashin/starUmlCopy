/**
 * Moving, resizing, aligning and formatting figures (FR-EDT-03, 06, 07, 08, 18).
 * Changing functions must run inside CommandManager.run().
 */
import type { Repository } from "../model/repository.ts";
import { CONTAINER_NOTATIONS, MIN_SIZE, diagramKind } from "./kinds.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boxOf(repo: Repository, shape: string): Box {
  return {
    x: repo.get<number>(shape, "x") ?? 0,
    y: repo.get<number>(shape, "y") ?? 0,
    w: repo.get<number>(shape, "w") ?? 0,
    h: repo.get<number>(shape, "h") ?? 0,
  };
}

export const contains = (outer: Box, inner: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export const isShape = (repo: Repository, view: string): boolean => repo.has(view) && repo.data(view).mc === "Shape";
export const isEdge = (repo: Repository, view: string): boolean => repo.has(view) && repo.data(view).mc === "Edge";

/** Shapes lying inside a container figure (they move with it). */
export function containedShapes(repo: Repository, container: string): string[] {
  const notation = repo.get<string | undefined>(container, "notation") ?? "";
  if (!CONTAINER_NOTATIONS.has(notation) && notation !== "lifeline" && notation !== "timeline") return [];
  const outer = boxOf(repo, container);
  const diagram = repo.owner(container)!;
  return repo
    .children(diagram, "views")
    .filter((v) => v !== container && isShape(repo, v) && contains(outer, boxOf(repo, v)) && boxOf(repo, v).w * boxOf(repo, v).h < outer.w * outer.h);
}

/** Snap a coordinate to the grid. */
export const snap = (value: number, grid: number): number => (grid > 0 ? Math.round(value / grid) * grid : Math.round(value));

/**
 * Lifeline heads stay at the top of a sequence diagram: they only move sideways.
 * Every other figure (notes, fragments, ...) moves freely.
 */
export function movesSidewaysOnly(repo: Repository, shape: string): boolean {
  if (repo.get<string | undefined>(shape, "notation") !== "lifeline") return false;
  const diagram = repo.owner(shape);
  return diagram !== undefined && diagramKind(repo, diagram) === "sequence";
}

/**
 * Move shapes (with the shapes inside them) and the bend points of lines whose
 * both ends move. Selected lines move their bend points.
 */
export function moveViews(repo: Repository, views: readonly string[], dx: number, dy: number): string[] {
  const shapes = new Set<string>();
  for (const v of views) {
    if (!isShape(repo, v)) continue;
    shapes.add(v);
    for (const inner of containedShapes(repo, v)) shapes.add(inner);
  }
  const sideways = new Set([...shapes].filter((s) => movesSidewaysOnly(repo, s)));
  for (const s of shapes) {
    repo.set(s, "x", Math.round(repo.get<number>(s, "x") + dx));
    if (!sideways.has(s)) repo.set(s, "y", Math.round(repo.get<number>(s, "y") + dy));
  }
  const diagrams = new Set([...shapes].map((s) => repo.owner(s)!));
  for (const v of views) if (isEdge(repo, v)) diagrams.add(repo.owner(v)!);
  const selectedEdges = new Set(views.filter((v) => isEdge(repo, v)));
  for (const diagram of diagrams) {
    for (const e of repo.children(diagram, "views")) {
      if (!isEdge(repo, e)) continue;
      const source = repo.get<string>(e, "source");
      const target = repo.get<string>(e, "target");
      const both = shapes.has(source) && shapes.has(target);
      if (!both && !selectedEdges.has(e)) continue;
      const ey = sideways.has(source) || sideways.has(target) ? 0 : dy;
      const points = repo.get<number[][] | undefined>(e, "points");
      if (points?.length) repo.set(e, "points", points.map(([x, y]) => [Math.round(x! + dx), Math.round(y! + ey)]));
    }
  }
  return [...shapes];
}

/** Resize a shape, keeping the notation's minimum size. */
export function resizeShape(repo: Repository, shape: string, box: Box): void {
  const notation = repo.get<string | undefined>(shape, "notation") ?? "";
  const [mw, mh] = MIN_SIZE[notation] ?? [20, 16];
  const operands = resizedOperandHeights(repo, shape, box);
  repo.set(shape, "x", Math.round(box.x));
  repo.set(shape, "y", Math.round(box.y));
  repo.set(shape, "w", Math.round(Math.max(mw, box.w)));
  repo.set(shape, "h", Math.round(Math.max(mh, box.h)));
  if (operands !== undefined) setOperandHeights(repo, shape, operands);
}

// ---------------------------------------------------------------- combined fragment operands

/** Smallest height of one operand of a combined fragment view. */
export const MIN_OPERAND_HEIGHT = 24;

type FragmentOptions = { operandHeights?: unknown } | undefined;

/**
 * Split a combined fragment of the given height into n operands, top to bottom.
 * `saved` holds the heights of the first operands; the last operand takes what
 * is left. Missing values share the remaining space evenly, and every operand
 * keeps at least MIN_OPERAND_HEIGHT (less only if the fragment is too small).
 */
export function splitOperands(height: number, n: number, saved: readonly unknown[] = []): number[] {
  const count = Math.max(1, n);
  const min = Math.min(MIN_OPERAND_HEIGHT, height / count);
  const out: number[] = [];
  let used = 0;
  for (let i = 0; i < count - 1; i++) {
    const rest = count - i;
    const value = saved[i];
    const wanted = typeof value === "number" && Number.isFinite(value) ? value : (height - used) / rest;
    const h = Math.min(Math.max(wanted, min), height - used - min * (rest - 1));
    out.push(h);
    used += h;
  }
  out.push(height - used);
  return out;
}

/**
 * Heights of the operands of a combined fragment view, top to bottom, from
 * Shape.options.operandHeights. `height` and `saved` override the stored
 * values (drag previews).
 */
export function operandHeights(repo: Repository, shape: string, height?: number, saved?: readonly number[]): number[] {
  const element = repo.get<string | undefined>(shape, "element");
  const n = element !== undefined && repo.has(element) ? repo.children(element, "operand").length : 1;
  const stored = repo.get<FragmentOptions>(shape, "options")?.operandHeights;
  return splitOperands(height ?? repo.get<number>(shape, "h") ?? 0, n, saved ?? (Array.isArray(stored) ? stored : []));
}

/** Store operand heights (the last one is implied by the fragment height). */
export function setOperandHeights(repo: Repository, shape: string, heights: readonly number[]): void {
  const options = repo.get<Record<string, unknown> | undefined>(shape, "options") ?? {};
  repo.set(shape, "options", { ...options, operandHeights: heights.slice(0, -1).map((h) => Math.round(h)) });
}

/**
 * Operand heights after dragging boundary `index` (the line above operand
 * `index`, 1 ≤ index < n) to `offset` below the fragment top. Only the two
 * operands next to the line change.
 */
export function withOperandBoundary(heights: readonly number[], index: number, offset: number): number[] {
  if (index < 1 || index >= heights.length) return [...heights];
  const out = [...heights];
  const above = out.slice(0, index - 1).reduce((a, b) => a + b, 0);
  const pair = out[index - 1]! + out[index]!;
  const min = Math.min(MIN_OPERAND_HEIGHT, pair / 2);
  const first = Math.min(Math.max(Math.round(offset - above), min), pair - min);
  out[index - 1] = first;
  out[index] = pair - first;
  return out;
}

/** Drag operand boundary `index` of a combined fragment view to diagram y. */
export function moveOperandBoundary(repo: Repository, shape: string, index: number, y: number): void {
  const top = repo.get<number>(shape, "y") ?? 0;
  setOperandHeights(repo, shape, withOperandBoundary(operandHeights(repo, shape), index, y - top));
}

/**
 * Operand heights for a fragment resized to `box`: moving the top edge changes
 * the first operand and moving the bottom edge the last, so the inner lines stay
 * where they are. Undefined when the view is not a fragment with stored heights.
 */
export function resizedOperandHeights(repo: Repository, shape: string, box: Box): number[] | undefined {
  if (repo.get<string | undefined>(shape, "notation") !== "fragment") return undefined;
  if (!Array.isArray(repo.get<FragmentOptions>(shape, "options")?.operandHeights)) return undefined;
  const heights = operandHeights(repo, shape);
  if (heights.length < 2) return undefined;
  heights[0] = heights[0]! - (box.y - (repo.get<number>(shape, "y") ?? 0));
  return splitOperands(box.h, heights.length, heights.slice(0, -1));
}

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Align shapes to the first one's edge or centre... of the bounding box of all of them. */
export function align(repo: Repository, shapes: readonly string[], mode: AlignMode): void {
  const boxes = shapes.filter((s) => isShape(repo, s)).map((s) => ({ s, b: boxOf(repo, s) }));
  if (boxes.length < 2) return;
  const left = Math.min(...boxes.map(({ b }) => b.x));
  const right = Math.max(...boxes.map(({ b }) => b.x + b.w));
  const top = Math.min(...boxes.map(({ b }) => b.y));
  const bottom = Math.max(...boxes.map(({ b }) => b.y + b.h));
  for (const { s, b } of boxes) {
    let dx = 0;
    let dy = 0;
    if (mode === "left") dx = left - b.x;
    if (mode === "right") dx = right - (b.x + b.w);
    if (mode === "center") dx = (left + right) / 2 - (b.x + b.w / 2);
    if (mode === "top") dy = top - b.y;
    if (mode === "bottom") dy = bottom - (b.y + b.h);
    if (mode === "middle") dy = (top + bottom) / 2 - (b.y + b.h / 2);
    if (dx || dy) moveViews(repo, [s], dx, dy);
  }
}

/** Equal gaps between shapes, horizontally or vertically (outermost ones stay). */
export function distribute(repo: Repository, shapes: readonly string[], axis: "horizontal" | "vertical"): void {
  const boxes = shapes.filter((s) => isShape(repo, s)).map((s) => ({ s, b: boxOf(repo, s) }));
  if (boxes.length < 3) return;
  const h = axis === "horizontal";
  boxes.sort((p, q) => (h ? p.b.x - q.b.x : p.b.y - q.b.y));
  const first = boxes[0]!.b;
  const last = boxes[boxes.length - 1]!.b;
  const span = h ? last.x + last.w - first.x : last.y + last.h - first.y;
  const total = boxes.reduce((sum, { b }) => sum + (h ? b.w : b.h), 0);
  const gap = (span - total) / (boxes.length - 1);
  let at = h ? first.x : first.y;
  for (const { s, b } of boxes) {
    const delta = at - (h ? b.x : b.y);
    if (Math.abs(delta) >= 0.5) moveViews(repo, [s], h ? delta : 0, h ? 0 : delta);
    at += (h ? b.w : b.h) + gap;
  }
}

/** Give shapes the width, height or both of the first one. */
export function sameSize(repo: Repository, shapes: readonly string[], what: "width" | "height" | "both"): void {
  const list = shapes.filter((s) => isShape(repo, s));
  if (list.length < 2) return;
  const ref = boxOf(repo, list[0]!);
  for (const s of list.slice(1)) {
    if (what !== "height") repo.set(s, "w", ref.w);
    if (what !== "width") repo.set(s, "h", ref.h);
  }
}

/** Bounding box of shapes and line points. */
export function boundsOf(repo: Repository, views: readonly string[]): Box | undefined {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const v of views) {
    if (isShape(repo, v)) {
      const b = boxOf(repo, v);
      xs.push(b.x, b.x + b.w);
      ys.push(b.y, b.y + b.h);
    } else if (isEdge(repo, v)) {
      for (const [x, y] of repo.get<number[][] | undefined>(v, "points") ?? []) {
        xs.push(x!);
        ys.push(y!);
      }
    }
  }
  if (!xs.length) return undefined;
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ---------------------------------------------------------------- format

export interface ViewStyle {
  fill?: string;
  line?: string;
  text?: string;
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  lineWidth?: number;
}

const STYLE_KEYS: ReadonlyArray<keyof ViewStyle> = ["fill", "line", "text", "fontFamily", "fontSize", "bold", "italic", "lineWidth"];

/** Merge a style change into views or a diagram (the diagram's style is the default of its figures). undefined values clear. */
export function setStyle(repo: Repository, targets: readonly string[], patch: ViewStyle): void {
  for (const id of targets) {
    const current = { ...(repo.get<ViewStyle | undefined>(id, "style") ?? {}) } as Record<string, unknown>;
    for (const key of STYLE_KEYS) {
      if (!(key in patch)) continue;
      const value = patch[key];
      if (value === undefined || value === "") delete current[key];
      else current[key] = value;
    }
    repo.set(id, "style", Object.keys(current).length ? current : undefined);
  }
}

/** Effective style of a view: its own, then its diagram's. */
export function styleOf(repo: Repository, view: string): ViewStyle {
  const diagram = repo.owner(view);
  const base = diagram !== undefined ? (repo.get<ViewStyle | undefined>(diagram, "style") ?? {}) : {};
  return { ...base, ...(repo.get<ViewStyle | undefined>(view, "style") ?? {}) };
}

/** Line routing of edges. */
export function setRouting(repo: Repository, edges: readonly string[], routing: "straight" | "orthogonal" | "curved"): void {
  for (const e of edges) if (isEdge(repo, e)) repo.set(e, "routing", routing);
}
