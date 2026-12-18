/**
 * Copy and paste of figures (FR-EDT-02, FR-EDT-10).
 *
 * Copied data holds the views and the model elements they show (with
 * everything those elements own). Pasting either adds new views of the same
 * elements ("views") or duplicates the elements first ("duplicate"); views of
 * elements missing in the target project are always duplicated.
 */
import { ModelError } from "../errors.ts";
import { metaclass, type RefFeature } from "../model/metamodel.ts";
import type { ElementData, Repository } from "../model/repository.ts";
import { roleFor } from "../uml/elements.ts";
import { diagramKind } from "../diagram/kinds.ts";
import { isEdge, isShape } from "../diagram/arrange.ts";
import { namespaceOf } from "../uml/sequence.ts";

export const CLIP_FORMAT = "freemodeler-clip";

export interface ClipData {
  format: typeof CLIP_FORMAT;
  version: 1;
  /** Diagram kind the views come from. */
  kind: string;
  /** Model element subtrees (top elements first, then what they own). */
  elements: ElementData[];
  /** Ids of the top copied elements. */
  roots: string[];
  views: ElementData[];
}

export function isClipData(value: unknown): value is ClipData {
  return typeof value === "object" && value !== null && (value as ClipData).format === CLIP_FORMAT && (value as ClipData).version === 1;
}

const copyOf = (d: Readonly<ElementData>): ElementData => JSON.parse(JSON.stringify(d)) as ElementData;

/** Copy views (lines between copied shapes come along) and the elements they show. */
export function copyViews(repo: Repository, views: readonly string[]): ClipData {
  const shapes = new Set(views.filter((v) => isShape(repo, v)));
  if (!shapes.size) throw new ModelError("복사할 도형을 선택하세요.");
  const diagram = repo.owner([...shapes][0]!)!;
  const edges = repo
    .children(diagram, "views")
    .filter((e) => isEdge(repo, e) && shapes.has(repo.get<string>(e, "source")) && shapes.has(repo.get<string>(e, "target")));
  const picked = [...shapes, ...edges];

  // Elements shown by the copied shapes, without the ones already inside another copied element.
  const shown = new Set(picked.map((v) => repo.get<string | undefined>(v, "element")).filter((e): e is string => e !== undefined && repo.has(e)));
  const inside = (id: string) => {
    for (let o = repo.owner(id); o !== undefined; o = repo.owner(o)) if (shown.has(o)) return true;
    return false;
  };
  const roots = [...shown].filter((e) => !inside(e) && !repo.isKindOf(e, "Diagram") && repo.owner(e) !== undefined);
  const elements: ElementData[] = [];
  for (const root of roots) {
    for (const id of repo.subtree(root)) {
      if (repo.isKindOf(id, "Diagram") || repo.isKindOf(id, "View")) continue;
      elements.push(copyOf(repo.data(id)));
    }
  }
  return { format: CLIP_FORMAT, version: 1, kind: diagramKind(repo, diagram), elements, roots, views: picked.map((v) => copyOf(repo.data(v))) };
}

/**
 * Paste copied views into a diagram, shifted by (dx, dy). Returns the new views.
 * Must run inside CommandManager.run().
 */
export function pasteViews(repo: Repository, diagram: string, clip: ClipData, mode: "views" | "duplicate", dx = 20, dy = 20): string[] {
  const idMap = new Map<string, string>();
  const elementData = new Map(clip.elements.map((e) => [e.id, e]));
  const duplicateAll = mode === "duplicate" || clip.roots.some((r) => !repo.has(r));
  if (duplicateAll) duplicateElements(repo, diagram, clip, elementData, idMap);

  const mapRef = (id: string | undefined) => (id === undefined ? undefined : (idMap.get(id) ?? (repo.has(id) ? id : undefined)));
  const created: string[] = [];
  const viewMap = new Map<string, string>();
  for (const view of clip.views.filter((v) => v.mc === "Shape")) {
    const props = { ...view.props } as Record<string, unknown>;
    const element = mapRef(props.element as string | undefined);
    if (props.element !== undefined && element === undefined) continue;
    if (element !== undefined) props.element = element;
    props.x = Math.round(((props.x as number) ?? 0) + dx);
    props.y = Math.round(((props.y as number) ?? 0) + dy);
    const id = repo.create("Shape", diagram, "views", props);
    viewMap.set(view.id, id);
    created.push(id);
  }
  for (const view of clip.views.filter((v) => v.mc === "Edge")) {
    const props = { ...view.props } as Record<string, unknown>;
    const source = viewMap.get(props.source as string);
    const target = viewMap.get(props.target as string);
    if (source === undefined || target === undefined) continue;
    // Duplicated shapes only get lines of duplicated relationships.
    const original = props.element as string | undefined;
    const element = duplicateAll && original !== undefined ? idMap.get(original) : mapRef(original);
    if (props.element !== undefined && element === undefined) continue;
    if (element !== undefined) props.element = element;
    props.source = source;
    props.target = target;
    props.points = ((props.points as number[][] | undefined) ?? []).map(([x, y]) => [Math.round(x! + dx), Math.round(y! + dy)]);
    created.push(repo.create("Edge", diagram, "views", props));
  }
  return created;
}

/** Copy elements into the model with new ids; references inside the copy point to the copies. */
function duplicateElements(repo: Repository, diagram: string, clip: ClipData, data: Map<string, ElementData>, idMap: Map<string, string>): void {
  const context = repo.owner(diagram)!;
  const fallbackOwner = repo.isKindOf(context, "Namespace") ? context : namespaceOf(repo, context);
  const pending: Array<{ id: string; refs: Record<string, unknown> }> = [];

  const place = (record: ElementData, owner: string, role: string) => {
    const mc = metaclass(record.mc);
    const plain: Record<string, unknown> = {};
    const refs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record.props)) {
      if (mc.features.get(key)?.kind === "ref") refs[key] = value;
      else plain[key] = value;
    }
    const id = repo.create(record.mc, owner, role, plain);
    idMap.set(record.id, id);
    pending.push({ id, refs });
    for (const [childRole, kids] of Object.entries(record.children)) {
      for (const kid of kids) {
        const child = data.get(kid);
        if (child) place(child, id, childRole);
      }
    }
  };

  for (const root of clip.roots) {
    const record = data.get(root);
    if (!record) continue;
    // Keep the original owner when it still exists and fits; else the diagram's context.
    let owner = record.owner !== undefined && repo.has(record.owner) ? record.owner : fallbackOwner;
    let role = owner === record.owner ? record.role : roleFor(repo, owner, record.mc);
    if (owner === record.owner && repo.isKindOf(context, "Behavior") && owner !== context && !isWithin(repo, owner, context)) {
      owner = context;
      role = roleFor(repo, owner, record.mc);
    }
    if (role === undefined) {
      owner = namespaceOf(repo, fallbackOwner);
      role = roleFor(repo, owner, record.mc);
    }
    if (role === undefined) throw new ModelError(`${record.mc} 요소를 붙여넣을 곳이 없습니다.`);
    place(record, owner, role);
  }

  for (const { id, refs } of pending) {
    const mc = metaclass(repo.data(id).mc);
    for (const [key, value] of Object.entries(refs)) {
      const feature = mc.features.get(key) as RefFeature;
      const map = (v: string) => idMap.get(v) ?? (repo.has(v) ? v : undefined);
      const mapped = Array.isArray(value) ? (value as string[]).map(map).filter((v): v is string => v !== undefined) : map(value as string);
      if (mapped === undefined || (Array.isArray(mapped) && !mapped.length)) continue;
      try {
        repo.set(id, key, feature.many && !Array.isArray(mapped) ? [mapped] : mapped);
      } catch {
        // A reference the target model cannot hold (e.g. wrong kind) is left out.
      }
    }
  }
}

function isWithin(repo: Repository, id: string, ancestor: string): boolean {
  for (let o: string | undefined = id; o !== undefined; o = repo.owner(o)) if (o === ancestor) return true;
  return false;
}
