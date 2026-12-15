/**
 * Diagram rules (Diagram Engine): creating diagrams of the 14 kinds, placing
 * elements with tools, connecting them, keeping lines in step with the model,
 * and the sequence/timing layout rules.
 * Changing functions must run inside CommandManager.run().
 */
import { ModelError } from "../errors.ts";
import { metaclass } from "../model/metamodel.ts";
import type { Repository } from "../model/repository.ts";
import {
  createAssociation,
  createDependency,
  createGeneralization,
  createInterfaceRealization,
  uniqueName,
  type AssociationOptions,
} from "../uml/classes.ts";
import {
  connectorEnds,
  createActivity,
  createActivityEdge,
  createCommunicationPath,
  createComponentRealization,
  createConnector,
  createDeployment,
  createElement,
  createExtend,
  createExtension,
  createInclude,
  createLink,
  createManifestation,
  createPackageImport,
  createPackageMerge,
  createStateMachine,
  createTransition,
  findConnector,
  regionOf,
} from "../uml/elements.ts";
import { createFragment, createLifeline, createMessage, interactionOfDiagram, namespaceOf, type MessageSort } from "../uml/sequence.ts";
import { DIAGRAM_KINDS, defaultSize, diagramKind, notationFor, tool, type DiagramKind } from "./kinds.ts";

export { DEFAULT_SIZE, notationFor } from "./kinds.ts";

const kindOf = (mc: string, kind: string) => metaclass(mc).isKindOf(kind);

// ---------------------------------------------------------------- diagrams

/**
 * Create a diagram. Behaviour diagrams get their context created when `owner`
 * is not one already: an Activity, a StateMachine, or a Collaboration with an
 * Interaction (as UML tools commonly do).
 */
export function createDiagram(repo: Repository, owner: string, kind: DiagramKind = "class", name?: string): string {
  const info = DIAGRAM_KINDS[kind];
  if (!info) throw new ModelError(`알 수 없는 다이어그램 종류입니다: ${kind}`);
  let context = owner;
  if (info.context === "Activity" && !repo.isKindOf(owner, "Activity")) context = createActivity(repo, behaviourOwner(repo, owner));
  else if (info.context === "StateMachine" && !repo.isKindOf(owner, "StateMachine")) context = createStateMachine(repo, behaviourOwner(repo, owner));
  else if (info.context === "Interaction" && !repo.isKindOf(owner, "Interaction")) {
    const pkg = namespaceOf(repo, owner);
    const collaboration = repo.create("Collaboration", pkg, "packagedElement", { name: uniqueName(repo, pkg, "packagedElement", "Collaboration") });
    context = repo.create("Interaction", collaboration, "ownedBehavior", { name: "Interaction1" });
  } else if (info.context === "namespace" && !repo.isKindOf(owner, "Namespace")) {
    throw new ModelError("다이어그램은 모델·패키지·분류자에만 둘 수 있습니다.");
  }
  return repo.create("Diagram", context, "ownedDiagram", {
    name: name ?? uniqueName(repo, context, "ownedDiagram", info.baseName),
    kind,
  });
}

function behaviourOwner(repo: Repository, owner: string): string {
  if (repo.isKindOf(owner, "BehavioredClassifier") || repo.isKindOf(owner, "Package") || repo.isKindOf(owner, "Project")) return owner;
  return namespaceOf(repo, owner);
}

/** The diagram a view belongs to. */
export function diagramOf(repo: Repository, view: string): string {
  let current: string | undefined = view;
  while (current !== undefined && repo.data(current).mc !== "Diagram") current = repo.owner(current);
  if (current === undefined) throw new ModelError("다이어그램에 속하지 않은 뷰입니다.");
  return current;
}

/** Views (shapes and edges) of an element, optionally only in one diagram. */
export function viewsOf(repo: Repository, element: string, diagram?: string): string[] {
  return repo
    .referrers(element)
    .filter((r) => r.key === "element" && repo.isKindOf(r.id, "View"))
    .map((r) => r.id)
    .filter((view) => diagram === undefined || diagramOf(repo, view) === diagram);
}

/** Diagrams that show an element. */
export function diagramsShowing(repo: Repository, element: string): string[] {
  return [...new Set(viewsOf(repo, element).map((v) => diagramOf(repo, v)))];
}

export function shapesIn(repo: Repository, diagram: string): string[] {
  return repo.children(diagram, "views").filter((v) => repo.data(v).mc === "Shape");
}

export function edgesIn(repo: Repository, diagram: string): string[] {
  return repo.children(diagram, "views").filter((v) => repo.data(v).mc === "Edge");
}

// ---------------------------------------------------------------- relationships

/** [drawn-from key, drawn-to key] of relationship kinds (most specific first). */
const ENDS: Array<[string, string, string]> = [
  ["Generalization", "specific", "general"],
  ["InterfaceRealization", "implementingClassifier", "contract"],
  ["Deployment", "supplier", "client"],
  ["Dependency", "client", "supplier"],
  ["Include", "includingCase", "addition"],
  ["Extend", "extension", "extendedCase"],
  ["PackageImport", "importingNamespace", "importedPackage"],
  ["PackageMerge", "receivingPackage", "mergedPackage"],
  ["ActivityEdge", "source", "target"],
  ["Transition", "source", "target"],
  ["Link", "source", "target"],
  ["Extension", "stereotype", "metaclass"],
  ["Message", "sender", "receiver"],
];

const END_KEYS = new Set(ENDS.filter(([mc]) => mc !== "Message").flatMap(([, a, b]) => [a, b]));

function endKeys(repo: Repository, relationship: string): [string, string] | undefined {
  for (const [mc, a, b] of ENDS) if (repo.isKindOf(relationship, mc)) return [a, b];
  return undefined;
}

/** [source, target] elements of a relationship (a message: [sender, receiver]; a connector: its roles). */
export function relationshipEnds(repo: Repository, relationship: string): [string, string] | undefined {
  let ends: Array<string | undefined>;
  const keys = endKeys(repo, relationship);
  if (keys) ends = keys.map((k) => repo.get<string | undefined>(relationship, k));
  else if (repo.isKindOf(relationship, "Association")) ends = repo.children(relationship, "ownedEnd").map((e) => repo.get<string | undefined>(e, "type"));
  else if (repo.isKindOf(relationship, "Connector")) ends = connectorEnds(repo, relationship) ?? [];
  else return undefined;
  const [a, b] = ends;
  return a !== undefined && b !== undefined && repo.has(a) && repo.has(b) ? [a, b] : undefined;
}

/** Relationships attached to an element (for a lifeline: the connectors of its role). */
export function relationshipsOf(repo: Repository, element: string): string[] {
  const out = new Set<string>();
  const scan = (id: string) => {
    for (const { id: referrer, key } of repo.referrers(id)) {
      if (END_KEYS.has(key) && !repo.isKindOf(referrer, "View") && !repo.isKindOf(referrer, "Message")) out.add(referrer);
      else if (key === "type" || key === "endRole") {
        const owner = repo.owner(referrer);
        if (owner !== undefined && (repo.isKindOf(owner, "Association") || repo.isKindOf(owner, "Connector"))) out.add(owner);
      }
    }
  };
  scan(element);
  if (repo.isKindOf(element, "Lifeline")) {
    const role = repo.get<string | undefined>(element, "represents");
    if (role !== undefined && repo.has(role)) scan(role);
  }
  return [...out];
}

/** Shapes of a diagram by the element they show (lifelines also by their role). */
function shapeIndex(repo: Repository, diagram: string): Map<string, string> {
  const index = new Map<string, string>();
  for (const s of shapesIn(repo, diagram)) {
    const e = repo.get<string | undefined>(s, "element");
    if (e === undefined || index.has(e) || !repo.has(e)) continue;
    index.set(e, s);
    if (repo.isKindOf(e, "Lifeline")) {
      const role = repo.get<string | undefined>(e, "represents");
      if (role !== undefined && !index.has(role)) index.set(role, s);
    }
  }
  return index;
}

// ---------------------------------------------------------------- placing elements

/** Show a model element on a diagram, with lines to elements already shown there. */
export function showElement(repo: Repository, diagram: string, element: string, x: number, y: number): string {
  const kind = diagramKind(repo, diagram);
  if (repo.isKindOf(element, "Lifeline") && kind === "sequence") return placeLifeline(repo, diagram, element, x);
  if (kind === "sequence") throw new ModelError("시퀀스 다이어그램에는 생명선만 끌어다 놓을 수 있습니다.");
  const notation = notationFor(repo, element, kind);
  const [w, h] = defaultSize(notation, repo.data(element).props);
  const shape = repo.create("Shape", diagram, "views", {
    element,
    notation,
    x: Math.round(x),
    y: Math.round(y),
    w,
    h,
    ...(notation === "timeline" ? { options: { states: ["idle", "active"] } } : {}),
  });
  showRelationships(repo, diagram, shape);
  return shape;
}

/** Add the missing lines between a shape and the other shapes of its diagram. */
export function showRelationships(repo: Repository, diagram: string, shape: string): string[] {
  const element = repo.get<string | undefined>(shape, "element");
  if (element === undefined) return [];
  const shapeOf = shapeIndex(repo, diagram);
  const added: string[] = [];
  for (const rel of relationshipsOf(repo, element)) {
    if (viewsOf(repo, rel, diagram).length) continue;
    const ends = relationshipEnds(repo, rel);
    if (!ends) continue;
    const [source, target] = ends.map((e) => shapeOf.get(e));
    if (source !== undefined && target !== undefined) added.push(addEdge(repo, diagram, rel, source, target));
  }
  return added;
}

export function addEdge(repo: Repository, diagram: string, element: string | undefined, source: string, target: string, points: number[][] = []): string {
  return repo.create("Edge", diagram, "views", { ...(element !== undefined ? { element } : {}), source, target, points });
}

/** A note on a diagram (view only, no model element). */
export function addNote(repo: Repository, diagram: string, x: number, y: number, text = ""): string {
  const [w, h] = defaultSize("note");
  return repo.create("Shape", diagram, "views", { notation: "note", text, x: Math.round(x), y: Math.round(y), w, h });
}

/** Where packageable elements of a structure diagram go: the package (or component) under the point, else the diagram's package. */
function packageFor(repo: Repository, diagram: string, container: string | undefined): string {
  if (container !== undefined && (repo.isKindOf(container, "Package") || repo.isKindOf(container, "Component"))) return container;
  const owner = repo.owner(diagram)!;
  return repo.isKindOf(owner, "Package") || repo.isKindOf(owner, "Project") ? owner : namespaceOf(repo, owner);
}

export interface CreatedNode {
  shape: string;
  element?: string;
}

/**
 * Create the element of a node tool centred at (x, y) and its figure.
 * `containerView` is the figure under the point, if any: a package, partition,
 * system boundary, state, node, class, lifeline or timeline the new element goes into.
 */
export function createNode(repo: Repository, diagram: string, toolId: string, x: number, y: number, containerView?: string): CreatedNode {
  const t = tool(toolId);
  if (t.kind !== "node") throw new ModelError(`${t.label}은(는) 연결 도구입니다.`);
  const kind = diagramKind(repo, diagram);
  if (!DIAGRAM_KINDS[kind].nodes.includes(toolId)) throw new ModelError(`${DIAGRAM_KINDS[kind].label} 다이어그램에서는 ${t.label}을(를) 만들 수 없습니다.`);
  if (t.metaclass === undefined) {
    const [w, h] = defaultSize("note");
    return { shape: addNote(repo, diagram, x - w / 2, y - h / 2) };
  }

  const context = repo.owner(diagram)!;
  const containerElement = containerView !== undefined ? repo.get<string | undefined>(containerView, "element") : undefined;
  const inside = containerElement !== undefined && repo.has(containerElement) ? containerElement : undefined;
  const containerShape = inside !== undefined ? containerView : undefined;
  const mc = t.metaclass;
  const props = { ...(t.props ?? {}) };
  let element: string;
  let notation = t.notation;
  let [w, h] = defaultSize(notation, props);
  // Structured classifiers get room for their parts and ports.
  if ((kind === "compositeStructure" && notation === "class.box") || (kind === "component" && notation === "component")) [w, h] = [300, 200];
  let px = Math.round(x - w / 2);
  let py = Math.round(y - h / 2);

  switch (toolId) {
    case "Lifeline": {
      element = createLifeline(repo, interactionOfDiagram(repo, diagram));
      if (kind === "sequence") return { shape: placeLifeline(repo, diagram, element, x - w / 2), element };
      notation = kind === "timing" ? "timeline" : "lifeline.box";
      [w, h] = defaultSize(notation);
      px = Math.round(kind === "timing" ? x : x - w / 2);
      py = Math.round(kind === "timing" ? y : y - h / 2);
      const shape = repo.create("Shape", diagram, "views", {
        element,
        notation,
        x: px,
        y: py,
        w,
        h,
        ...(kind === "timing" ? { options: { states: ["idle", "active"] } } : {}),
      });
      return { shape, element };
    }
    case "CombinedFragment":
      element = createFragment(repo, interactionOfDiagram(repo, diagram), "alt");
      px = Math.round(x);
      py = Math.round(y);
      break;
    case "InteractionUse":
      element = createElement(repo, "InteractionUse", interactionOfDiagram(repo, diagram), {}, "fragment");
      px = Math.round(x);
      py = Math.round(y);
      break;
    case "StateInvariant": {
      if (inside === undefined || !repo.isKindOf(inside, "Lifeline")) throw new ModelError("상태 불변식은 생명선 위에 놓으세요.");
      element = repo.create("StateInvariant", interactionOfDiagram(repo, diagram), "fragment", { name: "", covered: inside, invariant: "state" });
      const centre = repo.get<number>(containerShape!, "x") + repo.get<number>(containerShape!, "w") / 2;
      px = Math.round(centre - w / 2);
      break;
    }
    case "StateChange": {
      if (inside === undefined || !repo.isKindOf(inside, "Lifeline")) throw new ModelError("상태 변화는 타임라인 안에 놓으세요.");
      const { time, state } = timelinePoint(repo, containerShape!, x, y);
      element = repo.create("StateInvariant", interactionOfDiagram(repo, diagram), "fragment", { name: "", covered: inside, invariant: state, time });
      const at = timelinePosition(repo, containerShape!, time, state);
      px = Math.round(at[0] - w / 2);
      py = Math.round(at[1] - h / 2);
      break;
    }
    case "Partition": {
      element =
        inside !== undefined && repo.isKindOf(inside, "ActivityPartition")
          ? createElement(repo, "ActivityPartition", inside, {}, "subpartition")
          : createElement(repo, "ActivityPartition", activityOf(repo, diagram), {}, "group");
      px = Math.round(x);
      py = Math.round(y);
      break;
    }
    case "Part":
    case "Port": {
      const ok = inside !== undefined && repo.isKindOf(inside, "StructuredClassifier") && !(toolId === "Port" && !repo.isKindOf(inside, "EncapsulatedClassifier"));
      if (!ok) throw new ModelError(toolId === "Port" ? "포트는 클래스나 컴포넌트의 테두리에 놓으세요." : "파트는 클래스·컴포넌트·협력 안에 놓으세요.");
      element = createElement(repo, mc, inside!, props, "ownedAttribute");
      if (toolId === "Port") [px, py] = snapToBorder(repo, containerShape!, x, y, w, h);
      break;
    }
    case "CollaborationUse": {
      const owner = inside !== undefined && repo.isKindOf(inside, "Classifier") ? inside : context;
      if (!repo.isKindOf(owner, "Classifier")) throw new ModelError("협력 사용은 분류자 안에 놓으세요.");
      element = createElement(repo, mc, owner, {}, "collaborationUse");
      break;
    }
    case "Constraint":
    case "TimeConstraint":
    case "DurationConstraint": {
      const owner = repo.isKindOf(context, "Namespace") ? context : packageFor(repo, diagram, undefined);
      const specification = toolId === "DurationConstraint" ? "{d..3*d}" : toolId === "TimeConstraint" ? "{t..t+3}" : "";
      element = createElement(repo, mc, owner, { specification }, "ownedRule");
      break;
    }
    default:
      ({ element, px, py } = createDefaultNode(repo, diagram, kind, mc, props, inside, containerShape, x, y, w, h, px, py));
      if (toolId === "Subject") repo.set(element, "name", uniqueName(repo, repo.owner(element)!, repo.role(element)!, "System"));
  }
  const shape = repo.create("Shape", diagram, "views", { element, notation, x: px, y: py, w, h });
  showRelationships(repo, diagram, shape);
  return { shape, element };
}

function createDefaultNode(
  repo: Repository,
  diagram: string,
  kind: DiagramKind,
  mc: string,
  props: Record<string, unknown>,
  inside: string | undefined,
  containerShape: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  px: number,
  py: number,
): { element: string; px: number; py: number } {
  if (kindOf(mc, "ActivityNode")) {
    const element = createElement(repo, mc, activityOf(repo, diagram), props, "node");
    if (inside !== undefined && repo.isKindOf(inside, "ActivityPartition")) repo.set(element, "inPartition", [inside]);
    return { element, px, py };
  }
  if (kindOf(mc, "Vertex")) {
    const pseudoKind = props.kind as string | undefined;
    if ((pseudoKind === "entryPoint" || pseudoKind === "exitPoint") && inside !== undefined && repo.isKindOf(inside, "State")) {
      const element = createElement(repo, mc, inside, props, "connectionPoint");
      const [sx, sy] = snapToBorder(repo, containerShape!, x, y, w, h);
      return { element, px: sx, py: sy };
    }
    const owner = inside !== undefined && repo.isKindOf(inside, "State") ? regionOf(repo, inside) : regionOf(repo, stateMachineOf(repo, diagram));
    return { element: createElement(repo, mc, owner, props, "subvertex"), px, py };
  }
  if (DIAGRAM_KINDS[kind].context !== "namespace" && kind !== "usecase") throw new ModelError(`${mc}은(는) 이 다이어그램에 둘 수 없습니다.`);
  if ((mc === "Artifact" || mc === "Component") && inside !== undefined && repo.isKindOf(inside, "Node")) {
    const element = createElement(repo, mc, packageFor(repo, diagram, undefined), props, "packagedElement");
    createDeployment(repo, element, inside);
    return { element, px, py };
  }
  if (kindOf(mc, "Node") && inside !== undefined && repo.isKindOf(inside, "Node")) {
    return { element: createElement(repo, mc, inside, props, "nestedNode"), px, py };
  }
  const container = inside !== undefined && !repo.isKindOf(inside, "Node") ? inside : undefined;
  const element = createElement(repo, mc, packageFor(repo, diagram, container), props, "packagedElement");
  if (mc === "UseCase" && inside !== undefined && repo.isKindOf(inside, "Classifier") && !repo.isKindOf(inside, "UseCase")) {
    repo.set(element, "subject", [inside]);
  }
  return { element, px, py };
}

function activityOf(repo: Repository, diagram: string): string {
  const owner = repo.owner(diagram)!;
  if (!repo.isKindOf(owner, "Activity")) throw new ModelError("활동 다이어그램이 활동에 속해 있지 않습니다.");
  return owner;
}

function stateMachineOf(repo: Repository, diagram: string): string {
  const owner = repo.owner(diagram)!;
  if (!repo.isKindOf(owner, "StateMachine")) throw new ModelError("상태 머신 다이어그램이 상태 머신에 속해 있지 않습니다.");
  return owner;
}

/** Top-left of a small figure whose centre is moved onto the nearest border of a container. */
function snapToBorder(repo: Repository, container: string, x: number, y: number, w: number, h: number): [number, number] {
  const cx = repo.get<number>(container, "x");
  const cy = repo.get<number>(container, "y");
  const cw = repo.get<number>(container, "w");
  const ch = repo.get<number>(container, "h");
  const px = Math.min(Math.max(x, cx), cx + cw);
  const py = Math.min(Math.max(y, cy), cy + ch);
  const distances = [px - cx, cx + cw - px, py - cy, cy + ch - py];
  const nearest = distances.indexOf(Math.min(...distances));
  const at: [number, number] = nearest === 0 ? [cx, py] : nearest === 1 ? [cx + cw, py] : nearest === 2 ? [px, cy] : [px, cy + ch];
  return [Math.round(at[0] - w / 2), Math.round(at[1] - h / 2)];
}

// ---------------------------------------------------------------- connecting

export type ConnectKind = "Association" | "DirectedAssociation" | "Aggregation" | "Composition" | "Dependency" | "Generalization" | "InterfaceRealization";

/** Create a relationship between the elements of two shapes, and its line. */
export function connect(repo: Repository, diagram: string, source: string, target: string, kind: ConnectKind): { relationship: string; edge: string } {
  const { relationship, edge } = connectByTool(repo, diagram, kind, source, target);
  return { relationship: relationship!, edge };
}

const MESSAGE_SORT: Record<string, MessageSort> = {
  SyncMessage: "synchCall",
  AsyncMessage: "asynchCall",
  AsyncSignal: "asynchSignal",
  ReplyMessage: "reply",
  CreateMessage: "createMessage",
  DeleteMessage: "deleteMessage",
};

const ASSOCIATION_OPTIONS: Record<string, AssociationOptions> = {
  Association: {},
  DirectedAssociation: { directed: true },
  Aggregation: { aggregation: "shared" },
  Composition: { aggregation: "composite" },
};

const NOTE_NOTATIONS = new Set(["note", "constraint"]);

/**
 * Connect two figures with an edge tool. Creates the relationship in the model
 * (checking the UML rules) and its line. `y` is the height of a sequence message.
 */
export function connectByTool(
  repo: Repository,
  diagram: string,
  toolId: string,
  source: string,
  target: string,
  options: { y?: number } = {},
): { edge: string; relationship?: string } {
  const t = tool(toolId);
  if (t.kind !== "edge") throw new ModelError(`${t.label}은(는) 연결 도구가 아닙니다.`);
  const kind = diagramKind(repo, diagram);
  if (!DIAGRAM_KINDS[kind].edges.includes(toolId)) throw new ModelError(`${DIAGRAM_KINDS[kind].label} 다이어그램에서는 ${t.label}을(를) 만들 수 없습니다.`);

  if (toolId === "NoteLink") {
    const notes = [source, target].filter((v) => NOTE_NOTATIONS.has(repo.get<string | undefined>(v, "notation") ?? ""));
    if (!notes.length) throw new ModelError("노트 연결은 노트나 제약에서 시작하거나 끝나야 합니다.");
    if (source === target) throw new ModelError("같은 도형끼리는 연결할 수 없습니다.");
    const note = notes[0]!;
    const other = note === source ? target : source;
    const constraint = repo.get<string | undefined>(note, "element");
    const annotated = repo.get<string | undefined>(other, "element");
    if (constraint !== undefined && repo.isKindOf(constraint, "Constraint") && annotated !== undefined) {
      const list = repo.get<string[] | undefined>(constraint, "constrainedElement") ?? [];
      if (!list.includes(annotated)) repo.set(constraint, "constrainedElement", [...list, annotated]);
    }
    return { edge: addEdge(repo, diagram, undefined, source, target) };
  }

  const a = repo.get<string | undefined>(source, "element");
  const b = repo.get<string | undefined>(target, "element");
  if (a === undefined || b === undefined || !repo.has(a) || !repo.has(b)) throw new ModelError("모델 요소가 있는 도형끼리만 연결할 수 있습니다.");

  if (toolId in MESSAGE_SORT) {
    const { message, edge } = sendMessage(repo, diagram, source, target, MESSAGE_SORT[toolId]!, options.y ?? messageYBelow(repo, diagram));
    return { edge, relationship: message };
  }
  if (toolId === "CommunicationLink" || toolId === "ForwardMessage") return communicationLink(repo, diagram, source, target, toolId === "ForwardMessage");

  let relationship: string;
  let reversed = false;
  switch (toolId) {
    case "Association":
    case "DirectedAssociation":
    case "Aggregation":
    case "Composition":
      relationship = createAssociation(repo, a, b, ASSOCIATION_OPTIONS[toolId]);
      break;
    case "Generalization":
      relationship = createGeneralization(repo, a, b);
      break;
    case "InterfaceRealization":
      relationship = createInterfaceRealization(repo, a, b);
      break;
    case "Dependency":
    case "Usage":
    case "Realization":
      relationship = createDependency(repo, a, b, toolId);
      break;
    case "PackageImport":
      relationship = createPackageImport(repo, a, b);
      break;
    case "PackageMerge":
      relationship = createPackageMerge(repo, a, b);
      break;
    case "Include":
      relationship = createInclude(repo, a, b);
      break;
    case "Extend":
      relationship = createExtend(repo, a, b);
      break;
    case "ComponentRealization":
      relationship = createComponentRealization(repo, a, b);
      break;
    case "Deployment":
      relationship = createDeployment(repo, a, b);
      reversed = repo.get(relationship, "supplier") !== a; // drawn from the artifact to the node
      break;
    case "Manifestation":
      relationship = createManifestation(repo, a, b);
      break;
    case "CommunicationPath":
      relationship = createCommunicationPath(repo, a, b);
      break;
    case "Link":
      relationship = createLink(repo, a, b);
      break;
    case "Extension":
      relationship = createExtension(repo, a, b);
      reversed = repo.get(relationship, "stereotype") !== a;
      break;
    case "Connector": {
      const ports = [a, b].filter((p) => repo.isKindOf(p, "Port")).length;
      const ownerA = repo.owner(a);
      const ownerB = repo.owner(b);
      const delegation = ports >= 1 && (ownerA === repo.get(b, "type") || ownerB === repo.get(a, "type") || (ownerA === ownerB && ports === 1));
      relationship = createConnector(repo, a, b, delegation ? "delegation" : "assembly");
      break;
    }
    case "ControlFlow":
    case "ObjectFlow":
      relationship = createActivityEdge(repo, a, b, toolId);
      break;
    case "Transition":
      relationship = createTransition(repo, a, b);
      break;
    default:
      throw new ModelError(`처리하지 못한 연결 도구입니다: ${toolId}`);
  }
  const [from, to] = reversed ? [target, source] : [source, target];
  return { relationship, edge: addEdge(repo, diagram, relationship, from, to) };
}

/** Communication diagrams: the connector between two lifelines (created when missing), optionally with a new message on it. */
function communicationLink(repo: Repository, diagram: string, source: string, target: string, withMessage: boolean): { edge: string; relationship?: string } {
  const sender = repo.get<string>(source, "element");
  const receiver = repo.get<string>(target, "element");
  if (!repo.isKindOf(sender, "Lifeline") || !repo.isKindOf(receiver, "Lifeline")) throw new ModelError("생명선끼리만 연결할 수 있습니다.");
  if (sender === receiver) throw new ModelError("자기 자신에게 보내는 메시지는 시퀀스 다이어그램에서 만드세요.");
  const role = (l: string) => {
    const r = repo.get<string | undefined>(l, "represents");
    if (r === undefined || !repo.has(r)) throw new ModelError("생명선에 역할(Property)이 없어 연결할 수 없습니다.");
    return r;
  };
  const [ra, rb] = [role(sender), role(receiver)];
  const connector = findConnector(repo, ra, rb) ?? createConnector(repo, ra, rb);
  const edge = viewsOf(repo, connector, diagram)[0] ?? addEdge(repo, diagram, connector, source, target);
  if (!withMessage) return { edge, relationship: connector };
  const message = createMessage(repo, interactionOfDiagram(repo, diagram), sender, receiver, "synchCall", { connector });
  return { edge, relationship: message };
}

/** Attach one end of a line to another figure, changing the relationship in the model too. */
export function reconnect(repo: Repository, edge: string, end: "source" | "target", view: string): void {
  const relationship = repo.get<string | undefined>(edge, "element");
  if (relationship !== undefined && repo.has(relationship)) {
    const element = repo.get<string | undefined>(view, "element");
    if (element === undefined) throw new ModelError("모델 요소가 있는 도형에만 연결할 수 있습니다.");
    if (repo.isKindOf(relationship, "Message")) throw new ModelError("메시지의 끝은 다시 연결할 수 없습니다. 새로 만드세요.");
    const index = end === "source" ? 0 : 1;
    const drawnFrom = repo.get<string | undefined>(edge, "source");
    const ends = relationshipEnds(repo, relationship);
    // Lines may be drawn against the model direction (e.g. a deployment drawn from the node).
    const flipped = ends !== undefined && drawnFrom !== undefined && repo.get(drawnFrom, "element") === ends[1] && ends[0] !== ends[1];
    const modelIndex = flipped ? 1 - index : index;
    const keys = endKeys(repo, relationship);
    if (keys) repo.set(relationship, keys[modelIndex]!, element);
    else if (repo.isKindOf(relationship, "Association")) repo.set(repo.children(relationship, "ownedEnd")[modelIndex]!, "type", element);
    else if (repo.isKindOf(relationship, "Connector")) repo.set(repo.children(relationship, "end")[modelIndex]!, "endRole", element);
    if (repo.isKindOf(relationship, "Generalization") && keys?.[modelIndex] === "specific") repo.move(relationship, element, "generalization");
    checkEnds(repo, relationship);
  }
  repo.set(edge, end, view);
}

/** The rules of creating a relationship, checked again after one of its ends changed. */
function checkEnds(repo: Repository, relationship: string): void {
  const ends = relationshipEnds(repo, relationship);
  if (!ends) return;
  const [a, b] = ends;
  const fail = (message: string) => {
    throw new ModelError(message);
  };
  if (repo.isKindOf(relationship, "Generalization")) {
    if (a === b) fail("자기 자신을 상속할 수 없습니다.");
    if ([a, b].filter((id) => repo.isKindOf(id, "Interface")).length === 1) fail("클래스와 인터페이스 사이는 일반화가 아니라 실체화로 연결합니다.");
    const seen = new Set<string>();
    const queue = [b];
    while (queue.length) {
      const next = queue.shift()!;
      if (next === a) fail("순환 상속이 되므로 연결할 수 없습니다.");
      if (seen.has(next)) continue;
      seen.add(next);
      for (const r of repo.referrers(next)) if (r.key === "specific" && repo.data(r.id).mc === "Generalization") queue.push(repo.get<string>(r.id, "general"));
    }
  } else if (repo.isKindOf(relationship, "ActivityEdge")) {
    if (repo.isKindOf(b, "InitialNode")) fail("시작 노드로 들어오는 흐름은 만들 수 없습니다.");
    if (repo.isKindOf(a, "FinalNode")) fail("종료 노드에서 나가는 흐름은 만들 수 없습니다.");
  } else if (repo.isKindOf(relationship, "Transition")) {
    if (repo.data(b).mc === "Pseudostate" && repo.get(b, "kind") === "initial") fail("시작 의사 상태로 들어오는 전이는 만들 수 없습니다.");
    if (repo.data(a).mc === "FinalState") fail("종료 상태에서 나가는 전이는 만들 수 없습니다.");
  } else if ((repo.isKindOf(relationship, "Include") || repo.isKindOf(relationship, "Extend") || repo.isKindOf(relationship, "PackageMerge")) && a === b) {
    fail("자기 자신과 연결할 수 없습니다.");
  }
}

// ---------------------------------------------------------------- deleting

/** Take views off their diagram (the model keeps the elements). */
export function removeViews(repo: Repository, views: readonly string[]): void {
  repo.delete(...views);
}

/** Delete the elements shown by the views from the model (view-only shapes are just removed). */
export function deleteFromModel(repo: Repository, views: readonly string[]): void {
  repo.delete(...views.map((v) => repo.get<string | undefined>(v, "element") ?? v));
}

// ---------------------------------------------------------------- after moving

/**
 * Keep the model in step after figures were moved: message order in sequence
 * diagrams, state changes of timing diagrams, ports on their owner's border.
 */
export function afterMove(repo: Repository, diagram: string, moved: readonly string[]): void {
  if (diagramKind(repo, diagram) === "sequence") {
    relayoutSequence(repo, diagram);
    return;
  }
  const shapeOf = shapeIndex(repo, diagram);
  for (const view of moved) {
    if (!repo.has(view) || repo.data(view).mc !== "Shape") continue;
    const notation = repo.get<string>(view, "notation");
    const element = repo.get<string | undefined>(view, "element");
    if (element === undefined || !repo.has(element)) continue;
    const w = repo.get<number>(view, "w");
    const h = repo.get<number>(view, "h");
    const cx = repo.get<number>(view, "x") + w / 2;
    const cy = repo.get<number>(view, "y") + h / 2;
    if (notation === "statechange") {
      const timeline = shapeOf.get(repo.get<string>(element, "covered"));
      if (timeline === undefined) continue;
      const { time, state } = timelinePoint(repo, timeline, cx, cy);
      repo.set(element, "time", time);
      repo.set(element, "invariant", state);
      const [px, py] = timelinePosition(repo, timeline, time, state);
      repo.set(view, "x", Math.round(px - w / 2));
      repo.set(view, "y", Math.round(py - h / 2));
    } else if (notation === "port" || (notation === "pseudostate" && repo.role(element) === "connectionPoint")) {
      const ownerShape = shapeOf.get(repo.owner(element)!);
      if (ownerShape === undefined || moved.includes(ownerShape)) continue;
      const [px, py] = snapToBorder(repo, ownerShape, cx, cy, w, h);
      repo.set(view, "x", px);
      repo.set(view, "y", py);
    }
  }
}

// ---------------------------------------------------------------- timing diagrams

/** Layout constants of a timeline figure. */
export const TIMELINE = { labelWidth: 110, headerHeight: 24 } as const;

export function timelineStates(repo: Repository, timeline: string): string[] {
  const options = repo.get<{ states?: string[] } | undefined>(timeline, "options");
  return options?.states?.length ? options.states : ["idle", "active"];
}

/** Time and state for a point inside a timeline figure. */
export function timelinePoint(repo: Repository, timeline: string, x: number, y: number): { time: number; state: string } {
  const states = timelineStates(repo, timeline);
  const top = repo.get<number>(timeline, "y") + TIMELINE.headerHeight;
  const height = Math.max(1, repo.get<number>(timeline, "h") - TIMELINE.headerHeight);
  const row = Math.min(states.length - 1, Math.max(0, Math.floor(((y - top) / height) * states.length)));
  const time = Math.max(0, Math.round(x - repo.get<number>(timeline, "x") - TIMELINE.labelWidth));
  return { time, state: states[row]! };
}

/** Point of a state at a time inside a timeline figure (the middle of the state's row). */
export function timelinePosition(repo: Repository, timeline: string, time: number, state: string): [number, number] {
  const states = timelineStates(repo, timeline);
  const row = Math.max(0, states.indexOf(state));
  const top = repo.get<number>(timeline, "y") + TIMELINE.headerHeight;
  const rowHeight = (repo.get<number>(timeline, "h") - TIMELINE.headerHeight) / states.length;
  return [repo.get<number>(timeline, "x") + TIMELINE.labelWidth + time, top + rowHeight * (row + 0.5)];
}

// ---------------------------------------------------------------- sequence diagrams

export const SEQUENCE = {
  headerY: 40,
  firstMessageY: 120,
  messageGap: 40,
  selfMessageHeight: 20,
  lineMargin: 60,
  minLineLength: 200,
} as const;

function lifelineShapes(repo: Repository, diagram: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of shapesIn(repo, diagram)) {
    const e = repo.get<string | undefined>(s, "element");
    if (e !== undefined && repo.has(e) && repo.isKindOf(e, "Lifeline")) out.set(e, s);
  }
  return out;
}

const centerX = (repo: Repository, shape: string) => repo.get<number>(shape, "x") + repo.get<number>(shape, "w") / 2;

/** Show a lifeline at x (its head at the top of the diagram). */
export function placeLifeline(repo: Repository, diagram: string, lifeline: string, x: number): string {
  if (lifelineShapes(repo, diagram).has(lifeline)) throw new ModelError("이 생명선은 이미 다이어그램에 있습니다.");
  const [w, h] = defaultSize("lifeline");
  return repo.create("Shape", diagram, "views", {
    element: lifeline,
    notation: "lifeline",
    x: Math.round(x),
    y: SEQUENCE.headerY,
    w,
    h,
    options: { lineLength: SEQUENCE.minLineLength },
  });
}

function sequenceMessageEdges(repo: Repository, diagram: string): string[] {
  return edgesIn(repo, diagram).filter((v) => {
    const m = repo.get<string | undefined>(v, "element");
    return m !== undefined && repo.has(m) && repo.data(m).mc === "Message";
  });
}

/** Height just below the last message, for a message created without a height. */
function messageYBelow(repo: Repository, diagram: string): number {
  const ys = sequenceMessageEdges(repo, diagram).map((e) => messageY(repo, e));
  return ys.length ? Math.max(...ys) + SEQUENCE.messageGap : SEQUENCE.firstMessageY;
}

/** Create a message between two lifeline shapes at height y, then lay the diagram out. */
export function sendMessage(repo: Repository, diagram: string, fromShape: string, toShape: string, sort: MessageSort, y: number): { message: string; edge: string } {
  const interaction = interactionOfDiagram(repo, diagram);
  const sender = repo.get<string>(fromShape, "element");
  const receiver = repo.get<string>(toShape, "element");
  const message = createMessage(repo, interaction, sender, receiver, sort);
  const edge = addEdge(repo, diagram, message, fromShape, toShape, [
    [centerX(repo, fromShape), y],
    [centerX(repo, toShape), y],
  ]);
  relayoutSequence(repo, diagram);
  return { message, edge };
}

/** Height of a message line (its first point). */
export function messageY(repo: Repository, edge: string): number {
  const points = repo.get<number[][] | undefined>(edge, "points");
  return points?.[0]?.[1] ?? 0;
}

/**
 * Order messages by height, keep them apart, straighten their lines between the
 * lifeline centres and make every lifeline long enough. The order of
 * Interaction.message follows the drawing.
 */
export function relayoutSequence(repo: Repository, diagram: string): void {
  const interaction = interactionOfDiagram(repo, diagram);
  const lifelines = lifelineShapes(repo, diagram);
  const edges = sequenceMessageEdges(repo, diagram).sort((a, b) => messageY(repo, a) - messageY(repo, b));

  let y = SEQUENCE.firstMessageY - SEQUENCE.messageGap;
  edges.forEach((edge, index) => {
    const message = repo.get<string>(edge, "element");
    y = Math.max(messageY(repo, edge), y + SEQUENCE.messageGap);
    const from = lifelines.get(repo.get<string>(message, "sender"));
    const to = lifelines.get(repo.get<string>(message, "receiver"));
    if (from !== undefined && to !== undefined) {
      const x1 = centerX(repo, from);
      const x2 = centerX(repo, to);
      const points =
        from === to
          ? [
              [x1, y],
              [x1 + 40, y],
              [x1 + 40, y + SEQUENCE.selfMessageHeight],
              [x1, y + SEQUENCE.selfMessageHeight],
            ]
          : [
              [x1, y],
              [x2, y],
            ];
      repo.set(edge, "points", points);
      if (from === to) y += SEQUENCE.selfMessageHeight;
    }
    if (repo.slotOf(message).index !== index) repo.move(message, interaction, "message", index);
  });

  const bottom = y + SEQUENCE.lineMargin;
  for (const shape of lifelines.values()) {
    const top = repo.get<number>(shape, "y") + repo.get<number>(shape, "h");
    const options = repo.get<Record<string, unknown> | undefined>(shape, "options") ?? {};
    const lineLength = Math.max(SEQUENCE.minLineLength, bottom - top);
    if (options.lineLength !== lineLength) repo.set(shape, "options", { ...options, lineLength });
  }
}

/** Move a message line to height y and lay out again (reorders the sequence). */
export function moveMessageTo(repo: Repository, edge: string, y: number): void {
  const points = (repo.get<number[][] | undefined>(edge, "points") ?? []).map(([x]) => [x!, y]);
  repo.set(edge, "points", points.length ? points : [[0, y]]);
  relayoutSequence(repo, diagramOf(repo, edge));
}
