/** Plane geometry for figures and lines. */
export type Point = [number, number];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Outline = "rect" | "ellipse" | "diamond";

export const centre = (b: Box): Point => [b.x + b.w / 2, b.y + b.h / 2];

export const inside = (b: Box, [x, y]: Point, margin = 0): boolean =>
  x >= b.x - margin && x <= b.x + b.w + margin && y >= b.y - margin && y <= b.y + b.h + margin;

export const union = (boxes: readonly Box[]): Box | undefined => {
  if (!boxes.length) return undefined;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

export const intersects = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where the ray from the figure's centre towards `toward` leaves the outline. */
export function clip(b: Box, outline: Outline, toward: Point): Point {
  const [cx, cy] = centre(b);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const rx = b.w / 2;
  const ry = b.h / 2;
  let t: number;
  if (outline === "ellipse") t = 1 / Math.sqrt((dx * dx) / (rx * rx || 1) + (dy * dy) / (ry * ry || 1));
  else if (outline === "diamond") t = 1 / (Math.abs(dx) / (rx || 1) + Math.abs(dy) / (ry || 1));
  else t = Math.min(dx !== 0 ? rx / Math.abs(dx) : Infinity, dy !== 0 ? ry / Math.abs(dy) : Infinity);
  t = Math.min(t, 1);
  return [cx + dx * t, cy + dy * t];
}

export function distanceToSegment([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distanceToPolyline(p: Point, points: readonly Point[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) best = Math.min(best, distanceToSegment(p, points[i - 1]!, points[i]!));
  return best;
}

/** Index of the segment nearest to p (for inserting a bend point). */
export function nearestSegment(p: Point, points: readonly Point[]): number {
  let best = 0;
  let distance = Infinity;
  for (let i = 1; i < points.length; i++) {
    const d = distanceToSegment(p, points[i - 1]!, points[i]!);
    if (d < distance) {
      distance = d;
      best = i - 1;
    }
  }
  return best;
}

/** Point at a fraction (0..1) of the polyline's length, with the direction there. */
export function along(points: readonly Point[], fraction: number): { at: Point; angle: number } {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
    lengths.push(l);
    total += l;
  }
  let remaining = total * fraction;
  for (let i = 1; i < points.length; i++) {
    const l = lengths[i - 1]!;
    if (remaining <= l || i === points.length - 1) {
      const t = l ? Math.min(1, remaining / l) : 0;
      const [ax, ay] = points[i - 1]!;
      const [bx, by] = points[i]!;
      return { at: [ax + (bx - ax) * t, ay + (by - ay) * t], angle: Math.atan2(by - ay, bx - ax) };
    }
    remaining -= l;
  }
  const p = points[0] ?? [0, 0];
  return { at: [p[0], p[1]], angle: 0 };
}

export const boxContains = (outer: Box, inner: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
