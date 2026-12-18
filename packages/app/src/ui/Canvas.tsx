/**
 * Diagram canvas: draws the active diagram with the shared renderer and turns
 * pointer input into editor actions — select, move, resize, create with a
 * tool, connect, bend points, reconnect, inline editing, zoom and pan
 * (FR-EDT-01, 03, 04, 05, 06, 08, 11, 15).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { arrange, kinds, text } from "@freemodeler/core";
import { geometry, renderDiagram, toSvg, type Box, type DiagramLayout, type Point, type RenderTheme } from "@freemodeler/render";
import type { Editor } from "../editor/editor.ts";
import { domMeasure } from "./measure.ts";
import { pick, t } from "../editor/i18n.ts";

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type Drag =
  | { kind: "move"; start: Point; views: string[]; dx: number; dy: number; moved: boolean }
  | { kind: "marquee"; start: Point; current: Point; mode: "replace" | "add" }
  | { kind: "resize"; view: string; handle: Handle; start: Point; from: Box; box: Box }
  | { kind: "operand"; view: string; index: number; from: number[]; heights: number[] }
  | { kind: "connect"; source: string; current: Point }
  | { kind: "bend"; edge: string; index: number; points: Point[] }
  | { kind: "end"; edge: string; end: "source" | "target"; current: Point }
  | { kind: "pan"; startX: number; startY: number; scrollX: number; scrollY: number };

interface Editing {
  box: Box;
  view?: string;
  element?: string;
  value: string;
  multiline: boolean;
}

export interface CanvasMenuRequest {
  x: number;
  y: number;
  /** Diagram point of the click. */
  at: Point;
  view?: string;
}

interface Props {
  editor: Editor;
  revision: number;
  theme: RenderTheme;
  onContextMenu(request: CanvasMenuRequest): void;
  /** Registers "edit the selected figure in place" for the F2 command. */
  registerEdit(fn: () => void): void;
  registerFit(fn: (selectionOnly: boolean) => void): void;
  onViewport?(viewport: { x: number; y: number; w: number; h: number; layout: DiagramLayout; svg: string }): void;
  scrollRequest?: Point | undefined;
}

const HANDLE = 7;
const MARGIN = 400;
export const ELEMENT_DRAG_TYPE = "application/x-freemodeler-elements";

export function Canvas({ editor, revision, theme, onContextMenu, registerEdit, registerFit, onViewport, scrollRequest }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | undefined>();
  const [editing, setEditing] = useState<Editing | undefined>();
  const [hover, setHover] = useState<string | undefined>();
  const [onBoundary, setOnBoundary] = useState(false);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const pendingEdit = useRef<string | undefined>(undefined);
  const spaceDown = useRef(false);
  const diagram = editor.active;
  const repo = editor.repo;
  const zoom = editor.zoom;

  // Previews while dragging (the model changes once, on release).
  const preview = useMemo(() => {
    const offsets = new Map<string, readonly [number, number]>();
    const boxes = new Map<string, Box>();
    const edgePoints = new Map<string, Point[]>();
    const operandHeights = new Map<string, number[]>();
    if (drag?.kind === "move" && drag.moved) {
      const shapes = new Set<string>();
      for (const v of drag.views) {
        if (!repo.has(v)) continue;
        if (editor.isMessageEdge(v)) offsets.set(v, [0, drag.dy]);
        else if (repo.data(v).mc === "Shape") {
          shapes.add(v);
          for (const inner of arrange.containedShapes(repo, v)) shapes.add(inner);
        } else offsets.set(v, [drag.dx, drag.dy]);
      }
      for (const s of shapes) offsets.set(s, [drag.dx, arrange.movesSidewaysOnly(repo, s) ? 0 : drag.dy]);
    }
    if (drag?.kind === "resize") {
      boxes.set(drag.view, drag.box);
      const heights = arrange.resizedOperandHeights(repo, drag.view, drag.box);
      if (heights) operandHeights.set(drag.view, heights);
    }
    if (drag?.kind === "bend") edgePoints.set(drag.edge, drag.points);
    if (drag?.kind === "operand") operandHeights.set(drag.view, drag.heights);
    return { offsets, boxes, edgePoints, operandHeights };
  }, [drag, repo, editor]);

  const rendered = useMemo(() => {
    if (diagram === undefined || !repo.has(diagram)) return undefined;
    return renderDiagram(repo, diagram, { theme, measure: domMeasure, ...preview });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, diagram, theme, preview, repo]);
  const markup = useMemo(() => (rendered ? toSvg(rendered.node) : ""), [rendered]);
  const layout = rendered?.layout;

  // Diagram coordinates may be negative: shift the drawing so everything is
  // reachable. The origin moves in steps of 200 and the scroll position
  // compensates, so figures never jump under the pointer.
  const ox = Math.min(0, Math.floor(Math.min(0, layout?.bounds.x ?? 0) / 200) * 200 - (layout && layout.bounds.x < 0 ? 200 : 0));
  const oy = Math.min(0, Math.floor(Math.min(0, layout?.bounds.y ?? 0) / 200) * 200 - (layout && layout.bounds.y < 0 ? 200 : 0));
  const origin: Point = useMemo(() => [ox, oy], [ox, oy]);
  const lastOrigin = useRef<Point>(origin);
  useLayoutEffect(() => {
    const el = scroller.current;
    const [px, py] = lastOrigin.current;
    lastOrigin.current = origin;
    if (!el || (px === origin[0] && py === origin[1])) return;
    el.scrollLeft += (px - origin[0]) * zoom;
    el.scrollTop += (py - origin[1]) * zoom;
  }, [origin, zoom]);
  const width = Math.max(((layout ? layout.bounds.x + layout.bounds.w : 0) + MARGIN - origin[0]) * zoom, size.w);
  const height = Math.max(((layout ? layout.bounds.y + layout.bounds.h : 0) + MARGIN - origin[1]) * zoom, size.h);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !layout || !onViewport) return;
    const report = () => onViewport({ x: el.scrollLeft / zoom + origin[0], y: el.scrollTop / zoom + origin[1], w: el.clientWidth / zoom, h: el.clientHeight / zoom, layout, svg: markup });
    report();
    el.addEventListener("scroll", report);
    return () => el.removeEventListener("scroll", report);
  }, [layout, markup, zoom, origin, onViewport, size]);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !scrollRequest) return;
    el.scrollTo({ left: (scrollRequest[0] - origin[0]) * zoom - el.clientWidth / 2, top: (scrollRequest[1] - origin[1]) * zoom - el.clientHeight / 2 });
  }, [scrollRequest, origin, zoom]);

  const toDiagram = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = svgRef.current!.getBoundingClientRect();
      return [(clientX - rect.left) / zoom + origin[0], (clientY - rect.top) / zoom + origin[1]];
    },
    [zoom, origin],
  );

  // ---------------------------------------------------------------- hit testing

  const shapeAt = useCallback(
    (p: Point, exclude?: string): string | undefined => {
      if (!layout) return undefined;
      for (let i = layout.order.length - 1; i >= 0; i--) {
        const id = layout.order[i]!;
        if (id === exclude) continue;
        if (geometry.inside(layout.shapes.get(id)!.hit, p)) return id;
      }
      return undefined;
    },
    [layout],
  );

  const viewAt = useCallback(
    (p: Point): string | undefined => {
      if (!layout) return undefined;
      const tolerance = 6 / zoom;
      const edges = [...layout.edges.entries()].reverse();
      for (const [id, e] of edges) if (geometry.distanceToPolyline(p, e.points) <= tolerance) return id;
      return shapeAt(p);
    },
    [layout, shapeAt, zoom],
  );

  /** Figure that can hold a new element at p (container or lifeline). */
  const containerAt = useCallback(
    (p: Point): string | undefined => {
      if (!layout) return undefined;
      for (let i = layout.order.length - 1; i >= 0; i--) {
        const id = layout.order[i]!;
        const g = layout.shapes.get(id)!;
        if (geometry.inside(g.hit, p) && (kinds.CONTAINER_NOTATIONS.has(g.notation) || g.notation === "lifeline" || g.notation === "timeline" || g.notation === "lifeline.box")) return id;
      }
      return undefined;
    },
    [layout],
  );

  /** Dashed line between two operands of a combined fragment, near p. */
  const operandBoundaryAt = useCallback(
    (p: Point): { view: string; index: number; heights: number[] } | undefined => {
      if (!layout) return undefined;
      const tolerance = 5 / zoom;
      for (let i = layout.order.length - 1; i >= 0; i--) {
        const id = layout.order[i]!;
        const g = layout.shapes.get(id)!;
        if (g.notation !== "fragment" || p[0] < g.box.x || p[0] > g.box.x + g.box.w) continue;
        const heights = arrange.operandHeights(repo, id, g.box.h);
        let y = g.box.y;
        for (let k = 1; k < heights.length; k++) {
          y += heights[k - 1]!;
          if (Math.abs(p[1] - y) <= tolerance) return { view: id, index: k, heights };
        }
      }
      return undefined;
    },
    [layout, repo, zoom],
  );

  const handlesOf = useCallback(
    (view: string): Array<[Handle, Point]> => {
      const g = layout?.shapes.get(view);
      if (!g) return [];
      const { x, y, w, h } = g.box;
      return [
        ["nw", [x, y]],
        ["n", [x + w / 2, y]],
        ["ne", [x + w, y]],
        ["e", [x + w, y + h / 2]],
        ["se", [x + w, y + h]],
        ["s", [x + w / 2, y + h]],
        ["sw", [x, y + h]],
        ["w", [x, y + h / 2]],
      ];
    },
    [layout],
  );

  // ---------------------------------------------------------------- inline editing

  const startEditing = useCallback(
    (view: string, p?: Point) => {
      if (!layout) return;
      const regions = layout.regions.filter((r) => r.view === view);
      const region = (p && regions.find((r) => geometry.inside(r.box, p))) ?? regions[0];
      const element = region?.element ?? repo.get<string | undefined>(view, "element");
      const box = region?.box ?? layout.shapes.get(view)?.box;
      if (!box) return;
      try {
        const editable = text.editableText(repo, { view, ...(element !== undefined ? { element } : {}) });
        setEditing({ box, view, ...(element !== undefined ? { element } : {}), value: editable.text, multiline: editable.multiline });
      } catch {
        /* nothing editable */
      }
    },
    [layout, repo],
  );

  useEffect(() => {
    registerEdit(() => {
      const view = editor.selection[0];
      if (view !== undefined) startEditing(view);
    });
  }, [registerEdit, editor, startEditing]);

  useEffect(() => {
    registerFit((selectionOnly) => {
      const el = scroller.current;
      if (!el || !layout) return;
      let target: Box | undefined = layout.bounds;
      if (selectionOnly) {
        const boxes = editor.selection.map((v) => layout.shapes.get(v)?.hit).filter((b): b is Box => !!b);
        target = geometry.union(boxes) ?? target;
      }
      if (!target || target.w <= 0) return;
      const z = Math.min(4, Math.max(0.1, Math.min((el.clientWidth - 40) / target.w, (el.clientHeight - 40) / target.h)));
      editor.setZoom(z);
      requestAnimationFrame(() => el.scrollTo({ left: (target!.x - origin[0]) * z - 20, top: (target!.y - origin[1]) * z - 20 }));
    });
  }, [registerFit, editor, layout, origin]);

  // A newly created figure opens its name for editing.
  useEffect(() => {
    const view = pendingEdit.current;
    if (view === undefined || !layout?.shapes.has(view)) return;
    pendingEdit.current = undefined;
    if (layout.regions.some((r) => r.view === view && r.element !== undefined) || repo.get(view, "notation") === "note") startEditing(view);
  }, [layout, startEditing, repo]);

  const commitEditing = () => {
    if (!editing) return;
    const { view, element, value } = editing;
    setEditing(undefined);
    editor.applyText({ ...(view !== undefined ? { view } : {}), ...(element !== undefined ? { element } : {}) }, value);
  };

  // ---------------------------------------------------------------- pointer input

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (diagram === undefined || !layout) return;
    if (editing) commitEditing();
    const p = toDiagram(e.clientX, e.clientY);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (e.button === 1 || (e.button === 0 && spaceDown.current)) {
      const el = scroller.current!;
      setDrag({ kind: "pan", startX: e.clientX, startY: e.clientY, scrollX: el.scrollLeft, scrollY: el.scrollTop });
      return;
    }
    if (e.button !== 0) return;
    const tool = editor.tool !== undefined ? kinds.TOOLS[editor.tool] : undefined;

    if (tool?.kind === "node") {
      const shape = editor.createNode(editor.tool!, p[0], p[1], containerAt(p));
      if (shape !== undefined) pendingEdit.current = shape;
      return;
    }
    if (tool?.kind === "edge") {
      const source = shapeAt(p);
      if (source !== undefined) setDrag({ kind: "connect", source, current: p });
      return;
    }

    // Handles of the single selected figure or line.
    const tolerance = HANDLE / zoom;
    if (editor.selection.length === 1) {
      const sel = editor.selection[0]!;
      for (const [handle, at] of handlesOf(sel)) {
        if (Math.abs(at[0] - p[0]) <= tolerance && Math.abs(at[1] - p[1]) <= tolerance) {
          const from = layout.shapes.get(sel)!.box;
          setDrag({ kind: "resize", view: sel, handle, start: p, from, box: from });
          return;
        }
      }
      const edge = layout.edges.get(sel);
      if (edge && !editor.isMessageEdge(sel)) {
        const pts = edge.points;
        const near = (q: Point) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= tolerance;
        if (near(pts[0]!)) return setDrag({ kind: "end", edge: sel, end: "source", current: p });
        if (near(pts[pts.length - 1]!)) return setDrag({ kind: "end", edge: sel, end: "target", current: p });
        for (let i = 1; i < pts.length - 1; i++) if (near(pts[i]!)) return setDrag({ kind: "bend", edge: sel, index: i, points: pts.map((q) => [...q] as Point) });
        for (let i = 1; i < pts.length; i++) {
          const mid: Point = [(pts[i - 1]![0] + pts[i]![0]) / 2, (pts[i - 1]![1] + pts[i]![1]) / 2];
          if (near(mid)) {
            const points = pts.map((q) => [...q] as Point);
            points.splice(i, 0, mid);
            return setDrag({ kind: "bend", edge: sel, index: i, points });
          }
        }
      }
    }

    // An operand line of a combined fragment, unless a message lies on it.
    const hit = viewAt(p);
    const boundary = e.shiftKey || e.ctrlKey || e.metaKey || (hit !== undefined && layout.edges.has(hit)) ? undefined : operandBoundaryAt(p);
    if (boundary) {
      editor.select([boundary.view]);
      setDrag({ kind: "operand", view: boundary.view, index: boundary.index, from: boundary.heights, heights: boundary.heights });
      return;
    }

    if (hit === undefined) {
      setDrag({ kind: "marquee", start: p, current: p, mode: e.shiftKey || e.ctrlKey || e.metaKey ? "add" : "replace" });
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey) editor.select([]);
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      editor.select([hit], "toggle");
      return;
    }
    const views = editor.selection.includes(hit) ? editor.selection : [hit];
    if (!editor.selection.includes(hit)) editor.select([hit]);
    setDrag({ kind: "move", start: p, views, dx: 0, dy: 0, moved: false });
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!layout) return;
    const p = toDiagram(e.clientX, e.clientY);
    if (!drag) {
      if (editor.tool !== undefined) setHover(kinds.TOOLS[editor.tool]?.kind === "node" ? containerAt(p) : shapeAt(p));
      else if (hover !== undefined) setHover(undefined);
      const boundary = editor.tool === undefined && operandBoundaryAt(p) !== undefined;
      if (boundary !== onBoundary) setOnBoundary(boundary);
      return;
    }
    switch (drag.kind) {
      case "pan": {
        const el = scroller.current!;
        el.scrollLeft = drag.scrollX - (e.clientX - drag.startX);
        el.scrollTop = drag.scrollY - (e.clientY - drag.startY);
        return;
      }
      case "move": {
        let dx = p[0] - drag.start[0];
        let dy = p[1] - drag.start[1];
        if (editor.grid.snap && !e.altKey) {
          const first = layout.shapes.get(drag.views.find((v) => layout.shapes.has(v)) ?? "");
          if (first) {
            dx = arrange.snap(first.box.x + dx, editor.grid.size) - first.box.x;
            dy = arrange.snap(first.box.y + dy, editor.grid.size) - first.box.y;
          }
        }
        const moved = drag.moved || Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) > 3 / zoom;
        setDrag({ ...drag, dx, dy, moved });
        return;
      }
      case "marquee":
        setDrag({ ...drag, current: p });
        return;
      case "resize": {
        const dx = p[0] - drag.start[0];
        const dy = p[1] - drag.start[1];
        let { x, y, w, h } = drag.from;
        if (drag.handle.includes("e")) w += dx;
        if (drag.handle.includes("s")) h += dy;
        if (drag.handle.includes("w")) {
          x += dx;
          w -= dx;
        }
        if (drag.handle.includes("n")) {
          y += dy;
          h -= dy;
        }
        if (editor.grid.snap && !e.altKey) {
          const g = editor.grid.size;
          const right = arrange.snap(x + w, g);
          const bottom = arrange.snap(y + h, g);
          x = drag.handle.includes("w") ? arrange.snap(x, g) : x;
          y = drag.handle.includes("n") ? arrange.snap(y, g) : y;
          w = right - x;
          h = bottom - y;
        }
        setDrag({ ...drag, box: { x, y, w: Math.max(10, w), h: Math.max(6, h) } });
        return;
      }
      case "operand": {
        const g = layout.shapes.get(drag.view);
        if (!g) return;
        const y = editor.grid.snap && !e.altKey ? arrange.snap(p[1], editor.grid.size) : p[1];
        setDrag({ ...drag, heights: arrange.withOperandBoundary(drag.from, drag.index, y - g.box.y) });
        return;
      }
      case "connect":
        setHover(shapeAt(p));
        setDrag({ ...drag, current: p });
        return;
      case "bend": {
        const points = drag.points.map((q, i) => (i === drag.index ? ([editor.grid.snap ? arrange.snap(p[0], editor.grid.size) : p[0], editor.grid.snap ? arrange.snap(p[1], editor.grid.size) : p[1]] as Point) : q));
        setDrag({ ...drag, points });
        return;
      }
      case "end":
        setHover(shapeAt(p));
        setDrag({ ...drag, current: p });
        return;
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const current = drag;
    setDrag(undefined);
    setHover(undefined);
    if (!current || !layout) return;
    const p = toDiagram(e.clientX, e.clientY);
    switch (current.kind) {
      case "move":
        if (current.moved) editor.moveSelection(current.dx, current.dy, current.views);
        return;
      case "marquee": {
        const box = normalise(current.start, current.current);
        if (box.w < 3 && box.h < 3) return;
        const inside = [...layout.shapes.entries()].filter(([, g]) => geometry.boxContains(box, g.box)).map(([id]) => id);
        const edges = [...layout.edges.entries()].filter(([, g]) => g.points.every((q) => geometry.inside(box, q))).map(([id]) => id);
        editor.select([...inside, ...edges], current.mode === "add" ? "add" : "replace");
        return;
      }
      case "resize":
        editor.resize(current.view, current.box);
        return;
      case "operand":
        if (current.heights.some((h, i) => Math.round(h) !== Math.round(current.from[i]!))) editor.setOperandHeights(current.view, current.heights);
        return;
      case "connect": {
        const target = shapeAt(p);
        if (target !== undefined && editor.tool !== undefined) editor.connect(editor.tool, current.source, target, editor.activeKind === "sequence" ? current.current[1] : undefined);
        return;
      }
      case "bend":
        editor.setEdgePoints(current.edge, current.points);
        return;
      case "end": {
        const target = shapeAt(p);
        if (target !== undefined) editor.reconnect(current.edge, current.end, target);
        return;
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!layout) return;
    const p = toDiagram(e.clientX, e.clientY);
    // Double-click on a bend point removes it.
    const sel = editor.selection[0];
    const edge = sel !== undefined ? layout.edges.get(sel) : undefined;
    if (edge && editor.selection.length === 1) {
      const i = edge.points.findIndex((q, k) => k > 0 && k < edge.points.length - 1 && Math.hypot(q[0] - p[0], q[1] - p[1]) <= HANDLE / zoom);
      if (i > 0) {
        const points = edge.points.filter((_, k) => k !== i);
        editor.setEdgePoints(sel!, points.length > 2 ? points : []);
        return;
      }
    }
    const region = [...layout.regions].reverse().find((r) => geometry.inside(r.box, p));
    if (region) {
      try {
        const editable = text.editableText(repo, { view: region.view, ...(region.element !== undefined ? { element: region.element } : {}) });
        setEditing({ box: region.box, view: region.view, ...(region.element !== undefined ? { element: region.element } : {}), value: editable.text, multiline: editable.multiline });
      } catch {
        /* not editable */
      }
      return;
    }
    const hit = viewAt(p);
    if (hit !== undefined) startEditing(hit, p);
  };

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!layout) return;
    const p = toDiagram(e.clientX, e.clientY);
    const hit = viewAt(p);
    if (hit !== undefined && !editor.selection.includes(hit)) editor.select([hit]);
    if (hit === undefined) editor.select([]);
    onContextMenu({ x: e.clientX, y: e.clientY, at: p, ...(hit !== undefined ? { view: hit } : {}) });
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const el = scroller.current!;
    const p = toDiagram(e.clientX, e.clientY);
    const next = Math.min(4, Math.max(0.1, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    editor.setZoom(next);
    const rect = el.getBoundingClientRect();
    requestAnimationFrame(() => el.scrollTo({ left: (p[0] - origin[0]) * next - (e.clientX - rect.left), top: (p[1] - origin[1]) * next - (e.clientY - rect.top) }));
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === " " && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) spaceDown.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") spaceDown.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // ---------------------------------------------------------------- drop from the explorer

  const onDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(ELEMENT_DRAG_TYPE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };
  const onDrop = (e: React.DragEvent) => {
    const data = e.dataTransfer.getData(ELEMENT_DRAG_TYPE);
    if (!data) return;
    e.preventDefault();
    const p = toDiagram(e.clientX, e.clientY);
    editor.showElements(JSON.parse(data) as string[], p[0], p[1]);
  };

  if (diagram === undefined) return <div className="fm-canvas-empty">{t("noDiagram")}</div>;

  const s = (v: number) => v / zoom; // screen-constant sizes in diagram units
  const selectionBoxes = editor.selection.map((v) => [v, layout?.shapes.get(v)] as const).filter(([, g]) => g);
  const selectedEdges = editor.selection.map((v) => [v, layout?.edges.get(v)] as const).filter(([, g]) => g);
  const gridSize = editor.grid.size * zoom;

  return (
    <div
      className="fm-canvas-scroll"
      ref={scroller}
      onWheel={onWheel}
      onDragOver={onDragOver}
      onDrop={onDrop}
      data-tool={editor.tool ?? ""}
    >
      <svg
        ref={svgRef}
        className="fm-canvas"
        width={width}
        height={height}
        role="application"
        aria-label={pick("다이어그램 캔버스", "Diagram canvas")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContext}
        style={{ cursor: drag?.kind === "pan" ? "grabbing" : editor.tool !== undefined ? "crosshair" : drag?.kind === "operand" || (!drag && onBoundary) ? "row-resize" : undefined }}
      >
        <defs>
          <pattern id="fm-grid" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse" x={-origin[0] * zoom} y={-origin[1] * zoom}>
            <circle cx={0.8} cy={0.8} r={0.8} fill="var(--fm-canvas-grid)" />
          </pattern>
        </defs>
        {editor.grid.show && gridSize >= 4 && <rect width="100%" height="100%" fill="url(#fm-grid)" />}
        <g transform={`scale(${zoom}) translate(${-origin[0]} ${-origin[1]})`}>
          <g dangerouslySetInnerHTML={{ __html: markup }} />
          {/* overlays */}
          {hover !== undefined && layout?.shapes.get(hover) && <Outline box={layout.shapes.get(hover)!.box} width={s(2)} className="fm-hover" />}
          {selectionBoxes.map(([v, g]) => (
            <g key={v}>
              <Outline box={g!.box} width={s(1.5)} className="fm-selected" />
              {editor.selection.length === 1 &&
                handlesOf(v).map(([h, [x, y]]) => <rect key={h} className="fm-handle" x={x - s(HANDLE) / 2} y={y - s(HANDLE) / 2} width={s(HANDLE)} height={s(HANDLE)} strokeWidth={s(1)} />)}
            </g>
          ))}
          {selectedEdges.map(([v, g]) => (
            <g key={v}>
              <path className="fm-selected-edge" d={g!.points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ")} strokeWidth={s(3)} />
              {editor.selection.length === 1 && !editor.isMessageEdge(v) && (
                <>
                  {[g!.points[0]!, g!.points[g!.points.length - 1]!].map(([x, y], i) => <circle key={`e${i}`} className="fm-handle" cx={x} cy={y} r={s(4.5)} strokeWidth={s(1)} />)}
                  {g!.points.slice(1, -1).map(([x, y], i) => <rect key={`b${i}`} className="fm-handle" x={x - s(4)} y={y - s(4)} width={s(8)} height={s(8)} strokeWidth={s(1)} />)}
                  {g!.points.slice(1).map(([x, y], i) => {
                    const [px, py] = g!.points[i]!;
                    return <circle key={`m${i}`} className="fm-handle-add" cx={(x + px) / 2} cy={(y + py) / 2} r={s(3.5)} strokeWidth={s(1)} />;
                  })}
                </>
              )}
            </g>
          ))}
          {drag?.kind === "marquee" && <Outline box={normalise(drag.start, drag.current)} width={s(1)} className="fm-marquee" />}
          {drag?.kind === "connect" && layout?.shapes.get(drag.source) && (
            <line className="fm-rubber" x1={geometry.centre(layout.shapes.get(drag.source)!.box)[0]} y1={editor.activeKind === "sequence" ? drag.current[1] : geometry.centre(layout.shapes.get(drag.source)!.box)[1]} x2={drag.current[0]} y2={drag.current[1]} strokeWidth={s(1.5)} />
          )}
          {drag?.kind === "end" && layout?.edges.get(drag.edge) && (
            <line className="fm-rubber" x1={(drag.end === "source" ? layout.edges.get(drag.edge)!.points.at(-1)! : layout.edges.get(drag.edge)!.points[0]!)[0]} y1={(drag.end === "source" ? layout.edges.get(drag.edge)!.points.at(-1)! : layout.edges.get(drag.edge)!.points[0]!)[1]} x2={drag.current[0]} y2={drag.current[1]} strokeWidth={s(1.5)} />
          )}
        </g>
      </svg>
      {editing && (
        <InlineEditor
          editing={editing}
          zoom={zoom}
          origin={origin}
          onChange={(value) => setEditing({ ...editing, value })}
          onCommit={commitEditing}
          onCancel={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

function normalise(a: Point, b: Point): Box {
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
}

function Outline({ box, width, className }: { box: Box; width: number; className: string }) {
  return <rect className={className} x={box.x} y={box.y} width={box.w} height={box.h} strokeWidth={width} />;
}

function InlineEditor({ editing, zoom, origin, onChange, onCommit, onCancel }: { editing: Editing; zoom: number; origin: Point; onChange(v: string): void; onCommit(): void; onCancel(): void }) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const style = {
    left: (editing.box.x - origin[0]) * zoom,
    top: (editing.box.y - origin[1]) * zoom,
    width: Math.max(editing.box.w, 120) * zoom,
    fontSize: 12 * zoom,
    ...(editing.multiline ? { height: Math.max(editing.box.h, 60) * zoom } : {}),
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") onCancel();
    else if (e.key === "Enter" && (!editing.multiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onCommit();
    }
  };
  return editing.multiline ? (
    <textarea ref={ref} className="fm-inline-edit" style={style} value={editing.value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onBlur={onCommit} />
  ) : (
    <input ref={ref} className="fm-inline-edit" style={style} value={editing.value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onBlur={onCommit} />
  );
}
