/**
 * Model rules of the diagram kinds beyond class and sequence: where new
 * elements are owned, and which relationships may connect which elements.
 * All changing functions must run inside CommandManager.run().
 */
import { ModelError } from "../errors.ts";
import { metaclass as metaclassNamed } from "../model/metamodel.ts";
import type { Repository } from "../model/repository.ts";
import { createAssociation, uniqueName } from "./classes.ts";

/** Name prefix of new elements; elements not listed get no name. */
const DEFAULT_NAME: Record<string, string> = {
  Class: "Class",
  Interface: "Interface",
  DataType: "DataType",
  PrimitiveType: "PrimitiveType",
  Enumeration: "Enumeration",
  Signal: "Signal",
  Package: "Package",
  Model: "Model",
  Profile: "Profile",
  Stereotype: "Stereotype",
  MetaclassReference: "Class",
  Constraint: "Constraint",
  TimeConstraint: "TimeConstraint",
  DurationConstraint: "DurationConstraint",
  InstanceSpecification: "Object",
  Component: "Component",
  Port: "port",
  Property: "part",
  Artifact: "Artifact",
  Node: "Node",
  Device: "Device",
  ExecutionEnvironment: "ExecutionEnvironment",
  Collaboration: "Collaboration",
  CollaborationUse: "CollaborationUse",
  Actor: "Actor",
  UseCase: "UseCase",
  OpaqueAction: "Action",
  CallBehaviorAction: "CallBehavior",
  SendSignalAction: "SendSignal",
  AcceptEventAction: "AcceptEvent",
  ObjectNode: "Object",
  DataStoreNode: "DataStore",
  ActivityPartition: "Partition",
  State: "State",
  Activity: "Activity",
  StateMachine: "StateMachine",
  Lifeline: "Lifeline",
  InteractionUse: "InteractionUse",
};

/** The default name a new element of this kind gets in `owner`/`role`. */
export function defaultName(repo: Repository, metaclass: string, owner: string, role: string): string | undefined {
  const base = DEFAULT_NAME[metaclass];
  return base === undefined ? undefined : uniqueName(repo, owner, role, base);
}

/** Containment role of `owner` that can hold a `metaclass` element, preferring the usual one. */
export function roleFor(repo: Repository, owner: string, metaclass: string): string | undefined {
  const preferred: Record<string, string[]> = {
    Property: ["ownedAttribute"],
    Port: ["ownedAttribute"],
    Constraint: ["ownedRule"],
    TimeConstraint: ["ownedRule"],
    DurationConstraint: ["ownedRule"],
    Lifeline: ["lifeline"],
    ActivityPartition: ["group"],
    Region: ["region"],
    Pseudostate: ["subvertex", "connectionPoint"],
    Node: ["nestedNode", "packagedElement"],
    Device: ["nestedNode", "packagedElement"],
    ExecutionEnvironment: ["nestedNode", "packagedElement"],
    Artifact: ["nestedArtifact", "packagedElement"],
    CollaborationUse: ["collaborationUse"],
  };
  const mc = repo.metaclassOf(owner);
  const candidates = [...(preferred[metaclass] ?? []), "packagedElement", "subvertex", "node", "fragment", "ownedBehavior", "nestedClassifier"];
  for (const role of candidates) {
    const feature = mc.features.get(role);
    if (feature?.kind === "contains" && metaclassNamed(metaclass).isKindOf(feature.target)) return role;
  }
  return undefined;
}

/** Create an element of any kind in `owner`, with a default name. */
export function createElement(repo: Repository, metaclass: string, owner: string, props: Record<string, unknown> = {}, role?: string): string {
  const slot = role ?? roleFor(repo, owner, metaclass);
  if (slot === undefined) throw new ModelError(`${repo.data(owner).mc}에는 ${metaclass} 요소를 둘 수 없습니다.`);
  const name = props.name ?? defaultName(repo, metaclass, owner, slot);
  return repo.create(metaclass, owner, slot, { ...(name !== undefined ? { name } : {}), ...props });
}

// ---------------------------------------------------------------- behaviours as diagram contexts

/** An activity owned by a classifier (as its behaviour) or a package. */
export function createActivity(repo: Repository, owner: string, name?: string): string {
  const role = repo.isKindOf(owner, "BehavioredClassifier") ? "ownedBehavior" : "packagedElement";
  return repo.create("Activity", owner, role, { name: name ?? uniqueName(repo, owner, role, "Activity") });
}

/** A state machine with its first region. */
export function createStateMachine(repo: Repository, owner: string, name?: string): string {
  const role = repo.isKindOf(owner, "BehavioredClassifier") ? "ownedBehavior" : "packagedElement";
  const machine = repo.create("StateMachine", owner, role, { name: name ?? uniqueName(repo, owner, role, "StateMachine") });
  repo.create("Region", machine, "region", { name: "Region1" });
  return machine;
}

/** The region new vertices go to: the first one of a state machine or state (created when missing). */
export function regionOf(repo: Repository, owner: string): string {
  if (repo.isKindOf(owner, "Region")) return owner;
  if (!repo.isKindOf(owner, "StateMachine") && !repo.isKindOf(owner, "State")) throw new ModelError("영역(Region)을 가질 수 없는 요소입니다.");
  return repo.children(owner, "region")[0] ?? repo.create("Region", owner, "region", { name: "Region1" });
}

/** The region holding a vertex (for pseudostates owned as connection points: the region above). */
export function enclosingRegion(repo: Repository, vertex: string): string | undefined {
  let current = repo.owner(vertex);
  while (current !== undefined && !repo.isKindOf(current, "Region")) {
    if (repo.isKindOf(current, "StateMachine")) return repo.children(current, "region")[0];
    current = repo.owner(current);
  }
  return current;
}

function enclosing(repo: Repository, id: string, kind: string): string | undefined {
  let current = repo.owner(id);
  while (current !== undefined && !repo.isKindOf(current, kind)) current = repo.owner(current);
  return current;
}

// ---------------------------------------------------------------- relationships

function need(ok: boolean, message: string): void {
  if (!ok) throw new ModelError(message);
}

function duplicate(repo: Repository, mc: string, from: string, fromKey: string, to: string, toKey: string): boolean {
  return repo.referrers(from).some((r) => r.key === fromKey && repo.data(r.id).mc === mc && repo.get(r.id, toKey) === to);
}

export function createInclude(repo: Repository, includingCase: string, addition: string): string {
  need(repo.isKindOf(includingCase, "UseCase") && repo.isKindOf(addition, "UseCase"), "포함(include)은 유스케이스 사이에만 만들 수 있습니다.");
  need(includingCase !== addition, "자기 자신을 포함할 수 없습니다.");
  need(!duplicate(repo, "Include", includingCase, "includingCase", addition, "addition"), "이미 같은 포함 관계가 있습니다.");
  return repo.create("Include", includingCase, "include", { includingCase, addition });
}

export function createExtend(repo: Repository, extension: string, extendedCase: string): string {
  need(repo.isKindOf(extension, "UseCase") && repo.isKindOf(extendedCase, "UseCase"), "확장(extend)은 유스케이스 사이에만 만들 수 있습니다.");
  need(extension !== extendedCase, "자기 자신을 확장할 수 없습니다.");
  need(!duplicate(repo, "Extend", extension, "extension", extendedCase, "extendedCase"), "이미 같은 확장 관계가 있습니다.");
  return repo.create("Extend", extension, "extend", { extension, extendedCase });
}

export function createPackageImport(repo: Repository, importingNamespace: string, importedPackage: string): string {
  need(repo.isKindOf(importingNamespace, "Namespace") && repo.isKindOf(importedPackage, "Package"), "패키지 가져오기는 네임스페이스에서 패키지로 만듭니다.");
  need(importingNamespace !== importedPackage, "자기 자신을 가져올 수 없습니다.");
  return repo.create("PackageImport", importingNamespace, "packageImport", { importingNamespace, importedPackage });
}

export function createPackageMerge(repo: Repository, receivingPackage: string, mergedPackage: string): string {
  need(repo.isKindOf(receivingPackage, "Package") && repo.isKindOf(mergedPackage, "Package"), "패키지 병합은 패키지 사이에만 만들 수 있습니다.");
  need(receivingPackage !== mergedPackage, "자기 자신을 병합할 수 없습니다.");
  return repo.create("PackageMerge", receivingPackage, "packageMerge", { receivingPackage, mergedPackage });
}

export function createComponentRealization(repo: Repository, realizingClassifier: string, component: string): string {
  need(repo.isKindOf(component, "Component"), "컴포넌트 실체화의 대상은 컴포넌트여야 합니다.");
  need(repo.isKindOf(realizingClassifier, "Classifier") && realizingClassifier !== component, "컴포넌트를 실체화하는 것은 다른 분류자입니다.");
  return repo.create("ComponentRealization", component, "realization", { client: realizingClassifier, supplier: component });
}

/** Deploy an artifact (or component) on a node. Either order of the two is accepted. */
export function createDeployment(repo: Repository, a: string, b: string): string {
  const [artifact, location] = repo.isKindOf(a, "Node") && !repo.isKindOf(b, "Node") ? [b, a] : [a, b];
  need(repo.isKindOf(location, "Node"), "배치 대상은 노드(장치, 실행 환경)여야 합니다.");
  need(repo.isKindOf(artifact, "Artifact") || repo.isKindOf(artifact, "Component"), "배치할 수 있는 것은 아티팩트나 컴포넌트입니다.");
  need(!duplicate(repo, "Deployment", location, "client", artifact, "supplier"), "이미 이 노드에 배치되어 있습니다.");
  return repo.create("Deployment", location, "deployment", { client: location, supplier: artifact });
}

export function createManifestation(repo: Repository, artifact: string, element: string): string {
  need(repo.isKindOf(artifact, "Artifact"), "구현(manifest)은 아티팩트에서 시작합니다.");
  need(repo.isKindOf(element, "PackageableElement") && element !== artifact, "아티팩트가 구현하는 요소를 선택하세요.");
  return repo.create("Manifestation", artifact, "manifestation", { client: artifact, supplier: element });
}

export function createCommunicationPath(repo: Repository, a: string, b: string): string {
  need(repo.isKindOf(a, "Node") && repo.isKindOf(b, "Node"), "통신 경로는 노드 사이에만 만들 수 있습니다.");
  return createAssociation(repo, a, b, { metaclass: "CommunicationPath" });
}

export function createLink(repo: Repository, source: string, target: string): string {
  need(repo.isKindOf(source, "InstanceSpecification") && repo.isKindOf(target, "InstanceSpecification"), "링크는 객체 사이에만 만들 수 있습니다.");
  const owner = repo.owner(source)!;
  return repo.create("Link", owner, "packagedElement", { source, target });
}

export function createExtension(repo: Repository, stereotype: string, metaclass: string): string {
  const [s, m] = repo.isKindOf(stereotype, "MetaclassReference") ? [metaclass, stereotype] : [stereotype, metaclass];
  need(repo.isKindOf(s, "Stereotype") && repo.isKindOf(m, "MetaclassReference"), "확장은 스테레오타입에서 메타클래스로 만듭니다.");
  const owner = enclosing(repo, s, "Package") ?? repo.owner(s)!;
  return repo.create("Extension", owner, "packagedElement", { stereotype: s, metaclass: m });
}

/** A connector between two parts/ports (or lifeline roles). Owned by the structured classifier around them. */
export function createConnector(repo: Repository, a: string, b: string, kind: "assembly" | "delegation" = "assembly"): string {
  need(repo.isKindOf(a, "Property") && repo.isKindOf(b, "Property"), "커넥터는 파트·포트 사이에만 만들 수 있습니다.");
  need(a !== b, "같은 요소끼리는 연결할 수 없습니다.");
  const ownerA = repo.owner(a)!;
  const ownerB = repo.owner(b)!;
  // A port of the classifier itself and a part inside it: delegation, owned by that classifier.
  let owner = ownerA;
  if (ownerA !== ownerB) {
    const partType = (p: string) => repo.get<string | undefined>(p, "type");
    if (partType(a) === ownerB || ownerB === enclosing(repo, a, "StructuredClassifier")) owner = ownerB;
    else if (partType(b) === ownerA) owner = ownerA;
    else if (!repo.isKindOf(ownerA, "StructuredClassifier")) owner = ownerB;
  }
  need(repo.isKindOf(owner, "StructuredClassifier"), "커넥터를 둘 구조화 분류자가 없습니다.");
  const connector = repo.create("Connector", owner, "ownedConnector", { kind });
  repo.create("ConnectorEnd", connector, "end", { endRole: a });
  repo.create("ConnectorEnd", connector, "end", { endRole: b });
  return connector;
}

export function connectorEnds(repo: Repository, connector: string): [string, string] | undefined {
  const roles = repo.children(connector, "end").map((e) => repo.get<string | undefined>(e, "endRole"));
  const [a, b] = roles;
  return a !== undefined && b !== undefined ? [a, b] : undefined;
}

/** The connector between two roles, if any (either direction). */
export function findConnector(repo: Repository, a: string, b: string): string | undefined {
  for (const { id, key } of repo.referrers(a)) {
    if (key !== "endRole") continue;
    const connector = repo.owner(id)!;
    const ends = connectorEnds(repo, connector);
    if (ends && ((ends[0] === a && ends[1] === b) || (ends[0] === b && ends[1] === a))) return connector;
  }
  return undefined;
}

export function createActivityEdge(repo: Repository, source: string, target: string, kind: "ControlFlow" | "ObjectFlow" = "ControlFlow"): string {
  need(repo.isKindOf(source, "ActivityNode") && repo.isKindOf(target, "ActivityNode"), "흐름은 활동 노드 사이에만 만들 수 있습니다.");
  need(!repo.isKindOf(target, "InitialNode"), "시작 노드로 들어오는 흐름은 만들 수 없습니다.");
  need(!repo.isKindOf(source, "FinalNode"), "종료 노드에서 나가는 흐름은 만들 수 없습니다.");
  const activity = enclosing(repo, source, "Activity");
  need(activity !== undefined && activity === enclosing(repo, target, "Activity"), "같은 활동 안의 노드끼리만 연결할 수 있습니다.");
  return repo.create(kind, activity!, "edge", { source, target });
}

export function createTransition(repo: Repository, source: string, target: string): string {
  need(repo.isKindOf(source, "Vertex") && repo.isKindOf(target, "Vertex"), "전이는 상태와 의사 상태 사이에만 만들 수 있습니다.");
  need(!(repo.data(target).mc === "Pseudostate" && repo.get(target, "kind") === "initial"), "시작 의사 상태로 들어오는 전이는 만들 수 없습니다.");
  need(repo.data(source).mc !== "FinalState", "종료 상태에서 나가는 전이는 만들 수 없습니다.");
  need(!(repo.data(source).mc === "Pseudostate" && repo.get(source, "kind") === "terminate"), "종결 의사 상태에서 나가는 전이는 만들 수 없습니다.");
  const region = enclosingRegion(repo, source);
  need(region !== undefined, "전이를 둘 영역을 찾을 수 없습니다.");
  const kind = source === target ? { kind: "external" } : {};
  return repo.create("Transition", region!, "transition", { source, target, ...kind });
}

// ---------------------------------------------------------------- texts of behaviour elements

/** "trigger [guard] / effect" */
export function transitionText(repo: Repository, transition: string): string {
  const trigger = repo.get<string | undefined>(transition, "trigger") ?? "";
  const guard = repo.get<string | undefined>(transition, "guard") ?? "";
  const effect = repo.get<string | undefined>(transition, "effect") ?? "";
  return [trigger, guard ? `[${guard}]` : "", effect ? `/ ${effect}` : ""].filter(Boolean).join(" ");
}

export function parseTransitionText(text: string): { trigger: string; guard: string; effect: string } {
  const match = /^\s*([^[/]*?)\s*(?:\[([^\]]*)\])?\s*(?:\/\s*(.*))?\s*$/.exec(text);
  if (!match) return { trigger: text.trim(), guard: "", effect: "" };
  return { trigger: (match[1] ?? "").trim(), guard: (match[2] ?? "").trim(), effect: (match[3] ?? "").trim() };
}

export function setTransitionText(repo: Repository, transition: string, text: string): void {
  const { trigger, guard, effect } = parseTransitionText(text);
  repo.set(transition, "trigger", trigger || undefined);
  repo.set(transition, "guard", guard || undefined);
  repo.set(transition, "effect", effect || undefined);
}

/** "name : Classifier" of an instance (the name may be empty: ": Classifier"). */
export function instanceLabel(repo: Repository, instance: string): string {
  const classifiers = (repo.get<string[] | undefined>(instance, "classifier") ?? []).filter((c) => repo.has(c)).map((c) => repo.name(c));
  const name = repo.name(instance);
  return classifiers.length ? `${name} : ${classifiers.join(", ")}` : name;
}

/** Set name and classifier from "name : Classifier"; the classifier must exist. */
export function setInstanceText(repo: Repository, instance: string, text: string, findClassifier: (name: string) => string | undefined): void {
  const colon = text.indexOf(":");
  repo.set(instance, "name", (colon < 0 ? text : text.slice(0, colon)).trim());
  if (colon < 0) return;
  const typeName = text.slice(colon + 1).trim();
  if (!typeName) {
    repo.set(instance, "classifier", undefined);
    return;
  }
  const classifier = findClassifier(typeName);
  if (classifier === undefined) throw new ModelError(`분류자 ${typeName}을(를) 찾을 수 없습니다.`);
  repo.set(instance, "classifier", [classifier]);
}

/** Slots for every attribute of the instance's classifiers that has none yet. Returns the new slots. */
export function addMissingSlots(repo: Repository, instance: string): string[] {
  const have = new Set(repo.children(instance, "slot").map((s) => repo.get<string | undefined>(s, "definingFeature")));
  const added: string[] = [];
  for (const classifier of repo.get<string[] | undefined>(instance, "classifier") ?? []) {
    if (!repo.has(classifier)) continue;
    for (const attribute of repo.children(classifier, "ownedAttribute")) {
      if (have.has(attribute)) continue;
      added.push(repo.create("Slot", instance, "slot", { definingFeature: attribute }));
    }
  }
  return added;
}

/** Apply a stereotype to an element (or remove it). Stereotypes must extend a metaclass the element is a kind of. */
export function applyStereotype(repo: Repository, element: string, stereotype: string, apply = true): void {
  need(repo.isKindOf(stereotype, "Stereotype"), "스테레오타입이 아닙니다.");
  const extended = repo
    .referrers(stereotype)
    .filter((r) => r.key === "stereotype" && repo.data(r.id).mc === "Extension")
    .map((r) => repo.get<string | undefined>(r.id, "metaclass"))
    .filter((m): m is string => m !== undefined && repo.has(m))
    .map((m) => repo.name(m));
  if (apply && extended.length) {
    need(extended.some((name) => repo.isKindOf(element, name)), `이 스테레오타입은 ${extended.join(", ")}에만 적용할 수 있습니다.`);
  }
  const current = repo.get<string[] | undefined>(element, "appliedStereotype") ?? [];
  const next = apply ? [...new Set([...current, stereotype])] : current.filter((s) => s !== stereotype);
  repo.set(element, "appliedStereotype", next.length ? next : undefined);
}

/** Names of the stereotypes applied to an element. */
export function stereotypeNames(repo: Repository, element: string): string[] {
  return (repo.get<string[] | undefined>(element, "appliedStereotype") ?? []).filter((s) => repo.has(s)).map((s) => repo.name(s));
}
