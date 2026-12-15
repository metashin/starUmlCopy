/**
 * Automatic layout (FR-EDT-12), own implementation of a layered graph layout:
 * cycle removal by depth-first search, longest-path layering, barycentre
 * ordering, then row placement. Class-like diagrams put general elements
 * above specific ones; activity and state diagrams follow the flow
 * downwards; sequence diagrams use their own rule.
 * Must run inside CommandManager.run().
 */
import type { Repository } from "../model/repository.ts";
import { boxOf, containedShapes, isEdge, isShape, moveViews } from "./arrange.ts";
import { relayoutSequence } from "./diagrams.ts";
import { diagramKind } from "./kinds.ts";

export interface LayoutOptions {
  /** Space between figures in a row and between rows. */
  gapX?: number;
  gapY?: number;
  origin?: [number, number];
}

/** Lines whose target goes above their source (inheritance-like relationships). */
const UPWARD = ["Generalization", "InterfaceRealization", "Realization", "ComponentRealization", "Dependency", "PackageImport", "PackageMerge", "Include", "Extension", "Deployment", "Manifestation"];

export function autoLayout(repo: Repository, diagram: string, options: LayoutOptions = {}): void {
  const kind = diagramKind(repo, diagram);
  const gapX = options.gapX ?? 60;
  const gapY = options.gapY ?? 70;
  const [ox, oy] = options.origin ?? [40, 40];
  const views = repo.children(diagram, "views");

  if (kind === "sequence") {
    const lifelines = views.filter((v) => isShape(repo, v) && repo.get(v, "notation") === "lifeline").sort((a, b) => repo.get<number>(a, "x") - repo.get<number>(b, "x"));
    let x = ox;
    for (const l of lifelines) {
      repo.set(l, "x", x);
      x += repo.get<number>(l, "w") + gapX;
    }
    relayoutSequence(repo, diagram);
    return;
  }

  // Top-level figures only: figures inside a container move with it.
  const shapes = views.filter((v) => isShape(repo, v));
  const inner = new Set(shapes.flatMap((s) => containedShapes(repo, s)));
  const nodes = shapes.filter((s) => !inner.has(s) && repo.get(s, "notation") !== "port");
  const nodeOf = new Map<string, string>();
  for (const n of nodes) {
    nodeOf.set(n, n);
    for (const c of containedShapes(repo, n)) if (!nodeOf.has(c)) nodeOf.set(c, n);
  }
  const flowDown = kind === "activity" || kind === "stateMachine" || kind === "interactionOverview";
  const links: Array<[string, string]> = [];
  for (const e of views.filter((v) => isEdge(repo, v))) {
    const s = nodeOf.get(repo.get<string>(e, "source"));
    const t = nodeOf.get(repo.get<string>(e, "target"));
    if (s === undefined || t === undefined || s === t) continue;
    const element = repo.get<string | undefined>(e, "element");
    const upward = !flowDown && element !== undefined && repo.has(element) && UPWARD.some((k) => repo.isKindOf(element, k));
    // Edges point from the upper figure to the lower one.
    links.push(upward ? [t, s] : flowDown ? [s, t] : [s, t]);
  }

  const layers = layer(nodes, links, !flowDown);
  order(layers, links);

  let y = oy;
  const placed = new Map<string, [number, number]>();
  const widths = layers.map((row) => row.reduce((sum, n) => sum + boxOf(repo, n).w, 0) + gapX * Math.max(0, row.length - 1));
  const maxWidth = Math.max(0, ...widths);
  layers.forEach((row, i) => {
    let x = ox + (maxWidth - widths[i]!) / 2;
    const height = Math.max(0, ...row.map((n) => boxOf(repo, n).h));
    for (const n of row) {
      const b = boxOf(repo, n);
      placed.set(n, [Math.round(x), Math.round(y + (height - b.h) / 2)]);
      x += b.w + gapX;
    }
    y += height + gapY;
  });

  for (const [n, [x, yy]] of placed) {
    const b = boxOf(repo, n);
    if (b.x !== x || b.y !== yy) moveViews(repo, [n], x - b.x, yy - b.y);
  }
  // Straight lines again: bend points no longer fit.
  for (const e of views.filter((v) => isEdge(repo, v))) {
    const element = repo.get<string | undefined>(e, "element");
    if (element !== undefined && repo.has(element) && repo.data(element).mc === "Message") continue;
    if ((repo.get<number[][] | undefined>(e, "points") ?? []).length) repo.set(e, "points", []);
  }
}

/** Longest-path layering after removing cycles. Unconnected figures fill a last row (class-like) or stay in row 0. */
function layer(nodes: string[], links: Array<[string, string]>, separateLoners: boolean): string[][] {
  const out = new Map<string, string[]>(nodes.map((n) => [n, []]));
  // Remove cycles: drop edges that go back to a node on the DFS stack.
  const state = new Map<string, 1 | 2>();
  const kept: Array<[string, string]> = [];
  const adjacency = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const [s, t] of links) adjacency.get(s)?.push(t);
  const visit = (n: string) => {
    state.set(n, 1);
    for (const t of adjacency.get(n) ?? []) {
      if (state.get(t) === 1) continue;
      kept.push([n, t]);
      if (!state.has(t)) visit(t);
    }
    state.set(n, 2);
  };
  for (const n of nodes) if (!state.has(n)) visit(n);
  for (const [s, t] of kept) out.get(s)!.push(t);

  const rank = new Map<string, number>();
  const indegree = new Map<string, number>(nodes.map((n) => [n, 0]));
  for (const [, t] of kept) indegree.set(t, indegree.get(t)! + 1);
  const queue = nodes.filter((n) => indegree.get(n) === 0);
  for (const n of queue) rank.set(n, 0);
  while (queue.length) {
    const n = queue.shift()!;
    for (const t of out.get(n)!) {
      rank.set(t, Math.max(rank.get(t) ?? 0, rank.get(n)! + 1));
      indegree.set(t, indegree.get(t)! - 1);
      if (indegree.get(t) === 0) queue.push(t);
    }
  }
  const connected = new Set(kept.flatMap(([s, t]) => [s, t]));
  const rows: string[][] = [];
  const loners: string[] = [];
  for (const n of nodes) {
    if (separateLoners && !connected.has(n)) {
      loners.push(n);
      continue;
    }
    const r = rank.get(n) ?? 0;
    (rows[r] ??= []).push(n);
  }
  const result = rows.filter((r) => r?.length);
  // Unconnected figures: rows of at most 6.
  for (let i = 0; i < loners.length; i += 6) result.push(loners.slice(i, i + 6));
  return result;
}

/** Reduce crossings: order each row by the mean position of its neighbours, a few sweeps down and up. */
function order(rows: string[][], links: Array<[string, string]>): void {
  const neighbours = new Map<string, string[]>();
  for (const [s, t] of links) {
    (neighbours.get(s) ?? neighbours.set(s, []).get(s)!).push(t);
    (neighbours.get(t) ?? neighbours.set(t, []).get(t)!).push(s);
  }
  for (let sweep = 0; sweep < 4; sweep++) {
    const range = sweep % 2 === 0 ? rows.map((_, i) => i).slice(1) : rows.map((_, i) => i).reverse().slice(1);
    for (const i of range) {
      const fixed = rows[sweep % 2 === 0 ? i - 1 : i + 1];
      if (!fixed) continue;
      const pos = new Map(fixed.map((n, k) => [n, k]));
      const row = rows[i]!;
      const key = new Map(
        row.map((n, k) => {
          const ps = (neighbours.get(n) ?? []).map((m) => pos.get(m)).filter((p): p is number => p !== undefined);
          return [n, ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : k];
        }),
      );
      row.sort((a, b) => key.get(a)! - key.get(b)!);
    }
  }
}
