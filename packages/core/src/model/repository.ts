/**
 * Element storage of one project (UML Model Engine, docs/03 section 2.2).
 *
 * Elements are plain records kept in a map. Ownership is stored twice:
 * the child knows (owner, role) and the owner keeps an ordered id list per role.
 * A reverse index of references makes deletion and "who uses this?" fast.
 *
 * All changes go through the primitive operations below. While a recorder is
 * attached (by the CommandManager) every operation is recorded so it can be
 * undone; changing the model without a recorder is an error.
 */
import { ModelError } from "../errors.ts";
import { newId } from "./id.ts";
import {
  type CascadeContext,
  checkAttr,
  type ContainsFeature,
  type Feature,
  findMetaclass,
  type MetaClass,
  metaclass,
  type RefFeature,
} from "./metamodel.ts";
import "./uml.ts"; // registers the metaclasses
import "./uml-diagrams.ts";

export interface ElementData {
  id: string;
  mc: string;
  owner?: string;
  role?: string;
  /** Attribute values and reference ids (string or string[]). Unset = absent. */
  props: Record<string, unknown>;
  /** Owned children per containment role, in order. */
  children: Record<string, string[]>;
  /** Data of other formats and plug-ins, kept but not interpreted (e.g. ext.mdj). */
  ext?: Record<string, unknown>;
}

export interface Slot {
  owner: string;
  role: string;
  index: number;
}

export type Op =
  | { op: "set"; id: string; key: string; before: unknown; after: unknown }
  | { op: "ext"; id: string; key: string; before: unknown; after: unknown }
  | { op: "insert"; at: Slot; subtree: ElementData[] }
  | { op: "remove"; at: Slot; subtree: ElementData[] }
  | { op: "move"; id: string; from: Slot; to: Slot };

export function inverse(op: Op): Op {
  switch (op.op) {
    case "set":
    case "ext":
      return { ...op, before: op.after, after: op.before };
    case "insert":
      return { op: "remove", at: op.at, subtree: op.subtree };
    case "remove":
      return { op: "insert", at: op.at, subtree: op.subtree };
    case "move":
      return { op: "move", id: op.id, from: op.to, to: op.from };
  }
}

/** Deep copy of JSON-like data (element records and property values). */
function clone<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(clone) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = clone(v);
  return out as T;
}

export class Repository {
  private readonly elements = new Map<string, ElementData>();
  /** target id → referrer id → keys of the referrer that point at the target */
  private readonly referrersOf = new Map<string, Map<string, Set<string>>>();
  private recorder: Op[] | null = null;
  readonly rootId: string;

  private constructor(rootId: string) {
    this.rootId = rootId;
  }

  /** A new empty project with one model. Not recorded (there is nothing to undo). */
  static createProject(name = "Untitled"): Repository {
    const project = { id: newId(), mc: "Project", props: { name }, children: {} };
    const model = { id: newId(), mc: "Model", owner: project.id, role: "packagedElement", props: { name: "Model" }, children: {} };
    return Repository.fromElements([project, model]);
  }

  /**
   * Build a repository from element records (file loading). Children lists are
   * rebuilt from owner/role in record order. References to ids that do not
   * exist are kept (an imported file may refer to data FreeModeler skipped).
   */
  static fromElements(records: readonly ElementData[]): Repository {
    if (records.length === 0) throw new ModelError("프로젝트에 요소가 없습니다.");
    const root = records[0]!;
    const repo = new Repository(root.id);
    for (const record of records) {
      if (repo.elements.has(record.id)) throw new ModelError(`요소 id가 중복되었습니다: ${record.id}`);
      const mc = metaclass(record.mc);
      if (mc.abstract) throw new ModelError(`추상 요소 종류는 만들 수 없습니다: ${record.mc}`);
      for (const [key, value] of Object.entries(record.props)) repo.checkValue(mc, key, value, false);
      repo.elements.set(record.id, { ...record, props: { ...record.props }, children: {} });
    }
    for (const record of records) {
      if (record.id === root.id) {
        if (record.owner !== undefined) throw new ModelError("최상위 요소에 소유자가 있습니다.");
        continue;
      }
      if (record.owner === undefined || record.role === undefined) {
        throw new ModelError(`소유자가 없는 요소가 있습니다: ${record.mc} ${record.id}`);
      }
      const owner = repo.elements.get(record.owner);
      if (!owner) throw new ModelError(`소유자를 찾을 수 없습니다: ${record.owner}`);
      repo.checkContainment(owner, record.role, record.mc, 0);
      (owner.children[record.role] ??= []).push(record.id);
    }
    for (const data of repo.elements.values()) repo.indexRefs(data, true);
    return repo;
  }

  // ---------------------------------------------------------------- reading

  has(id: string): boolean {
    return this.elements.has(id);
  }

  /** The stored record. Do not modify it. */
  data(id: string): Readonly<ElementData> {
    const data = this.elements.get(id);
    if (!data) throw new ModelError(`요소를 찾을 수 없습니다: ${id}`);
    return data;
  }

  metaclassOf(id: string): MetaClass {
    return metaclass(this.data(id).mc);
  }

  isKindOf(id: string, mcName: string): boolean {
    const data = this.elements.get(id);
    return data !== undefined && metaclass(data.mc).isKindOf(mcName);
  }

  /** A feature value, or its default when unset. */
  get<T = unknown>(id: string, key: string): T {
    const data = this.data(id);
    if (key in data.props) return data.props[key] as T;
    const feature = metaclass(data.mc).features.get(key);
    return (feature?.kind === "attr" ? feature.default : feature?.kind === "ref" && feature.many ? [] : undefined) as T;
  }

  name(id: string): string {
    const value = this.data(id).props.name;
    return typeof value === "string" ? value : "";
  }

  owner(id: string): string | undefined {
    return this.data(id).owner;
  }

  role(id: string): string | undefined {
    return this.data(id).role;
  }

  children(id: string, role?: string): readonly string[] {
    const data = this.data(id);
    if (role !== undefined) return data.children[role] ?? [];
    return Object.values(data.children).flat();
  }

  /** The element and everything it owns, depth first (owner before children). */
  *subtree(id: string): Generator<string> {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      yield current;
      const kids = Object.values(this.data(current).children).flat();
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
  }

  /** Elements that refer to `id`, with the referring keys. */
  referrers(id: string): Array<{ id: string; key: string }> {
    const out: Array<{ id: string; key: string }> = [];
    for (const [referrer, keys] of this.referrersOf.get(id) ?? []) for (const key of keys) out.push({ id: referrer, key });
    return out;
  }

  /** All elements of a kind (including sub-kinds), in no particular order. */
  *ofKind(mcName: string): Generator<string> {
    for (const data of this.elements.values()) if (metaclass(data.mc).isKindOf(mcName)) yield data.id;
  }

  get size(): number {
    return this.elements.size;
  }

  /** All records in document order (pre-order from the root). Copies. */
  snapshot(): ElementData[] {
    return [...this.subtree(this.rootId)].map((id) => clone(this.data(id)));
  }

  // ---------------------------------------------------------------- recording

  /** Used by CommandManager. */
  attachRecorder(ops: Op[] | null): void {
    this.recorder = ops;
  }

  get recording(): boolean {
    return this.recorder !== null;
  }

  private record(op: Op): void {
    if (!this.recorder) throw new Error("model changes must run inside CommandManager.run()");
    this.apply(op);
    this.recorder.push(op);
  }

  /** Apply operations without recording (redo). */
  replay(ops: readonly Op[]): void {
    for (const op of ops) this.apply(op);
  }

  /** Apply the inverse operations in reverse order without recording (undo, rollback). */
  revert(ops: readonly Op[]): void {
    for (let i = ops.length - 1; i >= 0; i--) this.apply(inverse(ops[i]!));
  }

  // ---------------------------------------------------------------- changing

  /** Create an element owned by `owner` in containment `role`. Returns its id. */
  create(mcName: string, owner: string, role: string, props: Record<string, unknown> = {}, index?: number): string {
    const mc = metaclass(mcName);
    if (mc.abstract) throw new ModelError(`추상 요소 종류는 만들 수 없습니다: ${mcName}`);
    const ownerData = this.data(owner);
    this.checkContainment(ownerData, role, mcName, 1);
    for (const [key, value] of Object.entries(props)) this.checkValue(mc, key, value, true);
    const list = ownerData.children[role] ?? [];
    const at = { owner, role, index: index ?? list.length };
    if (at.index < 0 || at.index > list.length) throw new ModelError("잘못된 위치입니다.");
    const id = newId();
    const data: ElementData = { id, mc: mcName, owner, role, props: clone(props), children: {} };
    this.record({ op: "insert", at, subtree: [data] });
    return id;
  }

  /** Set (or with undefined, clear) an attribute or reference. */
  set(id: string, key: string, value: unknown): void {
    const data = this.data(id);
    this.checkValue(metaclass(data.mc), key, value, true);
    const before = data.props[key];
    if (sameValue(before, value)) return;
    this.record({ op: "set", id, key, before: clone(before), after: clone(value) });
  }

  setExt(id: string, key: string, value: unknown): void {
    const before = this.data(id).ext?.[key];
    if (sameValue(before, value)) return;
    this.record({ op: "ext", id, key, before: clone(before), after: clone(value) });
  }

  /** Move an element to another owner/role, or to another position in the same list. */
  move(id: string, owner: string, role: string, index?: number): void {
    const data = this.data(id);
    if (data.owner === undefined || data.role === undefined) throw new ModelError("최상위 요소는 옮길 수 없습니다.");
    for (const inner of this.subtree(id)) {
      if (inner === owner) throw new ModelError("요소를 자기 안으로 옮길 수 없습니다.");
    }
    const ownerData = this.data(owner);
    const sameList = data.owner === owner && data.role === role;
    this.checkContainment(ownerData, role, data.mc, sameList ? 0 : 1);
    const fromList = this.data(data.owner).children[data.role]!;
    const from = { owner: data.owner, role: data.role, index: fromList.indexOf(id) };
    const targetLength = (ownerData.children[role]?.length ?? 0) - (sameList ? 1 : 0);
    const to = { owner, role, index: Math.max(0, Math.min(index ?? targetLength, targetLength)) };
    if (sameList && to.index === from.index) return;
    this.record({ op: "move", id, from, to });
  }

  /**
   * Delete elements with everything they own. Elements that depend on them
   * (views, relationships, messages, ...) are deleted as the metamodel's
   * cascade rules say; other references to them are cleared.
   * Returns the ids of all deleted elements.
   */
  delete(...ids: string[]): Set<string> {
    const doomed = new Set<string>();
    const queue = [...ids];
    const ctx: CascadeContext = {
      metaclassOf: (id) => findMetaclass(this.elements.get(id)?.mc ?? ""),
      ownerOf: (id) => this.elements.get(id)?.owner,
    };
    while (queue.length) {
      const id = queue.pop()!;
      if (doomed.has(id) || !this.elements.has(id)) continue;
      if (id === this.rootId) throw new ModelError("프로젝트 자체는 삭제할 수 없습니다.");
      for (const inner of this.subtree(id)) {
        doomed.add(inner);
        for (const { id: referrer, key } of this.referrers(inner)) {
          if (doomed.has(referrer)) continue;
          const feature = metaclass(this.data(referrer).mc).features.get(key) as RefFeature | undefined;
          const cascade = feature?.cascade;
          const victim = cascade === "delete" ? referrer : typeof cascade === "function" ? cascade(ctx, referrer) : null;
          if (victim !== null) queue.push(victim);
        }
      }
    }
    // Clear references held by survivors.
    for (const id of doomed) {
      for (const { id: referrer, key } of this.referrers(id)) {
        if (doomed.has(referrer) || !this.elements.has(referrer)) continue;
        const value = this.data(referrer).props[key];
        // Recorded directly: the remaining ids may point at data an imported file left unresolved.
        const after = Array.isArray(value) ? value.filter((v) => v !== id) : value === id ? undefined : value;
        if (!sameValue(value, after)) this.record({ op: "set", id: referrer, key, before: clone(value), after });
      }
    }
    // Remove the top-most doomed elements, last position first so indexes stay valid.
    const tops = [...doomed].filter((id) => !doomed.has(this.data(id).owner ?? ""));
    const slots = tops.map((id) => this.slotOf(id)).sort(compareSlotsDescending);
    for (const at of slots) {
      const id = this.data(at.owner).children[at.role]![at.index]!;
      this.record({ op: "remove", at, subtree: [...this.subtree(id)].map((x) => clone(this.data(x))) });
    }
    return doomed;
  }

  /** Mutable record (internal). */
  private rec(id: string): ElementData {
    const data = this.elements.get(id);
    if (!data) throw new ModelError(`요소를 찾을 수 없습니다: ${id}`);
    return data;
  }

  slotOf(id: string): Slot {
    const data = this.data(id);
    if (data.owner === undefined || data.role === undefined) throw new ModelError("최상위 요소입니다.");
    return { owner: data.owner, role: data.role, index: this.data(data.owner).children[data.role]!.indexOf(id) };
  }

  // ---------------------------------------------------------------- checks

  private checkValue(mc: MetaClass, key: string, value: unknown, strictRefs: boolean): void {
    const feature: Feature | undefined = mc.features.get(key);
    if (!feature || feature.kind === "contains") throw new ModelError(`${mc.name}에는 ${key} 속성이 없습니다.`);
    if (feature.kind === "attr") {
      const problem = checkAttr(feature, value);
      if (problem) throw new ModelError(`${mc.name}.${key}: ${problem}`);
      return;
    }
    if (value === undefined) return;
    const ids = feature.many ? value : [value];
    if (!Array.isArray(ids) || !ids.every((v) => typeof v === "string" && v.length > 0)) {
      throw new ModelError(`${mc.name}.${key}: 요소 참조${feature.many ? " 목록" : ""}이어야 합니다`);
    }
    if (!strictRefs) return;
    for (const target of ids as string[]) {
      const data = this.elements.get(target);
      if (!data) throw new ModelError(`${mc.name}.${key}: 참조한 요소가 없습니다 (${target})`);
      if (!metaclass(data.mc).isKindOf(feature.target)) {
        throw new ModelError(`${mc.name}.${key}에는 ${feature.target} 요소만 지정할 수 있습니다 (${data.mc}).`);
      }
    }
  }

  private checkContainment(owner: ElementData, role: string, childMc: string, adding: number): void {
    const feature = metaclass(owner.mc).features.get(role);
    if (feature?.kind !== "contains") throw new ModelError(`${owner.mc}에는 ${role} 소유 관계가 없습니다.`);
    if (!metaclass(childMc).isKindOf((feature as ContainsFeature).target)) {
      throw new ModelError(`${owner.mc}.${role}에는 ${childMc} 요소를 둘 수 없습니다.`);
    }
    if (!feature.many && (owner.children[role]?.length ?? 0) + adding > 1) {
      throw new ModelError(`${owner.mc}.${role}에는 요소를 하나만 둘 수 있습니다.`);
    }
  }

  // ---------------------------------------------------------------- applying primitive operations

  private apply(op: Op): void {
    switch (op.op) {
      case "set": {
        const data = this.rec(op.id);
        this.indexRefs(data, false);
        if (op.after === undefined) delete data.props[op.key];
        else data.props[op.key] = clone(op.after);
        this.indexRefs(data, true);
        return;
      }
      case "ext": {
        const data = this.rec(op.id);
        if (op.after === undefined) {
          if (data.ext) delete data.ext[op.key];
        } else (data.ext ??= {})[op.key] = clone(op.after);
        return;
      }
      case "insert": {
        const [root, ...rest] = op.subtree;
        const list = (this.rec(op.at.owner).children[op.at.role] ??= []);
        list.splice(op.at.index, 0, root!.id);
        for (const record of [root!, ...rest]) {
          const data = clone(record);
          data.children = {};
          this.elements.set(data.id, data);
        }
        for (const record of rest) (this.rec(record.owner!).children[record.role!] ??= []).push(record.id);
        for (const record of op.subtree) this.indexRefs(this.rec(record.id), true);
        return;
      }
      case "remove": {
        const list = this.rec(op.at.owner).children[op.at.role]!;
        list.splice(op.at.index, 1);
        if (list.length === 0) delete this.rec(op.at.owner).children[op.at.role];
        for (const record of op.subtree) {
          this.indexRefs(this.rec(record.id), false);
          this.elements.delete(record.id);
        }
        return;
      }
      case "move": {
        const fromOwner = this.rec(op.from.owner);
        const fromList = fromOwner.children[op.from.role]!;
        fromList.splice(op.from.index, 1);
        if (fromList.length === 0) delete fromOwner.children[op.from.role];
        const toList = (this.rec(op.to.owner).children[op.to.role] ??= []);
        toList.splice(op.to.index, 0, op.id);
        const data = this.rec(op.id);
        data.owner = op.to.owner;
        data.role = op.to.role;
        return;
      }
    }
  }

  private indexRefs(data: ElementData, add: boolean): void {
    const features = findMetaclass(data.mc)?.features;
    if (!features) return;
    for (const [key, value] of Object.entries(data.props)) {
      if (features.get(key)?.kind !== "ref") continue;
      for (const target of Array.isArray(value) ? value : [value]) {
        if (typeof target !== "string") continue;
        let byReferrer = this.referrersOf.get(target);
        if (add) {
          if (!byReferrer) this.referrersOf.set(target, (byReferrer = new Map()));
          let keys = byReferrer.get(data.id);
          if (!keys) byReferrer.set(data.id, (keys = new Set()));
          keys.add(key);
        } else if (byReferrer) {
          const keys = byReferrer.get(data.id);
          keys?.delete(key);
          if (keys?.size === 0) byReferrer.delete(data.id);
          if (byReferrer.size === 0) this.referrersOf.delete(target);
        }
      }
    }
  }
}

function compareSlotsDescending(a: Slot, b: Slot): number {
  if (a.owner !== b.owner) return a.owner < b.owner ? 1 : -1;
  if (a.role !== b.role) return a.role < b.role ? 1 : -1;
  return b.index - a.index;
}

/** Structural equality for JSON-like values. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((item, i) => sameValue(item, bb[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
