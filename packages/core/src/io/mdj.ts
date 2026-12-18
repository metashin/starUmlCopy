/**
 * .mdj import/export adapter (docs/04_UML데이터모델정의서.md, section 7).
 *
 * Works only from the JSON structure visible in .mdj files. Known element
 * types are converted to FreeModeler's UML model; everything else is kept:
 *  - unknown element types become Opaque elements holding their raw JSON,
 *  - unknown keys of known elements (and nested sub-views) stay raw in ext.mdj,
 *  - key order and the position in the owner's list are remembered.
 * On export, a key whose model value did not change since import is written
 * back exactly as it was read, so a file opened and saved without edits is
 * byte-for-byte identical.
 */
import { splitOperands } from "../diagram/arrange.ts";
import { ModelError } from "../errors.ts";
import { checkAttr, metaclass } from "../model/metamodel.ts";
import { formatMultiplicity, parseMultiplicity } from "../model/multiplicity.ts";
import { type ElementData, Repository, sameValue } from "../model/repository.ts";

type Raw = unknown;
type RawObject = Record<string, unknown>;

interface MdjExt {
  type: string;
  /** Original keys in order (without _type, _id, _parent). */
  keys?: string[];
  /** Raw values of non-children keys. */
  raw?: RawObject;
  /** Model values of mapped keys right after import (to detect edits). */
  imported?: Record<string, unknown[]>;
  /** Where the element was in its owner: key and index. */
  slot?: { key: string; index: number };
  /** Opaque elements: the complete original object. */
  object?: RawObject;
}

/** Read access shared by import (records) and export (repository). */
interface Lookup {
  props(id: string): Record<string, unknown>;
  mc(id: string): string | undefined;
  ext(id: string): MdjExt | undefined;
  owner(id: string): string | undefined;
  children(id: string, role: string): readonly string[];
}

interface KeySpec {
  /** (element, feature) pairs this key represents. */
  covers(id: string, look: Lookup): Array<[string, string]>;
  /** Read a raw value into the model. May defer work until all elements exist. */
  read(raw: Raw, data: ElementData, ctx: ImportContext): void;
  /** Raw value for the current model state; undefined = leave the key out. */
  write(id: string, look: Lookup): Raw | undefined;
}

interface ImportContext {
  records: Map<string, ElementData>;
  /** Ids nested inside a mapped view (sub-views) → the view element. */
  alias: Map<string, string>;
  deferred: Array<() => void>;
}

// ---------------------------------------------------------------- key specs

const isRef = (raw: Raw): raw is { $ref: string } =>
  typeof raw === "object" && raw !== null && typeof (raw as RawObject).$ref === "string";

function attr(feature: string): KeySpec {
  return {
    covers: (id) => [[id, feature]],
    read(raw, data) {
      const def = metaclass(data.mc).features.get(feature);
      if (def?.kind === "attr" && raw !== undefined && checkAttr(def, raw) === null) data.props[feature] = raw;
    },
    write: (id, look) => look.props(id)[feature],
  };
}

function reference(feature: string, viaAlias = false): KeySpec {
  return {
    covers: (id) => [[id, feature]],
    read(raw, data, ctx) {
      if (!isRef(raw)) return;
      if (viaAlias) ctx.deferred.push(() => (data.props[feature] = ctx.alias.get(raw.$ref) ?? raw.$ref));
      else data.props[feature] = raw.$ref;
    },
    write(id, look) {
      const target = look.props(id)[feature];
      return typeof target === "string" ? { $ref: target } : undefined;
    },
  };
}

const typeKey: KeySpec = {
  covers: (id) => [
    [id, "type"],
    [id, "typeName"],
  ],
  read(raw, data) {
    if (isRef(raw)) data.props.type = raw.$ref;
    else if (typeof raw === "string") data.props.typeName = raw;
  },
  write(id, look) {
    const { type, typeName } = look.props(id);
    return typeof type === "string" ? { $ref: type } : typeName;
  },
};

const multiplicityKey: KeySpec = {
  covers: (id) => [
    [id, "lower"],
    [id, "upper"],
  ],
  read(raw, data) {
    const parsed = typeof raw === "string" ? parseMultiplicity(raw) : null;
    if (parsed) Object.assign(data.props, parsed);
  },
  write(id, look) {
    const { lower, upper } = look.props(id);
    return formatMultiplicity(lower as number | undefined, upper as number | undefined);
  },
};

const navigableKey: KeySpec = {
  covers: (id) => [[id, "navigability"]],
  read(raw, data) {
    if (raw === true || raw === "navigable") data.props.navigability = "navigable";
    else if (raw === false || raw === "nonnavigable") data.props.navigability = "nonnavigable";
    else if (raw === "unspecified") data.props.navigability = "unspecified";
  },
  write: (id, look) => look.props(id).navigability,
};

/** The other end of the association that owns `end`. */
function oppositeEnd(end: string, look: Lookup): string | undefined {
  const owner = look.owner(end);
  const ends = owner === undefined ? [] : look.children(owner, "ownedEnd");
  return ends.length === 2 ? ends.find((e) => e !== end) : undefined;
}

/**
 * .mdj puts the aggregation on the end at the whole (where the diamond is drawn);
 * UML 2.5.1 (11.5.4) puts it on the opposite end, the one typed by the part.
 */
const endAggregationKey: KeySpec = {
  covers(id, look) {
    const other = oppositeEnd(id, look);
    return other === undefined ? [] : [[other, "aggregation"]];
  },
  read(raw, data, ctx) {
    if (typeof raw !== "string" || !["none", "shared", "composite"].includes(raw)) return;
    ctx.deferred.push(() => {
      const other = oppositeEnd(data.id, recordLookup(ctx.records));
      if (other !== undefined) ctx.records.get(other)!.props.aggregation = raw;
    });
  },
  write(id, look) {
    const other = oppositeEnd(id, look);
    return other === undefined ? undefined : look.props(other).aggregation;
  },
};

const pointsKey: KeySpec = {
  covers: (id) => [[id, "points"]],
  read(raw, data) {
    if (typeof raw !== "string") return;
    const points: number[][] = [];
    for (const pair of raw.split(";")) {
      const [x, y] = pair.split(":").map(Number);
      if (pair.includes(":") && Number.isFinite(x) && Number.isFinite(y)) points.push([x!, y!]);
    }
    data.props.points = points;
  },
  write(id, look) {
    const points = look.props(id).points;
    return Array.isArray(points) ? points.map(([x, y]) => `${Math.round(x)}:${Math.round(y)}`).join(";") : undefined;
  },
};

/** Id of the vertical line part of a lifeline view (messages attach to it in .mdj). */
function linePartId(view: string, look: Lookup): string {
  const raw = look.ext(view)?.raw?.linePart;
  return isRef(raw) ? raw.$ref : `${view}-line`;
}

/** Where an edge end attaches in .mdj: message lines attach to the lifeline's line part. */
function attachPoint(edge: string, view: string, look: Lookup): string {
  const element = look.props(edge).element;
  const isMessage = typeof element === "string" && look.mc(element) === "Message";
  return isMessage && look.props(view).notation === "lifeline" ? linePartId(view, look) : view;
}

function edgeEnd(feature: "source" | "target"): KeySpec {
  return {
    ...reference(feature, true),
    write(id, look) {
      const view = look.props(id)[feature];
      return typeof view === "string" ? { $ref: attachPoint(id, view, look) } : undefined;
    },
  };
}

type Options = Record<string, unknown>;
const optionsOf = (look: Lookup, id: string): Options => (look.props(id).options as Options | undefined) ?? {};

/** A boolean view flag kept in Shape.options (e.g. suppressAttributes). */
function optionKey(name: string): KeySpec {
  return {
    covers: (id) => [[id, "options"]],
    read(raw, data) {
      if (typeof raw === "boolean") data.props.options = { ...(data.props.options as Options | undefined), [name]: raw };
    },
    write: (id, look) => optionsOf(look, id)[name],
  };
}

/** stereotypeDisplay "icon" draws an interface as a circle (lollipop). */
const stereotypeDisplayKey: KeySpec = {
  covers: (id) => [[id, "notation"]],
  read(raw, data) {
    if (raw === "icon" && data.props.notation === "interface.box") data.props.notation = "interface.ball";
  },
  write(id, look) {
    const notation = look.props(id).notation;
    return typeof notation === "string" && notation.endsWith(".ball") ? "icon" : "label";
  },
};

/** Lifeline views keep their line part in subViews; its length is Shape.options.lineLength. */
const lifelineSubViewsKey: KeySpec = {
  covers: (id) => [
    [id, "x"],
    [id, "y"],
    [id, "w"],
    [id, "h"],
    [id, "options"],
  ],
  read(raw, data) {
    const line = Array.isArray(raw) ? raw.find((v) => isElement(v) && v._type === "UMLLinePartView") : undefined;
    if (line && Number.isInteger(line.height)) data.props.options = { ...(data.props.options as Options | undefined), lineLength: line.height };
  },
  write(id, look) {
    const raw = look.ext(id)?.raw?.subViews;
    if (!Array.isArray(raw)) return undefined;
    const { x = 0, y = 0, w = 0, h = 0 } = look.props(id) as Record<string, number>;
    const length = optionsOf(look, id).lineLength;
    return raw.map((v) =>
      isElement(v) && v._type === "UMLLinePartView"
        ? { ...v, left: Math.round(x + w / 2), top: y + h, ...(typeof length === "number" ? { height: length } : {}) }
        : v,
    );
  },
};

/** Operand heights of a fragment view, from Shape.options.operandHeights. */
function fragmentOperandHeights(id: string, look: Lookup): number[] {
  const p = look.props(id);
  const element = typeof p.element === "string" ? p.element : undefined;
  const n = element !== undefined ? look.children(element, "operand").length : 1;
  const saved = optionsOf(look, id).operandHeights;
  return splitOperands(Number(p.h ?? 0), n, Array.isArray(saved) ? saved : []);
}

const isOperandCompartment = (v: Raw): v is RawObject => isElement(v) && v._type === "UMLInteractionOperandCompartmentView";
const isOperandView = (v: Raw): v is RawObject => isElement(v) && v._type === "UMLInteractionOperandView";

/** Combined fragment views keep one sub-view per operand; their heights are Shape.options.operandHeights. */
const fragmentSubViewsKey: KeySpec = {
  covers: (id) => [
    [id, "x"],
    [id, "y"],
    [id, "w"],
    [id, "h"],
    [id, "options"],
  ],
  read(raw, data) {
    const compartment = Array.isArray(raw) ? raw.find(isOperandCompartment) : undefined;
    const operands = Array.isArray(compartment?.subViews) ? compartment.subViews.filter(isOperandView) : [];
    const heights = operands.map((v) => v.height);
    if (heights.length > 1 && heights.every((h) => typeof h === "number" && Number.isFinite(h) && h > 0)) {
      data.props.options = { ...(data.props.options as Options | undefined), operandHeights: (heights as number[]).slice(0, -1) };
    }
  },
  write(id, look) {
    const raw = look.ext(id)?.raw?.subViews;
    if (!Array.isArray(raw)) return undefined;
    const { x = 0, y = 0, w = 0 } = look.props(id) as Record<string, number>;
    const heights = fragmentOperandHeights(id, look);
    return raw.map((v) => {
      if (!isOperandCompartment(v) || !Array.isArray(v.subViews)) return v;
      let top = y;
      let i = 0;
      const subViews = v.subViews.map((o) => {
        if (!isOperandView(o) || i >= heights.length) return o;
        const h = heights[i++]!;
        const out = { ...o, left: x, top: Math.round(top), width: w, height: Math.round(h) };
        top += h;
        return out;
      });
      return { ...v, subViews };
    });
  },
};

// ---------------------------------------------------------------- type table

interface TypeSpec {
  mc: string;
  keys: Record<string, KeySpec>;
  /** Keys holding owned elements → role; "*" picks the role from the child's kind. */
  children?: Record<string, string>;
  /** Single-valued child keys of an ordered role: key → index in that role. */
  single?: Record<string, number>;
  /** Fixed property values for elements of this .mdj type (e.g. diagram kind). */
  fixed?: Record<string, unknown>;
}

const named = { name: attr("name"), visibility: attr("visibility") };
const classifierKeys = { ...named, isAbstract: attr("isAbstract"), isLeaf: attr("isLeaf") };
const classifierChildren = { ownedElements: "*", attributes: "ownedAttribute", operations: "ownedOperation" };
const multiplicityElement = { multiplicity: multiplicityKey, isOrdered: attr("isOrdered"), isUnique: attr("isUnique") };
const propertyKeys = {
  ...named,
  ...multiplicityElement,
  isStatic: attr("isStatic"),
  isReadOnly: attr("isReadOnly"),
  isDerived: attr("isDerived"),
  isID: attr("isID"),
  isLeaf: attr("isLeaf"),
  defaultValue: attr("defaultValue"),
};
const shapeKeys = {
  model: reference("element"),
  left: attr("x"),
  top: attr("y"),
  width: attr("w"),
  height: attr("h"),
};
const edgeKeys = {
  model: reference("element"),
  tail: edgeEnd("source"),
  head: edgeEnd("target"),
  points: pointsKey,
};
const boxKeys = {
  ...shapeKeys,
  suppressAttributes: optionKey("suppressAttributes"),
  suppressOperations: optionKey("suppressOperations"),
  suppressLiterals: optionKey("suppressLiterals"),
  stereotypeDisplay: stereotypeDisplayKey,
};

const TYPES: Record<string, TypeSpec> = {
  Project: { mc: "Project", keys: { name: attr("name") }, children: { ownedElements: "*" } },
  UMLModel: { mc: "Model", keys: named, children: { ownedElements: "*" } },
  UMLPackage: { mc: "Package", keys: named, children: { ownedElements: "*" } },
  UMLClass: { mc: "Class", keys: { ...classifierKeys, isActive: attr("isActive") }, children: classifierChildren },
  UMLInterface: { mc: "Interface", keys: classifierKeys, children: classifierChildren },
  UMLDataType: { mc: "DataType", keys: classifierKeys, children: classifierChildren },
  UMLPrimitiveType: { mc: "PrimitiveType", keys: classifierKeys, children: classifierChildren },
  UMLEnumeration: {
    mc: "Enumeration",
    keys: classifierKeys,
    children: { ...classifierChildren, literals: "ownedLiteral" },
  },
  UMLEnumerationLiteral: { mc: "EnumerationLiteral", keys: named },
  UMLSignal: { mc: "Signal", keys: classifierKeys, children: { ownedElements: "*", attributes: "ownedAttribute" } },
  UMLAttribute: { mc: "Property", keys: { ...propertyKeys, type: typeKey, aggregation: attr("aggregation") } },
  UMLAssociationEnd: {
    mc: "Property",
    keys: { ...propertyKeys, reference: reference("type"), navigable: navigableKey, aggregation: endAggregationKey },
  },
  UMLOperation: {
    mc: "Operation",
    keys: {
      ...named,
      isStatic: attr("isStatic"),
      isAbstract: attr("isAbstract"),
      isQuery: attr("isQuery"),
      isLeaf: attr("isLeaf"),
      concurrency: attr("concurrency"),
    },
    children: { parameters: "ownedParameter" },
  },
  UMLParameter: {
    mc: "Parameter",
    keys: { ...named, ...multiplicityElement, type: typeKey, direction: attr("direction"), defaultValue: attr("defaultValue") },
  },
  UMLGeneralization: {
    mc: "Generalization",
    keys: { name: attr("name"), source: reference("specific"), target: reference("general") },
  },
  UMLInterfaceRealization: {
    mc: "InterfaceRealization",
    keys: { ...named, source: reference("implementingClassifier"), target: reference("contract") },
  },
  UMLDependency: { mc: "Dependency", keys: { ...named, source: reference("client"), target: reference("supplier") } },
  UMLRealization: { mc: "Realization", keys: { ...named, source: reference("client"), target: reference("supplier") } },
  UMLAssociation: { mc: "Association", keys: named, children: { ownedElements: "*" }, single: { end1: 0, end2: 1 } },
  UMLCollaboration: { mc: "Collaboration", keys: classifierKeys, children: { ownedElements: "*", attributes: "ownedAttribute" } },
  UMLInteraction: {
    mc: "Interaction",
    keys: named,
    children: { ownedElements: "*", participants: "lifeline", messages: "message", fragments: "fragment" },
  },
  UMLLifeline: { mc: "Lifeline", keys: { ...named, represent: reference("represents") } },
  UMLMessage: {
    mc: "Message",
    keys: {
      ...named,
      messageSort: attr("messageSort"),
      source: reference("sender"),
      target: reference("receiver"),
      signature: reference("signature"),
      arguments: attr("argumentText"),
      assignmentTarget: attr("assignmentTarget"),
    },
  },
  UMLCombinedFragment: {
    mc: "CombinedFragment",
    keys: { ...named, interactionOperator: attr("interactionOperator") },
    children: { operands: "operand" },
  },
  UMLInteractionOperand: { mc: "InteractionOperand", keys: { ...named, guard: attr("guard") } },
  UMLClassDiagram: {
    mc: "Diagram",
    keys: { name: attr("name"), defaultDiagram: attr("isDefault") },
    children: { ownedViews: "*" },
    fixed: { kind: "class" },
  },
  UMLSequenceDiagram: {
    mc: "Diagram",
    keys: { name: attr("name"), defaultDiagram: attr("isDefault") },
    children: { ownedViews: "*" },
    fixed: { kind: "sequence" },
  },
  UMLNoteView: { mc: "Shape", keys: { ...shapeKeys, text: attr("text") }, fixed: { notation: "note" } },
  UMLNoteLinkView: { mc: "Edge", keys: edgeKeys },
};

/** Node views: .mdj type → FreeModeler notation name. */
const SHAPE_VIEWS: Record<string, string> = {
  UMLClassView: "class.box",
  UMLInterfaceView: "interface.box",
  UMLDataTypeView: "datatype.box",
  UMLPrimitiveTypeView: "primitivetype.box",
  UMLEnumerationView: "enumeration.box",
  UMLSignalView: "signal.box",
  UMLPackageView: "package",
  UMLModelView: "model",
  UMLSeqLifelineView: "lifeline",
  UMLCombinedFragmentView: "fragment",
};
for (const [type, notation] of Object.entries(SHAPE_VIEWS)) {
  const keys = notation.endsWith(".box")
    ? boxKeys
    : notation === "lifeline"
      ? { ...shapeKeys, subViews: lifelineSubViewsKey }
      : notation === "fragment"
        ? { ...shapeKeys, subViews: fragmentSubViewsKey }
        : shapeKeys;
  TYPES[type] = { mc: "Shape", keys, fixed: { notation } };
}
for (const type of [
  "UMLGeneralizationView",
  "UMLInterfaceRealizationView",
  "UMLDependencyView",
  "UMLRealizationView",
  "UMLAssociationView",
  "UMLSeqMessageView",
]) {
  TYPES[type] = { mc: "Edge", keys: edgeKeys };
}

/** Roles filled from the generic "ownedElements"/"ownedViews" keys, in order of preference. */
const GENERIC_ROLES = [
  "packagedElement",
  "views",
  "generalization",
  "interfaceRealization",
  "ownedRelationship",
  "ownedBehavior",
  "nestedClassifier",
  "ownedDiagram",
  "ownedComment",
];

function genericRole(ownerMc: string, childMc: string): string | undefined {
  const owner = metaclass(ownerMc);
  const child = metaclass(childMc);
  for (const role of GENERIC_ROLES) {
    const feature = owner.features.get(role);
    if (feature?.kind === "contains" && child.isKindOf(feature.target)) return role;
  }
  return undefined;
}

// ---------------------------------------------------------------- import

export interface MdjImportResult {
  repository: Repository;
  warnings: string[];
}

export function importMdj(text: string): MdjImportResult {
  let root: Raw;
  try {
    root = JSON.parse(text.replace(/^﻿/, ""));
  } catch (error) {
    throw new ModelError(`.mdj 파일을 읽을 수 없습니다 (JSON 오류: ${(error as Error).message}).`);
  }
  if (!isElement(root) || root._type !== "Project") throw new ModelError(".mdj 파일의 최상위 요소가 Project가 아닙니다.");

  const ctx: ImportContext = { records: new Map(), alias: new Map(), deferred: [] };
  const opaque = new Map<string, number>();
  const order: ElementData[] = [];

  const visit = (obj: RawObject, owner: ElementData | undefined, key: string | undefined, index: number): void => {
    const type = String(obj._type);
    const id = String(obj._id ?? "");
    if (!id) throw new ModelError(`.mdj 요소에 _id가 없습니다 (${type}).`);
    if (ctx.records.has(id)) throw new ModelError(`.mdj 요소 id가 중복되었습니다: ${id}`);
    const spec = TYPES[type];
    let role: string | undefined;
    if (owner && key) {
      const ownerSpec = TYPES[(owner.ext!.mdj as MdjExt).type]!;
      const declared = ownerSpec.children?.[key] ?? (ownerSpec.single?.[key] !== undefined ? "ownedEnd" : undefined);
      role = spec ? (declared === "*" ? genericRole(owner.mc, spec.mc) : declared) : undefined;
      const feature = role === undefined ? undefined : metaclass(owner.mc).features.get(role);
      if (feature?.kind !== "contains" || !spec || !metaclass(spec.mc).isKindOf(feature.target)) role = undefined;
    }
    if (owner && (!spec || !role)) {
      // Unknown type, or a known type where FreeModeler cannot place it: keep it verbatim.
      const data: ElementData = {
        id,
        mc: "Opaque",
        owner: owner.id,
        role: "ownedOpaque",
        props: {},
        children: {},
        ext: { mdj: { type, object: obj, slot: { key: key!, index } } satisfies MdjExt },
      };
      add(data);
      opaque.set(type, (opaque.get(type) ?? 0) + 1);
      return;
    }
    if (!spec) throw new ModelError(`알 수 없는 최상위 요소입니다: ${type}`);
    const ext: MdjExt = { type, keys: [], raw: {} };
    if (owner && key) ext.slot = { key, index };
    const data: ElementData = {
      id,
      mc: spec.mc,
      ...(owner ? { owner: owner.id, role: role! } : {}),
      props: { ...spec.fixed },
      children: {},
      ext: { mdj: ext },
    };
    add(data);
    const nested: Array<[string, RawObject, number]> = [];
    for (const [k, value] of Object.entries(obj)) {
      if (k === "_type" || k === "_id" || k === "_parent") continue;
      ext.keys!.push(k);
      if (spec.children?.[k] !== undefined && Array.isArray(value)) {
        value.forEach((child, i) => (isElement(child) ? nested.push([k, child, i]) : undefined));
      } else if (spec.single?.[k] !== undefined && isElement(value)) {
        nested.push([k, value, 0]);
      } else {
        ext.raw![k] = value;
        spec.keys[k]?.read(value, data, ctx);
      }
    }
    if (data.mc === "Shape" || data.mc === "Edge") {
      for (const inner of nestedIds(ext.raw)) ctx.alias.set(inner, id);
    }
    // Ends of an association are stored in end1, end2 order.
    nested.sort((a, b) => (spec.single?.[a[0]] ?? -1) - (spec.single?.[b[0]] ?? -1));
    for (const [k, child, i] of nested) visit(child, data, k, i);
  };

  const add = (data: ElementData): void => {
    ctx.records.set(data.id, data);
    order.push(data);
    if (data.owner !== undefined) (ctx.records.get(data.owner)!.children[data.role!] ??= []).push(data.id);
  };

  visit(root, undefined, undefined, 0);
  for (const task of ctx.deferred) task();

  // Remember the model values of mapped keys, to write untouched keys back verbatim.
  const look = recordLookup(ctx.records);
  for (const data of order) {
    const ext = data.ext?.mdj as MdjExt;
    const spec = TYPES[ext.type];
    if (!spec || !ext.raw) continue;
    ext.imported = {};
    // Also for keys the file did not have: such a key is only added once its value changes.
    for (const [k, keySpec] of Object.entries(spec.keys)) {
      ext.imported[k] = keySpec.covers(data.id, look).map(([eid, f]) => ctx.records.get(eid)?.props[f]);
    }
  }

  const warnings = [...opaque].map(([type, n]) => `FreeModeler가 아직 다루지 않는 요소 ${type} ${n}개는 그대로 보존합니다.`);
  return { repository: Repository.fromElements(order), warnings };
}

function isElement(value: Raw): value is RawObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as RawObject)._type === "string";
}

function* nestedIds(value: Raw): Generator<string> {
  if (Array.isArray(value)) for (const item of value) yield* nestedIds(item);
  else if (typeof value === "object" && value !== null) {
    if (isElement(value) && typeof value._id === "string") yield value._id;
    for (const item of Object.values(value)) yield* nestedIds(item);
  }
}

function recordLookup(records: Map<string, ElementData>): Lookup {
  return {
    props: (id) => records.get(id)?.props ?? {},
    mc: (id) => records.get(id)?.mc,
    ext: (id) => records.get(id)?.ext?.mdj as MdjExt | undefined,
    owner: (id) => records.get(id)?.owner,
    children: (id, role) => records.get(id)?.children[role] ?? [],
  };
}

// ---------------------------------------------------------------- export

export interface MdjExportResult {
  text: string;
  warnings: string[];
}

/** .mdj type for an element created in FreeModeler. */
function mdjTypeOf(repo: Repository, id: string): string {
  const data = repo.data(id);
  if (data.mc === "Property") return data.owner && repo.isKindOf(data.owner, "Association") ? "UMLAssociationEnd" : "UMLAttribute";
  if (data.mc === "Diagram") return repo.get(id, "kind") === "sequence" ? "UMLSequenceDiagram" : "UMLClassDiagram";
  if (data.mc === "Shape") {
    const notation = repo.get<string>(id, "notation");
    const found = Object.entries(SHAPE_VIEWS).find(([, n]) => n === notation)?.[0];
    if (notation === "note") return "UMLNoteView";
    const element = repo.get<string | undefined>(id, "element");
    return found ?? `UML${element !== undefined && repo.has(element) ? repo.data(element).mc : "Class"}View`;
  }
  if (data.mc === "Edge") {
    const element = repo.get<string | undefined>(id, "element");
    if (element === undefined || !repo.has(element)) return "UMLNoteLinkView";
    return repo.data(element).mc === "Message" ? "UMLSeqMessageView" : `UML${repo.data(element).mc}View`;
  }
  if (data.mc === "Project") return "Project";
  return `UML${data.mc}`;
}

export function exportMdj(repo: Repository): MdjExportResult {
  const look: Lookup = {
    props: (id) => (repo.has(id) ? repo.data(id).props : {}),
    mc: (id) => (repo.has(id) ? repo.data(id).mc : undefined),
    ext: (id) => (repo.has(id) ? (repo.data(id).ext?.mdj as MdjExt | undefined) : undefined),
    owner: (id) => (repo.has(id) ? repo.owner(id) : undefined),
    children: (id, role) => (repo.has(id) ? repo.children(id, role) : []),
  };
  let newViews = 0;
  const exported = new Set<string>();

  /** Elements .mdj can hold: imported ones, and kinds whose structure is known from sample files. */
  const supportedCache = new Map<string, boolean>();
  const supported = (id: string): boolean => {
    const cached = supportedCache.get(id);
    if (cached !== undefined) return cached;
    const data = repo.data(id);
    const ext = data.ext?.mdj as MdjExt | undefined;
    let ok: boolean;
    if (data.mc === "Opaque" || ext?.type) ok = true;
    else if (data.mc === "Diagram") ok = ["class", "sequence", undefined].includes(repo.get<string | undefined>(id, "kind"));
    else if (data.mc === "Shape" || data.mc === "Edge") {
      const element = repo.get<string | undefined>(id, "element");
      ok = (element === undefined || !repo.has(element) || supported(element)) && TYPES[mdjTypeOf(repo, id)] !== undefined;
      if (ok && data.mc === "Edge") {
        ok = [repo.get<string | undefined>(id, "source"), repo.get<string | undefined>(id, "target")].every((v) => v === undefined || !repo.has(v) || supported(v));
      }
    } else ok = TYPES[mdjTypeOf(repo, id)] !== undefined && (data.owner === undefined || supported(data.owner));
    supportedCache.set(id, ok);
    return ok;
  };

  const exportElement = (id: string): RawObject => {
    exported.add(id);
    const data = repo.data(id);
    const ext = data.ext?.mdj as MdjExt | undefined;
    if (data.mc === "Opaque") {
      if (!ext?.object) throw new ModelError(`보존 데이터가 없는 요소입니다: ${id}`);
      return ext.object;
    }
    const type = ext?.type ?? mdjTypeOf(repo, id);
    const spec = TYPES[type];
    if (!spec) throw new ModelError(`.mdj로 저장할 수 없는 요소입니다: ${data.mc}`);
    if (!ext && (data.mc === "Shape" || data.mc === "Edge")) {
      const view = newView(repo, look, id, type);
      if (view) return view;
      newViews++;
    }
    const out: RawObject = { _type: type, _id: id };
    if (data.owner !== undefined) out._parent = { $ref: data.owner };
    const done = new Set<string>();
    const emit = (key: string, original: boolean): void => {
      done.add(key);
      if (spec.children?.[key] !== undefined) {
        const kids = childrenUnder(id, key, spec);
        if (original || kids.length) out[key] = kids.map(exportElement);
        return;
      }
      if (spec.single?.[key] !== undefined) {
        const kid = repo.children(id, "ownedEnd")[spec.single[key]!];
        if (kid !== undefined) out[key] = exportElement(kid);
        return;
      }
      const keySpec = spec.keys[key];
      if (!keySpec) {
        if (original) out[key] = ext!.raw![key];
        return;
      }
      const current = keySpec.covers(id, look).map(([eid, f]) => look.props(eid)[f]);
      if (ext?.imported?.[key] && sameValue(current, ext.imported[key])) {
        if (original) out[key] = ext.raw![key];
        return;
      }
      const fresh = keySpec.write(id, look);
      if (fresh !== undefined) out[key] = fresh;
    };
    for (const key of ext?.keys ?? []) emit(key, true);
    for (const key of [...Object.keys(spec.keys), ...Object.keys(spec.children ?? {}), ...Object.keys(spec.single ?? {})]) {
      if (!done.has(key)) emit(key, false);
    }
    return out;
  };

  /** Owned elements written under `key`: imported ones by their remembered slot, new ones by role. */
  const childrenUnder = (id: string, key: string, spec: TypeSpec): string[] => {
    const picked: Array<{ id: string; role: string; at: number; seq: number }> = [];
    let seq = 0;
    for (const role of Object.keys(repo.data(id).children)) {
      for (const child of repo.children(id, role)) {
        const ext = repo.data(child).ext?.mdj as MdjExt | undefined;
        const childKey = ext?.slot?.key ?? keyForRole(spec, role);
        if (childKey === key && supported(child)) picked.push({ id: child, role, at: ext?.slot?.index ?? Number.POSITIVE_INFINITY, seq: seq++ });
      }
    }
    const roles = new Set(picked.map((p) => p.role));
    if (roles.size > 1) picked.sort((a, b) => a.at - b.at || a.seq - b.seq);
    return picked.map((p) => p.id);
  };

  const text = JSON.stringify(exportElement(repo.rootId), null, "\t");
  const warnings = newViews
    ? [`FreeModeler에서 새로 만든 도형 중 ${newViews}개는 위치와 연결 정보만 저장됩니다 (보조 표시 정보 형식을 아직 모르는 종류).`]
    : [];
  // Top-most elements left out (their owned elements go with them).
  const skipped = new Map<string, number>();
  for (const record of repo.snapshot()) {
    if (exported.has(record.id) || record.owner === undefined || !exported.has(record.owner)) continue;
    const label = record.mc === "Diagram" ? `${repo.get<string>(record.id, "kind") ?? ""} 다이어그램` : record.mc;
    skipped.set(label, (skipped.get(label) ?? 0) + 1);
  }
  if (skipped.size) {
    const list = [...skipped].map(([mc, n]) => `${mc} ${n}개`).join(", ");
    warnings.push(`.mdj 형식으로 저장하지 못한 항목이 있습니다: ${list}. 모든 내용을 보존하려면 .fmproj로 저장하세요.`);
  }
  return { text, warnings };
}

function keyForRole(spec: TypeSpec, role: string): string | undefined {
  for (const [key, declared] of Object.entries(spec.children ?? {})) {
    if (declared === role) return key;
  }
  if (!GENERIC_ROLES.includes(role)) return undefined;
  return Object.entries(spec.children ?? {}).find(([, declared]) => declared === "*")?.[0];
}

// ---------------------------------------------------------------- new views

/**
 * Complete .mdj view objects for shapes and lines created in FreeModeler, with
 * the sub-views (compartments, labels) the format expects. Sub-view ids are
 * derived from the view id so repeated saves give the same file.
 * Returns undefined for kinds without a known layout.
 */
function newView(repo: Repository, look: Lookup, id: string, type: string): RawObject | undefined {
  const p = repo.data(id).props as Record<string, unknown>;
  const element = typeof p.element === "string" ? p.element : undefined;
  const model = element !== undefined ? { model: { $ref: element } } : {};
  const ref = ($ref: string) => ({ $ref });
  const parent = repo.owner(id)!;
  const geometry = { left: p.x ?? 0, top: p.y ?? 0, width: p.w ?? 0, height: p.h ?? 0 };
  const sub = (n: string) => `${id}-${n}`;
  const labels = (owner: string, names: readonly string[], edge: boolean, labelModel = model) =>
    names.map((n) => ({ _type: edge ? "EdgeLabelView" : "LabelView", _id: sub(n), _parent: ref(owner), ...(edge ? labelModel : {}) }));
  const nameCompartment = () => {
    const nc = sub("name");
    const names = ["stereotype", "nameLabel", "namespace", "property"];
    return {
      _type: "UMLNameCompartmentView",
      _id: nc,
      _parent: ref(id),
      ...model,
      subViews: labels(nc, names, false),
      stereotypeLabel: ref(sub("stereotype")),
      nameLabel: ref(sub("nameLabel")),
      namespaceLabel: ref(sub("namespace")),
      propertyLabel: ref(sub("property")),
    };
  };
  const head = { _type: type, _id: id, _parent: ref(parent), ...model };
  const options = (p.options as Options | undefined) ?? {};
  const flags = Object.fromEntries(
    ["suppressAttributes", "suppressOperations", "suppressLiterals"].filter((k) => options[k] !== undefined).map((k) => [k, options[k]]),
  );

  if (p.notation === "note") return { ...head, text: p.text ?? "", ...geometry };
  if (typeof p.notation === "string" && /\.(box|ball)$/.test(p.notation)) {
    const compartments = [
      ["attributeCompartment", "UMLAttributeCompartmentView"],
      ["operationCompartment", "UMLOperationCompartmentView"],
      ["receptionCompartment", "UMLReceptionCompartmentView"],
      ["templateParameterCompartment", "UMLTemplateParameterCompartmentView"],
    ] as const;
    return {
      ...head,
      subViews: [nameCompartment(), ...compartments.map(([key, t]) => ({ _type: t, _id: sub(key), _parent: ref(id), ...model, subViews: [] }))],
      ...geometry,
      ...(p.notation === "interface.ball" ? { stereotypeDisplay: "icon" } : {}),
      ...flags,
      nameCompartment: ref(sub("name")),
      ...Object.fromEntries(compartments.map(([key]) => [key, ref(sub(key))])),
    };
  }
  if (p.notation === "package" || p.notation === "model") {
    return { ...head, subViews: [nameCompartment()], ...geometry, nameCompartment: ref(sub("name")) };
  }
  if (p.notation === "lifeline") {
    const x = Number(p.x ?? 0), y = Number(p.y ?? 0), w = Number(p.w ?? 0), h = Number(p.h ?? 0);
    const line = {
      _type: "UMLLinePartView",
      _id: sub("line"),
      _parent: ref(id),
      ...model,
      left: Math.round(x + w / 2),
      top: y + h,
      width: 1,
      height: typeof options.lineLength === "number" ? options.lineLength : 200,
    };
    return { ...head, subViews: [nameCompartment(), line], ...geometry, stereotypeDisplay: "label", nameCompartment: ref(sub("name")), linePart: ref(sub("line")) };
  }
  if (p.notation === "fragment") {
    const compartment = sub("operands");
    const operands = element !== undefined ? repo.children(element, "operand") : [];
    const heights = fragmentOperandHeights(id, look);
    const tops = heights.map((_, i) => Number(p.y ?? 0) + heights.slice(0, i).reduce((a, b) => a + b, 0));
    const operandViews = operands.map((operand, i) => ({
      _type: "UMLInteractionOperandView",
      _id: sub(`operand${i}`),
      _parent: ref(compartment),
      model: ref(operand),
      subViews: [{ _type: "LabelView", _id: sub(`guard${i}`), _parent: ref(sub(`operand${i}`)) }],
      guardLabel: ref(sub(`guard${i}`)),
      left: p.x ?? 0,
      top: Math.round(tops[i] ?? 0),
      width: p.w ?? 0,
      height: Math.round(heights[i] ?? 0),
    }));
    return {
      ...head,
      subViews: [
        ...labels(id, ["nameLabel", "operator"], false),
        { _type: "UMLInteractionOperandCompartmentView", _id: compartment, _parent: ref(id), ...model, subViews: operandViews },
      ],
      ...geometry,
      nameLabel: ref(sub("nameLabel")),
      interactionOperatorLabel: ref(sub("operator")),
      operandCompartment: ref(compartment),
    };
  }
  if (repo.data(id).mc !== "Edge") return undefined;

  const ends = {
    head: typeof p.target === "string" ? ref(attachPoint(id, p.target, look)) : undefined,
    tail: typeof p.source === "string" ? ref(attachPoint(id, p.source, look)) : undefined,
  };
  const points = pointsKey.write(id, look) ?? "";
  const edgeLabels = ["nameLabel", "stereotypeLabel", "propertyLabel"] as const;
  const labelRefs = Object.fromEntries(edgeLabels.map((n) => [n, ref(sub(n))]));
  if (type === "UMLNoteLinkView") return { ...head, ...ends, lineStyle: 1, points };
  if (type === "UMLSeqMessageView") {
    const [, to] = (p.points as number[][] | undefined) ?? [];
    const sort = element !== undefined ? repo.get<string>(element, "messageSort") : "synchCall";
    const activation = {
      _type: "UMLActivationView",
      _id: sub("activation"),
      _parent: ref(id),
      ...model,
      ...(sort === "synchCall" ? {} : { visible: false }),
      left: Math.round((to?.[0] ?? 0) - 7),
      top: Math.round(to?.[1] ?? 0),
      width: 14,
      height: 30,
    };
    return {
      ...head,
      subViews: [...labels(id, edgeLabels, true), activation],
      ...ends,
      lineStyle: 0,
      points,
      ...labelRefs,
      activation: ref(sub("activation")),
    };
  }
  if (type === "UMLAssociationView" && element !== undefined) {
    const [end1, end2] = repo.children(element, "ownedEnd");
    const endViews = (side: "tail" | "head", end: string | undefined) => {
      const endModel = end !== undefined ? { model: ref(end) } : model;
      const names = ["RoleNameLabel", "PropertyLabel", "MultiplicityLabel"].map((n) => `${side}${n}`);
      const qualifiers = `${side}QualifiersCompartment`;
      return {
        views: [
          ...labels(id, names, true, endModel),
          { _type: "UMLQualifierCompartmentView", _id: sub(qualifiers), _parent: ref(id), ...endModel, subViews: [] },
        ],
        refs: Object.fromEntries([...names, qualifiers].map((n) => [n, ref(sub(n))])),
      };
    };
    const tail = endViews("tail", end1);
    const headEnd = endViews("head", end2);
    return {
      ...head,
      subViews: [...labels(id, edgeLabels, true), ...tail.views, ...headEnd.views],
      ...ends,
      lineStyle: 1,
      points,
      ...labelRefs,
      ...tail.refs,
      ...headEnd.refs,
    };
  }
  return { ...head, subViews: labels(id, edgeLabels, true), ...ends, lineStyle: 1, points, ...labelRefs };
}
