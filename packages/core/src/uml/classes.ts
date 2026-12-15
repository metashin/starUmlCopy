/**
 * Class modeling rules: classifiers, members, relationships and inheritance.
 * All functions change the model and must run inside CommandManager.run().
 */
import { ModelError } from "../errors.ts";
import { parseMultiplicity } from "../model/multiplicity.ts";
import type { Repository } from "../model/repository.ts";
import { parseAttribute, parseOperation, type ParsedParameter } from "./notation.ts";

export const CLASSIFIER_KINDS = ["Class", "Interface", "DataType", "PrimitiveType", "Enumeration", "Signal"] as const;
export type ClassifierKind = (typeof CLASSIFIER_KINDS)[number];

const MEMBER_ROLE = { Property: "ownedAttribute", Operation: "ownedOperation", EnumerationLiteral: "ownedLiteral" } as const;
export type MemberKind = keyof typeof MEMBER_ROLE;

const DEFAULT_NAME: Record<string, string> = {
  Class: "Class",
  Interface: "Interface",
  DataType: "DataType",
  PrimitiveType: "PrimitiveType",
  Enumeration: "Enumeration",
  Signal: "Signal",
  Package: "Package",
  Property: "attribute",
  Operation: "operation",
  EnumerationLiteral: "literal",
  Parameter: "param",
};

/** `base1`, `base2`, ... the first name not used by the owner's children in `role`. */
export function uniqueName(repo: Repository, owner: string, role: string, base: string): string {
  const used = new Set(repo.children(owner, role).map((id) => repo.name(id)));
  for (let n = 1; ; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
}

/** Create a class, interface, ... in a package (or nested in a classifier). */
export function createClassifier(repo: Repository, kind: ClassifierKind, owner: string, name?: string): string {
  const role = repo.isKindOf(owner, "Package") || repo.isKindOf(owner, "Project") ? "packagedElement" : "nestedClassifier";
  return repo.create(kind, owner, role, { name: name ?? uniqueName(repo, owner, role, DEFAULT_NAME[kind]!) });
}

export function createPackage(repo: Repository, owner: string, name?: string): string {
  return repo.create("Package", owner, "packagedElement", {
    name: name ?? uniqueName(repo, owner, "packagedElement", "Package"),
  });
}

/** Add an attribute, operation or enumeration literal. */
export function addMember(repo: Repository, classifier: string, kind: MemberKind, name?: string, index?: number): string {
  const role = MEMBER_ROLE[kind];
  if (repo.metaclassOf(classifier).features.get(role)?.kind !== "contains") {
    throw new ModelError(`${repo.data(classifier).mc}에는 ${kind === "Property" ? "속성" : kind === "Operation" ? "오퍼레이션" : "리터럴"}을 추가할 수 없습니다.`);
  }
  return repo.create(kind, classifier, role, { name: name ?? uniqueName(repo, classifier, role, DEFAULT_NAME[kind]!) }, index);
}

/** Classifiers that are not meant to be used as the type of an attribute, parameter or lifeline. */
const NOT_A_TYPE = ["Association", "Behavior", "Collaboration"];

/**
 * The classifier with this name that can serve as a type. Interactions and other behaviors
 * are Classes in UML 2.5.1, but a name typed by the user means a class, interface or data type.
 */
export function findType(repo: Repository, name: string): string | undefined {
  if (!name) return undefined;
  for (const id of repo.ofKind("Classifier")) {
    if (repo.name(id) === name && !NOT_A_TYPE.some((kind) => repo.isKindOf(id, kind))) return id;
  }
  return undefined;
}

/** Point the element at the named type, or keep the name as text when no such type exists. */
export function setTypeByName(repo: Repository, id: string, name: string): void {
  const type = findType(repo, name);
  repo.set(id, "type", type);
  repo.set(id, "typeName", type === undefined && name ? name : undefined);
}

function setMultiplicity(repo: Repository, id: string, text: string): void {
  if (!text) {
    repo.set(id, "lower", undefined);
    repo.set(id, "upper", undefined);
    return;
  }
  const parsed = parseMultiplicity(text);
  if (!parsed) throw new ModelError(`다중성 형식을 이해할 수 없습니다: ${text} (예: 0..1, 1..*, *)`);
  repo.set(id, "lower", parsed.lower);
  repo.set(id, "upper", parsed.upper);
}

/** Replace an operation's parameters, keeping the ids of parameters in the same position. */
export function setParameters(repo: Repository, operation: string, inputs: ParsedParameter[], returnType: string): void {
  const existing = repo.children(operation, "ownedParameter");
  const oldInputs = existing.filter((p) => repo.get(p, "direction") !== "return");
  const oldResult = existing.find((p) => repo.get(p, "direction") === "return");
  inputs.forEach((param, i) => {
    const id = oldInputs[i] ?? repo.create("Parameter", operation, "ownedParameter", {});
    repo.set(id, "name", param.name);
    repo.set(id, "direction", param.direction === "in" ? undefined : param.direction);
    repo.set(id, "defaultValue", param.defaultValue || undefined);
    setTypeByName(repo, id, param.type);
  });
  repo.delete(...oldInputs.slice(inputs.length));
  if (returnType) {
    const id = oldResult ?? repo.create("Parameter", operation, "ownedParameter", { direction: "return" });
    setTypeByName(repo, id, returnType);
  } else if (oldResult !== undefined) repo.delete(oldResult);
  // The return parameter is kept last.
  const result = repo.children(operation, "ownedParameter").find((p) => repo.get(p, "direction") === "return");
  if (result !== undefined) repo.move(result, operation, "ownedParameter");
}

/** Apply one line of member notation (e.g. "-id: Long[0..1]" or "+run(n: int): bool"). */
export function editMemberText(repo: Repository, member: string, text: string): void {
  const mc = repo.data(member).mc;
  if (mc === "Property") {
    const a = parseAttribute(text);
    repo.set(member, "name", a.name);
    repo.set(member, "visibility", a.visibility);
    repo.set(member, "isDerived", a.derived || undefined);
    setTypeByName(repo, member, a.type);
    setMultiplicity(repo, member, a.multiplicity);
    repo.set(member, "defaultValue", a.defaultValue || undefined);
  } else if (mc === "Operation") {
    const op = parseOperation(text);
    repo.set(member, "name", op.name);
    repo.set(member, "visibility", op.visibility);
    setParameters(repo, member, op.parameters, op.returnType);
  } else if (mc === "EnumerationLiteral") {
    if (!text.trim()) throw new ModelError("내용이 비어 있습니다.");
    repo.set(member, "name", text.trim());
  } else {
    throw new ModelError("속성·오퍼레이션·리터럴만 이렇게 편집할 수 있습니다.");
  }
}

/** Move a member up (-1) or down (+1) among its siblings. Returns false at the ends. */
export function moveMemberBy(repo: Repository, member: string, delta: number): boolean {
  const { owner, role, index } = repo.slotOf(member);
  const target = index + delta;
  if (target < 0 || target >= repo.children(owner, role).length) return false;
  repo.move(member, owner, role, target);
  return true;
}

// ---------------------------------------------------------------- relationships

/** Direct general classifiers (targets of generalizations from `classifier`). */
export function parents(repo: Repository, classifier: string): string[] {
  return repo
    .referrers(classifier)
    .filter((r) => r.key === "specific" && repo.data(r.id).mc === "Generalization")
    .map((r) => repo.get<string>(r.id, "general"))
    .filter((id) => id !== undefined && repo.has(id));
}

/** All general classifiers, nearest first, each once. */
export function ancestors(repo: Repository, classifier: string): string[] {
  const out: string[] = [];
  const queue = parents(repo, classifier);
  while (queue.length) {
    const next = queue.shift()!;
    if (next === classifier || out.includes(next)) continue;
    out.push(next);
    queue.push(...parents(repo, next));
  }
  return out;
}

/** Interfaces realized by the classifier or by any of its ancestors. */
export function realizedInterfaces(repo: Repository, classifier: string): string[] {
  const out: string[] = [];
  for (const c of [classifier, ...ancestors(repo, classifier)]) {
    for (const r of repo.referrers(c)) {
      if (r.key !== "implementingClassifier") continue;
      const contract = repo.get<string>(r.id, "contract");
      if (contract !== undefined && repo.has(contract)) {
        for (const i of [contract, ...ancestors(repo, contract)]) if (!out.includes(i)) out.push(i);
      }
    }
  }
  return out;
}

function sameRelationship(repo: Repository, mc: string, from: string, fromKey: string, to: string, toKey: string): boolean {
  return repo.referrers(from).some((r) => r.key === fromKey && repo.data(r.id).mc === mc && repo.get(r.id, toKey) === to);
}

export function createGeneralization(repo: Repository, specific: string, general: string): string {
  if (!repo.isKindOf(specific, "Classifier") || !repo.isKindOf(general, "Classifier")) {
    throw new ModelError("일반화는 분류자(클래스, 인터페이스 등) 사이에만 만들 수 있습니다.");
  }
  if (specific === general) throw new ModelError("자기 자신을 상속할 수 없습니다.");
  // Actors, use cases and nodes only specialise their own kind (UML 18.1, 19.1).
  for (const kind of ["Actor", "UseCase", "Node"]) {
    if (repo.isKindOf(specific, kind) !== repo.isKindOf(general, kind)) throw new ModelError(`${kind === "Actor" ? "액터" : kind === "UseCase" ? "유스케이스" : "노드"}는 같은 종류끼리만 일반화할 수 있습니다.`);
  }
  const interfaces = [specific, general].filter((id) => repo.isKindOf(id, "Interface")).length;
  if (interfaces === 1) throw new ModelError("클래스와 인터페이스 사이는 일반화가 아니라 실체화로 연결합니다.");
  if (sameRelationship(repo, "Generalization", specific, "specific", general, "general")) {
    throw new ModelError("이미 같은 일반화가 있습니다.");
  }
  if (ancestors(repo, general).includes(specific)) throw new ModelError("순환 상속이 되므로 만들 수 없습니다.");
  return repo.create("Generalization", specific, "generalization", { specific, general });
}

export function createInterfaceRealization(repo: Repository, classifier: string, contract: string): string {
  if (!repo.isKindOf(contract, "Interface")) throw new ModelError("실체화의 대상은 인터페이스여야 합니다.");
  if (!repo.isKindOf(classifier, "BehavioredClassifier")) throw new ModelError("인터페이스를 실체화할 수 있는 것은 클래스입니다.");
  if (sameRelationship(repo, "InterfaceRealization", classifier, "implementingClassifier", contract, "contract")) {
    throw new ModelError("이미 이 인터페이스를 실체화하고 있습니다.");
  }
  return repo.create("InterfaceRealization", classifier, "interfaceRealization", {
    implementingClassifier: classifier,
    contract,
  });
}

export function createDependency(repo: Repository, client: string, supplier: string, kind: "Dependency" | "Usage" | "Realization" = "Dependency"): string {
  if (!repo.isKindOf(client, "NamedElement") || !repo.isKindOf(supplier, "NamedElement")) {
    throw new ModelError("의존 관계는 이름 있는 요소 사이에만 만들 수 있습니다.");
  }
  const owner = repo.isKindOf(client, "Classifier") ? client : repo.owner(client)!;
  const role = repo.isKindOf(owner, "Classifier") ? "ownedRelationship" : "packagedElement";
  return repo.create(kind, owner, role, { client, supplier });
}

export interface AssociationOptions {
  /** Aggregation of the association: `whole` is the whole and `part` the part. */
  aggregation?: "none" | "shared" | "composite";
  /** Navigable only from `whole` to `part` (arrow at the part end). */
  directed?: boolean;
  /** Association (default) or a kind of it such as CommunicationPath. */
  metaclass?: "Association" | "CommunicationPath";
}

/**
 * Associate two classifiers. Ends are created in order [end at `whole`, end at `part`].
 * Following UML 2.5.1 (11.5.4), the aggregation is set on the end typed by the part;
 * the diamond is drawn at the opposite end, at the whole.
 */
export function createAssociation(repo: Repository, whole: string, part: string, options: AssociationOptions = {}): string {
  if (!repo.isKindOf(whole, "Classifier") || !repo.isKindOf(part, "Classifier")) {
    throw new ModelError("연관은 분류자 사이에만 만들 수 있습니다.");
  }
  const association = repo.create(options.metaclass ?? "Association", whole, "ownedRelationship", {});
  repo.create("Property", association, "ownedEnd", { type: whole });
  repo.create("Property", association, "ownedEnd", {
    type: part,
    ...(options.aggregation && options.aggregation !== "none" ? { aggregation: options.aggregation } : {}),
    ...(options.directed ? { navigability: "navigable" } : {}),
  });
  return association;
}

// ---------------------------------------------------------------- inheritance

export interface InheritedMember {
  member: string;
  from: string;
}

function signature(repo: Repository, member: string): string {
  if (repo.data(member).mc !== "Operation") return repo.name(member);
  const types = repo
    .children(member, "ownedParameter")
    .filter((p) => repo.get(p, "direction") !== "return")
    .map((p) => {
      const type = repo.get<string | undefined>(p, "type");
      return type !== undefined && repo.has(type) ? repo.name(type) : (repo.get<string | undefined>(p, "typeName") ?? "");
    });
  return `${repo.name(member)}(${types.join(",")})`;
}

/**
 * Attributes and operations inherited from ancestors and realized interfaces,
 * without the ones redefined by a nearer classifier (same name; operations:
 * same name and parameter types).
 */
export function inheritedMembers(repo: Repository, classifier: string): InheritedMember[] {
  const seen = new Set<string>();
  const key = (m: string) => `${repo.data(m).mc}:${signature(repo, m)}`;
  for (const role of ["ownedAttribute", "ownedOperation"]) for (const m of repo.children(classifier, role)) seen.add(key(m));
  const out: InheritedMember[] = [];
  for (const from of [...ancestors(repo, classifier), ...realizedInterfaces(repo, classifier)]) {
    for (const role of ["ownedAttribute", "ownedOperation"]) {
      for (const member of repo.children(from, role)) {
        const k = key(member);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ member, from });
      }
    }
  }
  return out;
}
