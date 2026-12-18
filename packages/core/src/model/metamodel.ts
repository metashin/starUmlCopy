/**
 * Metamodel declaration (docs/04_UML데이터모델정의서.md, section 3).
 *
 * A metaclass has a name, supers and features. Features are inherited; a
 * feature is an attribute (plain value), a reference (element id) or a
 * containment (owned child elements, stored as an ordered id list per role).
 */
import { ModelError } from "../errors.ts";

export type ScalarType = "string" | "boolean" | "integer" | "real" | "json";

export interface AttrFeature {
  readonly kind: "attr";
  readonly type: ScalarType | "enum";
  readonly values?: readonly string[];
  readonly default?: unknown;
}

/** Read-only view of the model given to cascade hooks. */
export interface CascadeContext {
  metaclassOf(id: string): MetaClass | undefined;
  ownerOf(id: string): string | undefined;
}

/**
 * What happens to the referring element when the referenced element is deleted:
 * - undefined: the reference is cleared
 * - "delete": the referring element is deleted too (e.g. a view of a deleted element)
 * - function: returns the id of an element to delete, or null to just clear the reference
 */
export type Cascade = "delete" | ((ctx: CascadeContext, referrer: string) => string | null);

export interface RefFeature {
  readonly kind: "ref";
  readonly target: string;
  readonly many: boolean;
  readonly cascade?: Cascade;
}

export interface ContainsFeature {
  readonly kind: "contains";
  readonly target: string;
  readonly many: boolean;
}

export type Feature = AttrFeature | RefFeature | ContainsFeature;

export interface MetaClass {
  readonly name: string;
  readonly abstract: boolean;
  /** Not a UML metaclass: a FreeModeler extension (Project, Diagram, Shape, ...). */
  readonly extension: boolean;
  /** Notation (diagram) data rather than model data. */
  readonly notation: boolean;
  readonly supers: readonly MetaClass[];
  /** Own and inherited features, inherited first. */
  readonly features: ReadonlyMap<string, Feature>;
  isKindOf(name: string): boolean;
}

export interface MetaClassSpec {
  abstract?: boolean;
  extension?: boolean;
  notation?: boolean;
  supers?: readonly MetaClass[];
  features?: Record<string, Feature>;
}

/** Keys used by the file formats themselves; no feature may use them. */
const RESERVED = new Set(["id", "mc", "owner", "role", "ext", "t"]);
const REGISTRY = new Map<string, MetaClass>();

export function meta(name: string, spec: MetaClassSpec = {}): MetaClass {
  if (REGISTRY.has(name)) throw new Error(`metaclass ${name} is defined twice`);
  const supers = spec.supers ?? [];
  const features = new Map<string, Feature>();
  const kinds = new Set<string>([name]);
  for (const sup of supers) {
    for (const [key, feature] of sup.features) {
      const existing = features.get(key);
      if (existing && existing !== feature) throw new Error(`${name}: feature ${key} inherited twice`);
      features.set(key, feature);
    }
    for (const kind of ancestry(sup)) kinds.add(kind);
  }
  for (const [key, feature] of Object.entries(spec.features ?? {})) {
    if (RESERVED.has(key)) throw new Error(`${name}: feature name ${key} is reserved`);
    if (features.has(key)) throw new Error(`${name}: feature ${key} redefined`);
    features.set(key, feature);
  }
  const mc: MetaClass = {
    name,
    abstract: spec.abstract ?? false,
    extension: spec.extension ?? false,
    notation: spec.notation ?? supers.some((s) => s.notation),
    supers,
    features,
    isKindOf: (other) => kinds.has(other),
  };
  REGISTRY.set(name, mc);
  return mc;
}

function ancestry(mc: MetaClass): string[] {
  return [mc.name, ...mc.supers.flatMap(ancestry)];
}

export function findMetaclass(name: string): MetaClass | undefined {
  return REGISTRY.get(name);
}

export function metaclass(name: string): MetaClass {
  const mc = REGISTRY.get(name);
  if (!mc) throw new ModelError(`알 수 없는 요소 종류입니다: ${name}`);
  return mc;
}

export function allMetaclasses(): MetaClass[] {
  return [...REGISTRY.values()];
}

// ------------------------------------------------------------------ feature builders

export const str = (def?: string): AttrFeature => ({ kind: "attr", type: "string", default: def });
export const bool = (def = false): AttrFeature => ({ kind: "attr", type: "boolean", default: def });
export const int = (def?: number): AttrFeature => ({ kind: "attr", type: "integer", default: def });
export const real = (def?: number): AttrFeature => ({ kind: "attr", type: "real", default: def });
export const json = (): AttrFeature => ({ kind: "attr", type: "json" });
export const enumOf = (values: readonly string[], def?: string): AttrFeature => ({
  kind: "attr",
  type: "enum",
  values,
  default: def,
});
export const ref = (target: string, options: { many?: boolean; cascade?: Cascade } = {}): RefFeature => ({
  kind: "ref",
  target,
  many: options.many ?? false,
  ...(options.cascade ? { cascade: options.cascade } : {}),
});
export const contains = (target: string, options: { many?: boolean } = {}): ContainsFeature => ({
  kind: "contains",
  target,
  many: options.many ?? true,
});

/** Check a value against an attribute feature. Returns an error message or null. */
export function checkAttr(feature: AttrFeature, value: unknown): string | null {
  if (value === undefined) return null;
  switch (feature.type) {
    case "string":
      return typeof value === "string" ? null : "문자열이어야 합니다";
    case "boolean":
      return typeof value === "boolean" ? null : "참/거짓이어야 합니다";
    case "integer":
      return Number.isInteger(value) ? null : "정수여야 합니다";
    case "real":
      return typeof value === "number" && Number.isFinite(value) ? null : "숫자여야 합니다";
    case "enum":
      return typeof value === "string" && feature.values!.includes(value)
        ? null
        : `${feature.values!.join(", ")} 중 하나여야 합니다`;
    case "json":
      return null;
  }
}
