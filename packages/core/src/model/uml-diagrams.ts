/**
 * UML 2.5.1 metaclasses of the diagram kinds beyond class and sequence:
 * use cases, activities, state machines, packages, components, deployments,
 * objects, composite structures, timing and profiles.
 *
 * Names follow the OMG UML 2.5.1 specification. Behaviour bodies, guards,
 * triggers and other ValueSpecifications are kept as text ("FM:" notes);
 * docs/04_UML데이터모델정의서.md section 10 lists every difference.
 */
import { type Cascade, bool, contains, enumOf, int, meta, ref, str } from "./metamodel.ts";
import {
  Abstraction,
  Association,
  Behavior,
  BehavioredClassifier,
  Class,
  Classifier,
  DirectedRelationship,
  Element,
  InteractionFragment,
  MultiplicityElement,
  NamedElement,
  Namespace,
  Package,
  PackageableElement,
  Property,
  Realization,
  RedefinableElement,
  Relationship,
  TypedElement,
  Dependency,
  VISIBILITIES,
} from "./uml.ts";

/** Delete the owner of the referring element (e.g. the connector of a connector end). */
const ownerToo: Cascade = (ctx, referrer) => ctx.ownerOf(referrer) ?? null;

// ------------------------------------------------------------------ constraints (UML 7.6, 8.5)

export const Constraint = meta("Constraint", {
  supers: [PackageableElement],
  // UML: specification is a ValueSpecification. FM: its text.
  features: { specification: str(), constrainedElement: ref("Element", { many: true }) },
});
// UML: TimeConstraint and DurationConstraint specialize IntervalConstraint. FM: Constraint directly.
export const TimeConstraint = meta("TimeConstraint", { supers: [Constraint] });
export const DurationConstraint = meta("DurationConstraint", { supers: [Constraint] });

// ------------------------------------------------------------------ packages (UML 12.2)

export const PackageImport = meta("PackageImport", {
  supers: [DirectedRelationship],
  features: {
    importedPackage: ref("Package", { cascade: "delete" }),
    // UML: the owner. FM: stored.
    importingNamespace: ref("Namespace", { cascade: "delete" }),
    visibility: enumOf(VISIBILITIES, "public"),
  },
});

export const PackageMerge = meta("PackageMerge", {
  supers: [DirectedRelationship],
  features: {
    mergedPackage: ref("Package", { cascade: "delete" }),
    receivingPackage: ref("Package", { cascade: "delete" }),
  },
});

// ------------------------------------------------------------------ interactions: more fragments (UML 17)

export const InteractionUse = meta("InteractionUse", {
  supers: [InteractionFragment],
  features: { refersTo: ref("Interaction"), covered: ref("Lifeline", { many: true }) },
});

export const StateInvariant = meta("StateInvariant", {
  supers: [InteractionFragment],
  features: {
    // UML: covered is [1] and invariant a Constraint. FM: the lifeline and the state text.
    covered: ref("Lifeline", { cascade: "delete" }),
    invariant: str(),
    /** FM: position on the time axis of a timing diagram. */
    time: int(0),
  },
});

// ------------------------------------------------------------------ use cases (UML 18)

export const Actor = meta("Actor", { supers: [BehavioredClassifier] });

export const ExtensionPoint = meta("ExtensionPoint", { supers: [RedefinableElement] });

export const UseCase = meta("UseCase", {
  supers: [BehavioredClassifier],
  features: {
    include: contains("Include"),
    extend: contains("Extend"),
    extensionPoint: contains("ExtensionPoint"),
    subject: ref("Classifier", { many: true }),
  },
});

export const Include = meta("Include", {
  supers: [DirectedRelationship, NamedElement],
  features: {
    addition: ref("UseCase", { cascade: "delete" }),
    // UML: the owner. FM: stored.
    includingCase: ref("UseCase", { cascade: "delete" }),
  },
});

export const Extend = meta("Extend", {
  supers: [DirectedRelationship, NamedElement],
  features: {
    extendedCase: ref("UseCase", { cascade: "delete" }),
    // UML: the owner. FM: stored.
    extension: ref("UseCase", { cascade: "delete" }),
    // UML: condition is a Constraint. FM: its text.
    condition: str(),
    extensionLocation: ref("ExtensionPoint", { many: true }),
  },
});

// ------------------------------------------------------------------ components and deployments (UML 11.6, 19)

export const Component = meta("Component", {
  supers: [Class],
  features: {
    isIndirectlyInstantiated: bool(true),
    packagedElement: contains("PackageableElement"),
    realization: contains("ComponentRealization"),
  },
});

/** client: the realizing classifier, supplier: the component (UML: realizingClassifier / abstraction). */
export const ComponentRealization = meta("ComponentRealization", { supers: [Realization] });

export const Port = meta("Port", {
  supers: [Property],
  features: { isBehavior: bool(), isService: bool(true), isConjugated: bool() },
});

export const Connector = meta("Connector", {
  supers: [RedefinableElement],
  features: {
    kind: enumOf(["assembly", "delegation"], "assembly"),
    end: contains("ConnectorEnd"),
    type: ref("Association"),
  },
});

export const ConnectorEnd = meta("ConnectorEnd", {
  supers: [MultiplicityElement],
  // UML: role. FM: endRole, because "role" is a reserved key of the file format.
  features: { endRole: ref("Property", { cascade: ownerToo }), partWithPort: ref("Property") },
});

export const CollaborationUse = meta("CollaborationUse", {
  supers: [NamedElement],
  features: { type: ref("Collaboration") },
});

export const Artifact = meta("Artifact", {
  supers: [Classifier],
  features: {
    fileName: str(),
    nestedArtifact: contains("Artifact"),
    manifestation: contains("Manifestation"),
    ownedAttribute: contains("Property"),
    ownedOperation: contains("Operation"),
  },
});

/** client: the artifact, supplier: the manifested element (UML: utilizedElement). */
export const Manifestation = meta("Manifestation", { supers: [Abstraction] });

export const Node = meta("Node", {
  supers: [Class],
  features: { nestedNode: contains("Node"), deployment: contains("Deployment") },
});
export const Device = meta("Device", { supers: [Node] });
export const ExecutionEnvironment = meta("ExecutionEnvironment", { supers: [Node] });

/** client: the node (UML: location), supplier: the artifact (UML: deployedArtifact). */
export const Deployment = meta("Deployment", { supers: [Dependency] });

export const CommunicationPath = meta("CommunicationPath", { supers: [Association] });

// ------------------------------------------------------------------ objects (UML 9.8)

export const InstanceSpecification = meta("InstanceSpecification", {
  supers: [PackageableElement],
  features: {
    classifier: ref("Classifier", { many: true }),
    // UML: a ValueSpecification. FM: its text.
    specification: str(),
    slot: contains("Slot"),
  },
});

export const Slot = meta("Slot", {
  supers: [Element],
  // UML: value is a list of ValueSpecifications. FM: their text.
  features: { definingFeature: ref("Property", { cascade: "delete" }), value: str() },
});

/** FM: a link between two instances. UML models it as an InstanceSpecification of an Association. */
export const Link = meta("Link", {
  supers: [PackageableElement, Relationship],
  extension: true,
  features: {
    source: ref("InstanceSpecification", { cascade: "delete" }),
    target: ref("InstanceSpecification", { cascade: "delete" }),
    association: ref("Association"),
  },
});

// ------------------------------------------------------------------ activities (UML 15, 16)

export const Activity = meta("Activity", {
  supers: [Behavior],
  features: {
    node: contains("ActivityNode"),
    edge: contains("ActivityEdge"),
    group: contains("ActivityGroup"),
  },
});

export const ActivityGroup = meta("ActivityGroup", { abstract: true, supers: [NamedElement] });

export const ActivityPartition = meta("ActivityPartition", {
  supers: [ActivityGroup],
  features: { represents: ref("Element"), subpartition: contains("ActivityPartition") },
});

export const ActivityNode = meta("ActivityNode", {
  abstract: true,
  supers: [RedefinableElement],
  features: { inPartition: ref("ActivityPartition", { many: true }) },
});

export const ActivityEdge = meta("ActivityEdge", {
  abstract: true,
  supers: [RedefinableElement],
  features: {
    source: ref("ActivityNode", { cascade: "delete" }),
    target: ref("ActivityNode", { cascade: "delete" }),
    // UML: ValueSpecifications. FM: their text.
    guard: str(),
    weight: str(),
  },
});
export const ControlFlow = meta("ControlFlow", { supers: [ActivityEdge] });
export const ObjectFlow = meta("ObjectFlow", { supers: [ActivityEdge] });

export const ControlNode = meta("ControlNode", { abstract: true, supers: [ActivityNode] });
export const InitialNode = meta("InitialNode", { supers: [ControlNode] });
export const FinalNode = meta("FinalNode", { abstract: true, supers: [ControlNode] });
export const ActivityFinalNode = meta("ActivityFinalNode", { supers: [FinalNode] });
export const FlowFinalNode = meta("FlowFinalNode", { supers: [FinalNode] });
export const DecisionNode = meta("DecisionNode", { supers: [ControlNode] });
export const MergeNode = meta("MergeNode", { supers: [ControlNode] });
export const ForkNode = meta("ForkNode", { supers: [ControlNode] });
export const JoinNode = meta("JoinNode", { supers: [ControlNode] });

export const ExecutableNode = meta("ExecutableNode", { abstract: true, supers: [ActivityNode] });
export const Action = meta("Action", { abstract: true, supers: [ExecutableNode] });
// UML: body is a list of strings with languages. FM: one text.
export const OpaqueAction = meta("OpaqueAction", { supers: [Action], features: { body: str() } });
export const CallBehaviorAction = meta("CallBehaviorAction", { supers: [Action], features: { behavior: ref("Behavior") } });
export const CallOperationAction = meta("CallOperationAction", { supers: [Action], features: { operation: ref("Operation") } });
export const SendSignalAction = meta("SendSignalAction", { supers: [Action], features: { signal: ref("Signal") } });
// UML: triggers are Trigger elements with events. FM: their text.
export const AcceptEventAction = meta("AcceptEventAction", { supers: [Action], features: { trigger: str() } });

// UML: ObjectNode is abstract. FM: concrete, for a plain object node.
export const ObjectNode = meta("ObjectNode", { supers: [ActivityNode, TypedElement] });
export const CentralBufferNode = meta("CentralBufferNode", { supers: [ObjectNode] });
export const DataStoreNode = meta("DataStoreNode", { supers: [CentralBufferNode] });
export const ActivityParameterNode = meta("ActivityParameterNode", {
  supers: [ObjectNode],
  features: { parameter: ref("Parameter") },
});

// ------------------------------------------------------------------ state machines (UML 14)

export const PSEUDOSTATE_KINDS = [
  "initial",
  "deepHistory",
  "shallowHistory",
  "join",
  "fork",
  "junction",
  "choice",
  "entryPoint",
  "exitPoint",
  "terminate",
] as const;

export const StateMachine = meta("StateMachine", {
  supers: [Behavior],
  features: { region: contains("Region"), connectionPoint: contains("Pseudostate") },
});

export const Region = meta("Region", {
  supers: [Namespace, RedefinableElement],
  features: { subvertex: contains("Vertex"), transition: contains("Transition") },
});

export const Vertex = meta("Vertex", { abstract: true, supers: [NamedElement] });

export const State = meta("State", {
  supers: [Vertex, Namespace, RedefinableElement],
  features: {
    region: contains("Region"),
    connectionPoint: contains("Pseudostate"),
    submachine: ref("StateMachine"),
    // UML: Behaviors. FM: their text.
    entry: str(),
    doActivity: str(),
    exit: str(),
  },
});
export const FinalState = meta("FinalState", { supers: [State] });

export const Pseudostate = meta("Pseudostate", {
  supers: [Vertex],
  features: { kind: enumOf(PSEUDOSTATE_KINDS, "initial") },
});

export const Transition = meta("Transition", {
  supers: [Namespace, RedefinableElement],
  features: {
    kind: enumOf(["external", "internal", "local"], "external"),
    source: ref("Vertex", { cascade: "delete" }),
    target: ref("Vertex", { cascade: "delete" }),
    // UML: Trigger elements, a Constraint and a Behavior. FM: their text.
    trigger: str(),
    guard: str(),
    effect: str(),
  },
});

// ------------------------------------------------------------------ profiles (UML 12.3)

export const Profile = meta("Profile", { supers: [Package] });
export const Stereotype = meta("Stereotype", { supers: [Class] });

/** FM: a UML metaclass named in a profile (UML: an ElementImport of the metaclass). */
export const MetaclassReference = meta("MetaclassReference", { supers: [PackageableElement], extension: true });

/** UML: an Association with an ExtensionEnd. FM: a relationship between the stereotype and the metaclass. */
export const Extension = meta("Extension", {
  supers: [PackageableElement, Relationship],
  features: {
    stereotype: ref("Stereotype", { cascade: "delete" }),
    metaclass: ref("MetaclassReference", { cascade: "delete" }),
    isRequired: bool(),
  },
});
