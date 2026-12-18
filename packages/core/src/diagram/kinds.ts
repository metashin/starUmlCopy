/**
 * The 14 UML diagram kinds, their tool boxes, and which figure (notation)
 * shows which element. Pure data plus small lookups; the rules that create
 * elements live in diagrams.ts.
 */
import { ModelError } from "../errors.ts";
import type { Repository } from "../model/repository.ts";

export const DIAGRAM_KIND_IDS = [
  "class",
  "package",
  "object",
  "component",
  "deployment",
  "compositeStructure",
  "profile",
  "usecase",
  "activity",
  "stateMachine",
  "sequence",
  "communication",
  "timing",
  "interactionOverview",
] as const;
export type DiagramKind = (typeof DIAGRAM_KIND_IDS)[number];

/** What a diagram's owner must be: any namespace, or a behaviour of a given kind. */
export type DiagramContext = "namespace" | "Activity" | "StateMachine" | "Interaction";

export interface DiagramKindInfo {
  label: string;
  labelEn: string;
  /** Base of new diagram names: ClassDiagram1, ... */
  baseName: string;
  group: "structure" | "behavior" | "interaction";
  context: DiagramContext;
  nodes: readonly string[];
  edges: readonly string[];
}

const NOTE = ["Note", "Constraint"] as const;

export const DIAGRAM_KINDS: Record<DiagramKind, DiagramKindInfo> = {
  class: {
    label: "클래스",
    labelEn: "Class",
    baseName: "ClassDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Class", "Interface", "Enumeration", "DataType", "PrimitiveType", "Signal", "Package", ...NOTE],
    edges: ["Association", "DirectedAssociation", "Aggregation", "Composition", "Generalization", "InterfaceRealization", "Dependency", "Realization", "Usage", "NoteLink"],
  },
  package: {
    label: "패키지",
    labelEn: "Package",
    baseName: "PackageDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Package", "Model", "Class", "Interface", ...NOTE],
    edges: ["Dependency", "PackageImport", "PackageMerge", "Usage", "NoteLink"],
  },
  object: {
    label: "객체",
    labelEn: "Object",
    baseName: "ObjectDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Instance", "Class", ...NOTE],
    edges: ["Link", "Dependency", "NoteLink"],
  },
  component: {
    label: "컴포넌트",
    labelEn: "Component",
    baseName: "ComponentDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Component", "Interface", "Port", "Artifact", "Class", "Package", ...NOTE],
    edges: ["InterfaceRealization", "Usage", "Connector", "ComponentRealization", "Dependency", "Association", "Generalization", "NoteLink"],
  },
  deployment: {
    label: "배치",
    labelEn: "Deployment",
    baseName: "DeploymentDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Node", "Device", "ExecutionEnvironment", "Artifact", "Component", ...NOTE],
    edges: ["CommunicationPath", "Deployment", "Manifestation", "Dependency", "Generalization", "NoteLink"],
  },
  compositeStructure: {
    label: "복합 구조",
    labelEn: "Composite Structure",
    baseName: "CompositeStructureDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Class", "Part", "Port", "Collaboration", "CollaborationUse", "Interface", ...NOTE],
    edges: ["Connector", "Dependency", "Usage", "InterfaceRealization", "NoteLink"],
  },
  profile: {
    label: "프로파일",
    labelEn: "Profile",
    baseName: "ProfileDiagram",
    group: "structure",
    context: "namespace",
    nodes: ["Profile", "Stereotype", "Metaclass", "Class", "DataType", "Enumeration", ...NOTE],
    edges: ["Extension", "Generalization", "Association", "Dependency", "NoteLink"],
  },
  usecase: {
    label: "유스케이스",
    labelEn: "Use Case",
    baseName: "UseCaseDiagram",
    group: "behavior",
    context: "namespace",
    nodes: ["Actor", "UseCase", "Subject", "Package", ...NOTE],
    edges: ["Association", "DirectedAssociation", "Include", "Extend", "Generalization", "Dependency", "NoteLink"],
  },
  activity: {
    label: "활동",
    labelEn: "Activity",
    baseName: "ActivityDiagram",
    group: "behavior",
    context: "Activity",
    nodes: [
      "Action",
      "CallBehaviorAction",
      "SendSignalAction",
      "AcceptEventAction",
      "InitialNode",
      "ActivityFinalNode",
      "FlowFinalNode",
      "DecisionNode",
      "MergeNode",
      "ForkNode",
      "JoinNode",
      "ObjectNode",
      "DataStoreNode",
      "Partition",
      ...NOTE,
    ],
    edges: ["ControlFlow", "ObjectFlow", "NoteLink"],
  },
  stateMachine: {
    label: "상태 머신",
    labelEn: "State Machine",
    baseName: "StateMachineDiagram",
    group: "behavior",
    context: "StateMachine",
    nodes: [
      "State",
      "FinalState",
      "Initial",
      "Choice",
      "Junction",
      "ShallowHistory",
      "DeepHistory",
      "PseudoFork",
      "PseudoJoin",
      "EntryPoint",
      "ExitPoint",
      "Terminate",
      ...NOTE,
    ],
    edges: ["Transition", "NoteLink"],
  },
  sequence: {
    label: "시퀀스",
    labelEn: "Sequence",
    baseName: "SequenceDiagram",
    group: "interaction",
    context: "Interaction",
    nodes: ["Lifeline", "CombinedFragment", "InteractionUse", "StateInvariant", ...NOTE],
    edges: ["SyncMessage", "AsyncMessage", "AsyncSignal", "ReplyMessage", "CreateMessage", "DeleteMessage", "NoteLink"],
  },
  communication: {
    label: "커뮤니케이션",
    labelEn: "Communication",
    baseName: "CommunicationDiagram",
    group: "interaction",
    context: "Interaction",
    nodes: ["Lifeline", ...NOTE],
    edges: ["CommunicationLink", "ForwardMessage", "NoteLink"],
  },
  timing: {
    label: "타이밍",
    labelEn: "Timing",
    baseName: "TimingDiagram",
    group: "interaction",
    context: "Interaction",
    nodes: ["Lifeline", "StateChange", "TimeConstraint", "DurationConstraint", "Note"],
    edges: ["NoteLink"],
  },
  interactionOverview: {
    label: "상호작용 개요",
    labelEn: "Interaction Overview",
    baseName: "InteractionOverviewDiagram",
    group: "interaction",
    context: "Activity",
    nodes: ["InteractionUseNode", "InitialNode", "ActivityFinalNode", "DecisionNode", "MergeNode", "ForkNode", "JoinNode", ...NOTE],
    edges: ["ControlFlow", "NoteLink"],
  },
};

export function isDiagramKind(kind: unknown): kind is DiagramKind {
  return typeof kind === "string" && (DIAGRAM_KIND_IDS as readonly string[]).includes(kind);
}

export function diagramKind(repo: Repository, diagram: string): DiagramKind {
  const kind = repo.get<string | undefined>(diagram, "kind");
  return isDiagramKind(kind) ? kind : "class";
}

// ---------------------------------------------------------------- tools

export interface NodeTool {
  kind: "node";
  label: string;
  labelEn: string;
  /** Metaclass of the created element; undefined for view-only figures (notes). */
  metaclass?: string;
  notation: string;
  props?: Record<string, unknown>;
}

export interface EdgeTool {
  kind: "edge";
  label: string;
  labelEn: string;
}

export type Tool = NodeTool | EdgeTool;

const node = (label: string, labelEn: string, metaclass: string | undefined, notation: string, props?: Record<string, unknown>): NodeTool => ({
  kind: "node",
  label,
  labelEn,
  ...(metaclass !== undefined ? { metaclass } : {}),
  notation,
  ...(props ? { props } : {}),
});
const edge = (label: string, labelEn: string): EdgeTool => ({ kind: "edge", label, labelEn });
const pseudo = (label: string, labelEn: string, kind: string): NodeTool => node(label, labelEn, "Pseudostate", "pseudostate", { kind });

export const TOOLS: Record<string, Tool> = {
  // structure
  Class: node("클래스", "Class", "Class", "class.box"),
  Interface: node("인터페이스", "Interface", "Interface", "interface.box"),
  Enumeration: node("열거형", "Enumeration", "Enumeration", "enumeration.box"),
  DataType: node("데이터 타입", "Data Type", "DataType", "datatype.box"),
  PrimitiveType: node("기본 타입", "Primitive Type", "PrimitiveType", "primitivetype.box"),
  Signal: node("시그널", "Signal", "Signal", "signal.box"),
  Package: node("패키지", "Package", "Package", "package"),
  Model: node("모델", "Model", "Model", "model"),
  Note: node("노트", "Note", undefined, "note"),
  Constraint: node("제약", "Constraint", "Constraint", "constraint"),
  Instance: node("객체", "Object", "InstanceSpecification", "instance"),
  Component: node("컴포넌트", "Component", "Component", "component"),
  Port: node("포트", "Port", "Port", "port"),
  Part: node("파트", "Part", "Property", "part", { aggregation: "composite" }),
  Artifact: node("아티팩트", "Artifact", "Artifact", "artifact"),
  Node: node("노드", "Node", "Node", "node"),
  Device: node("장치", "Device", "Device", "node"),
  ExecutionEnvironment: node("실행 환경", "Execution Environment", "ExecutionEnvironment", "node"),
  Collaboration: node("협력", "Collaboration", "Collaboration", "collaboration"),
  CollaborationUse: node("협력 사용", "Collaboration Use", "CollaborationUse", "collaborationuse"),
  Profile: node("프로파일", "Profile", "Profile", "profile"),
  Stereotype: node("스테레오타입", "Stereotype", "Stereotype", "stereotype"),
  Metaclass: node("메타클래스", "Metaclass", "MetaclassReference", "metaclass"),
  // use cases
  Actor: node("액터", "Actor", "Actor", "actor"),
  UseCase: node("유스케이스", "Use Case", "UseCase", "usecase"),
  Subject: node("시스템 경계", "System Boundary", "Component", "subject"),
  // activities
  Action: node("액션", "Action", "OpaqueAction", "action"),
  CallBehaviorAction: node("행위 호출", "Call Behavior", "CallBehaviorAction", "action"),
  SendSignalAction: node("시그널 보내기", "Send Signal", "SendSignalAction", "action.send"),
  AcceptEventAction: node("이벤트 받기", "Accept Event", "AcceptEventAction", "action.accept"),
  InitialNode: node("시작 노드", "Initial Node", "InitialNode", "initial"),
  ActivityFinalNode: node("활동 종료", "Activity Final", "ActivityFinalNode", "final"),
  FlowFinalNode: node("흐름 종료", "Flow Final", "FlowFinalNode", "flowfinal"),
  DecisionNode: node("결정", "Decision", "DecisionNode", "decision"),
  MergeNode: node("병합", "Merge", "MergeNode", "decision"),
  ForkNode: node("분기", "Fork", "ForkNode", "bar"),
  JoinNode: node("결합", "Join", "JoinNode", "bar"),
  ObjectNode: node("객체 노드", "Object Node", "ObjectNode", "objectnode"),
  DataStoreNode: node("데이터 저장소", "Data Store", "DataStoreNode", "objectnode"),
  Partition: node("파티션", "Partition", "ActivityPartition", "partition"),
  InteractionUseNode: node("상호작용 사용", "Interaction Use", "CallBehaviorAction", "interaction.use"),
  // state machines
  State: node("상태", "State", "State", "state"),
  FinalState: node("종료 상태", "Final State", "FinalState", "final"),
  Initial: pseudo("시작", "Initial", "initial"),
  Choice: pseudo("선택", "Choice", "choice"),
  Junction: pseudo("접합", "Junction", "junction"),
  ShallowHistory: pseudo("얕은 히스토리", "Shallow History", "shallowHistory"),
  DeepHistory: pseudo("깊은 히스토리", "Deep History", "deepHistory"),
  PseudoFork: pseudo("분기", "Fork", "fork"),
  PseudoJoin: pseudo("결합", "Join", "join"),
  EntryPoint: pseudo("진입점", "Entry Point", "entryPoint"),
  ExitPoint: pseudo("탈출점", "Exit Point", "exitPoint"),
  Terminate: pseudo("종결", "Terminate", "terminate"),
  // interactions
  Lifeline: node("생명선", "Lifeline", "Lifeline", "lifeline"),
  CombinedFragment: node("결합 조각", "Combined Fragment", "CombinedFragment", "fragment"),
  InteractionUse: node("상호작용 사용", "Interaction Use", "InteractionUse", "interaction.use"),
  StateInvariant: node("상태 불변식", "State Invariant", "StateInvariant", "stateinvariant"),
  StateChange: node("상태 변화", "State Change", "StateInvariant", "statechange"),
  TimeConstraint: node("시간 제약", "Time Constraint", "TimeConstraint", "constraint"),
  DurationConstraint: node("기간 제약", "Duration Constraint", "DurationConstraint", "constraint"),

  // relationships
  Association: edge("연관", "Association"),
  DirectedAssociation: edge("방향 연관", "Directed Association"),
  Aggregation: edge("집합", "Aggregation"),
  Composition: edge("합성", "Composition"),
  Generalization: edge("일반화", "Generalization"),
  InterfaceRealization: edge("인터페이스 실체화", "Interface Realization"),
  Dependency: edge("의존", "Dependency"),
  Realization: edge("실체화", "Realization"),
  Usage: edge("사용 (요구 인터페이스)", "Usage"),
  PackageImport: edge("패키지 가져오기", "Package Import"),
  PackageMerge: edge("패키지 병합", "Package Merge"),
  Link: edge("링크", "Link"),
  Connector: edge("커넥터", "Connector"),
  ComponentRealization: edge("컴포넌트 실체화", "Component Realization"),
  CommunicationPath: edge("통신 경로", "Communication Path"),
  Deployment: edge("배치", "Deployment"),
  Manifestation: edge("구현 (manifest)", "Manifestation"),
  Extension: edge("확장", "Extension"),
  Include: edge("포함 (include)", "Include"),
  Extend: edge("확장 (extend)", "Extend"),
  ControlFlow: edge("제어 흐름", "Control Flow"),
  ObjectFlow: edge("객체 흐름", "Object Flow"),
  Transition: edge("전이", "Transition"),
  SyncMessage: edge("동기 메시지", "Synchronous Message"),
  AsyncMessage: edge("비동기 메시지", "Asynchronous Message"),
  AsyncSignal: edge("비동기 시그널", "Asynchronous Signal"),
  ReplyMessage: edge("응답 메시지", "Reply Message"),
  CreateMessage: edge("생성 메시지", "Create Message"),
  DeleteMessage: edge("삭제 메시지", "Delete Message"),
  CommunicationLink: edge("연결", "Link"),
  ForwardMessage: edge("메시지", "Message"),
  NoteLink: edge("노트 연결", "Note Link"),
};

export function tool(id: string): Tool {
  const t = TOOLS[id];
  if (!t) throw new ModelError(`알 수 없는 도구입니다: ${id}`);
  return t;
}

// ---------------------------------------------------------------- notations

/** Figure for an element kind (most specific kinds first). */
const NOTATION: Array<[string, string]> = [
  ["Interface", "interface.box"],
  ["Enumeration", "enumeration.box"],
  ["PrimitiveType", "primitivetype.box"],
  ["DataType", "datatype.box"],
  ["Signal", "signal.box"],
  ["Stereotype", "stereotype"],
  ["Interaction", "class.box"],
  ["Activity", "class.box"],
  ["StateMachine", "class.box"],
  ["Collaboration", "class.box"],
  ["Device", "node"],
  ["ExecutionEnvironment", "node"],
  ["Node", "node"],
  ["Component", "component"],
  ["Class", "class.box"],
  ["Actor", "actor"],
  ["UseCase", "usecase"],
  ["Artifact", "artifact"],
  ["Profile", "profile"],
  ["Model", "model"],
  ["Package", "package"],
  ["MetaclassReference", "metaclass"],
  ["Lifeline", "lifeline"],
  ["CombinedFragment", "fragment"],
  ["InteractionUse", "interaction.use"],
  ["StateInvariant", "stateinvariant"],
  ["Constraint", "constraint"],
  ["InstanceSpecification", "instance"],
  ["CollaborationUse", "collaborationuse"],
  ["Port", "port"],
  ["Property", "part"],
  ["ActivityPartition", "partition"],
  ["InitialNode", "initial"],
  ["ActivityFinalNode", "final"],
  ["FlowFinalNode", "flowfinal"],
  ["DecisionNode", "decision"],
  ["MergeNode", "decision"],
  ["ForkNode", "bar"],
  ["JoinNode", "bar"],
  ["SendSignalAction", "action.send"],
  ["AcceptEventAction", "action.accept"],
  ["Action", "action"],
  ["ObjectNode", "objectnode"],
  ["FinalState", "final"],
  ["State", "state"],
  ["Pseudostate", "pseudostate"],
];

/** Figures that may hold other figures (drawn behind them, moved with them). */
export const CONTAINER_NOTATIONS: ReadonlySet<string> = new Set([
  "package",
  "model",
  "profile",
  "subject",
  "partition",
  "fragment",
  "interaction.use",
  "node",
  "component",
  "state",
  "class.box",
  "collaboration",
]);

/** The figure showing an element on a diagram of the given kind. */
export function notationFor(repo: Repository, element: string, kind?: DiagramKind): string {
  if (repo.isKindOf(element, "Lifeline")) {
    if (kind === "communication") return "lifeline.box";
    if (kind === "timing") return "timeline";
  }
  if (repo.isKindOf(element, "StateInvariant") && kind === "timing") return "statechange";
  if (repo.isKindOf(element, "Collaboration") && kind === "compositeStructure") return "collaboration";
  if (repo.data(element).mc === "CallBehaviorAction") {
    const behavior = repo.get<string | undefined>(element, "behavior");
    if (kind === "interactionOverview" || (behavior !== undefined && repo.has(behavior) && repo.isKindOf(behavior, "Interaction"))) {
      return "interaction.use";
    }
  }
  if (repo.data(element).mc === "Component" && kind === "usecase") return "subject";
  if (repo.isKindOf(element, "Property") && kind !== undefined && kind !== "compositeStructure" && kind !== "component") {
    throw new ModelError("속성은 분류자 안에 표시됩니다. 파트·포트는 복합 구조·컴포넌트 다이어그램에 그리세요.");
  }
  for (const [mc, notation] of NOTATION) if (repo.isKindOf(element, mc)) return notation;
  throw new ModelError(`${repo.data(element).mc} 요소는 다이어그램에 그릴 수 없습니다.`);
}

/** Default size [w, h] of new figures, before the renderer fits them to their text. */
export const DEFAULT_SIZE: Record<string, [number, number]> = {
  "class.box": [160, 70],
  "interface.box": [160, 70],
  "interface.ball": [26, 26],
  "enumeration.box": [160, 70],
  "datatype.box": [160, 70],
  "primitivetype.box": [160, 50],
  "signal.box": [160, 70],
  stereotype: [160, 70],
  metaclass: [140, 50],
  package: [200, 140],
  model: [200, 140],
  profile: [200, 140],
  note: [160, 60],
  constraint: [140, 30],
  lifeline: [100, 40],
  "lifeline.box": [120, 40],
  timeline: [600, 120],
  statechange: [10, 10],
  fragment: [320, 160],
  "interaction.use": [220, 70],
  stateinvariant: [100, 30],
  instance: [160, 60],
  component: [180, 90],
  subject: [260, 320],
  port: [16, 16],
  part: [120, 50],
  artifact: [150, 60],
  node: [200, 120],
  collaboration: [200, 110],
  collaborationuse: [160, 60],
  actor: [40, 80],
  usecase: [150, 60],
  action: [130, 50],
  "action.send": [140, 50],
  "action.accept": [140, 50],
  initial: [20, 20],
  final: [24, 24],
  flowfinal: [24, 24],
  decision: [30, 30],
  bar: [100, 6],
  objectnode: [120, 50],
  partition: [220, 360],
  state: [140, 60],
  pseudostate: [20, 20],
};

/** Smallest size a user may resize a figure to (the renderer may need more for its text). */
export const MIN_SIZE: Record<string, [number, number]> = {
  port: [10, 10],
  initial: [12, 12],
  final: [16, 16],
  flowfinal: [16, 16],
  decision: [20, 20],
  bar: [20, 4],
  pseudostate: [12, 12],
  statechange: [6, 6],
  actor: [24, 50],
};

export function defaultSize(notation: string, props?: Record<string, unknown>): [number, number] {
  if (notation === "pseudostate" && (props?.kind === "fork" || props?.kind === "join")) return [100, 6];
  return DEFAULT_SIZE[notation] ?? [120, 60];
}
