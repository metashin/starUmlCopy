/**
 * UML 2.5.1 metaclasses used by FreeModeler, plus FreeModeler extensions.
 *
 * Names of metaclasses and features follow the OMG UML 2.5.1 specification.
 * Simplifications and extensions are marked "FM:" and listed in
 * docs/04_UML데이터모델정의서.md. This file has the common structure, classes and
 * interactions; uml-diagrams.ts adds the metaclasses of the other diagram kinds.
 */
import {
  bool,
  type Cascade,
  contains,
  enumOf,
  int,
  json,
  meta,
  ref,
  str,
} from "./metamodel.ts";

export const VISIBILITIES = ["public", "protected", "private", "package"] as const;
export const AGGREGATIONS = ["none", "shared", "composite"] as const;
export const DIRECTIONS = ["in", "inout", "out", "return"] as const;
export const CONCURRENCIES = ["sequential", "guarded", "concurrent"] as const;
/** FM: how an association end is drawn. UML derives navigability from end ownership. */
export const NAVIGABILITIES = ["unspecified", "navigable", "nonnavigable"] as const;
export const MESSAGE_SORTS = [
  "synchCall",
  "asynchCall",
  "asynchSignal",
  "createMessage",
  "deleteMessage",
  "reply",
] as const;
export const INTERACTION_OPERATORS = [
  "alt",
  "opt",
  "par",
  "loop",
  "critical",
  "neg",
  "assert",
  "strict",
  "seq",
  "ignore",
  "consider",
  "break",
] as const;

/** Delete the owning association when one of its ends loses its type. */
const endTypeLost: Cascade = (ctx, referrer) => {
  const owner = ctx.ownerOf(referrer);
  return owner !== undefined && ctx.metaclassOf(owner)?.isKindOf("Association") ? owner : null;
};

// ------------------------------------------------------------------ common structure (UML 7)

export const Element = meta("Element", {
  abstract: true,
  features: {
    ownedComment: contains("Comment"),
    // FM: elements kept verbatim from an imported file because FreeModeler does not model them yet.
    ownedOpaque: contains("Opaque"),
    // UML: stereotype applications are instances of the stereotypes. FM: references plus
    // tag values keyed by the stereotype attribute's id.
    appliedStereotype: ref("Stereotype", { many: true }),
    taggedValue: json(),
  },
});

export const Comment = meta("Comment", {
  supers: [Element],
  features: { body: str(), annotatedElement: ref("Element", { many: true }) },
});

/** FM: an element imported from another format and kept as-is (see ext). */
export const Opaque = meta("Opaque", { supers: [Element], extension: true });

export const NamedElement = meta("NamedElement", {
  abstract: true,
  supers: [Element],
  features: { name: str(), visibility: enumOf(VISIBILITIES) },
});

export const Namespace = meta("Namespace", {
  abstract: true,
  supers: [NamedElement],
  features: {
    // FM: diagrams are owned by a namespace (their context).
    ownedDiagram: contains("Diagram"),
    ownedRule: contains("Constraint"),
    packageImport: contains("PackageImport"),
  },
});

export const PackageableElement = meta("PackageableElement", { abstract: true, supers: [NamedElement] });
export const Type = meta("Type", { abstract: true, supers: [PackageableElement] });
export const RedefinableElement = meta("RedefinableElement", {
  abstract: true,
  supers: [NamedElement],
  features: { isLeaf: bool() },
});

export const TypedElement = meta("TypedElement", {
  abstract: true,
  supers: [NamedElement],
  features: {
    type: ref("Type", { cascade: endTypeLost }),
    // FM: a type given only as text (e.g. "String") when no Type element exists.
    typeName: str(),
  },
});

export const MultiplicityElement = meta("MultiplicityElement", {
  abstract: true,
  supers: [Element],
  features: {
    lower: int(),
    /** -1 stands for the unlimited natural "*". */
    upper: int(),
    isOrdered: bool(false),
    isUnique: bool(true),
  },
});

export const Relationship = meta("Relationship", { abstract: true, supers: [Element] });
export const DirectedRelationship = meta("DirectedRelationship", { abstract: true, supers: [Relationship] });

// ------------------------------------------------------------------ packages (UML 12)

export const Package = meta("Package", {
  supers: [Namespace, PackageableElement],
  features: { packagedElement: contains("PackageableElement"), packageMerge: contains("PackageMerge") },
});
export const Model = meta("Model", { supers: [Package] });

/** FM: the root of a project. */
export const Project = meta("Project", {
  supers: [Namespace],
  extension: true,
  features: { packagedElement: contains("PackageableElement") },
});

// ------------------------------------------------------------------ classifiers (UML 9-11)

export const Classifier = meta("Classifier", {
  abstract: true,
  supers: [Namespace, Type, RedefinableElement],
  features: {
    isAbstract: bool(),
    generalization: contains("Generalization"),
    // FM: relationships kept with their source classifier (as many tools do).
    ownedRelationship: contains("Relationship"),
    collaborationUse: contains("CollaborationUse"),
  },
});

export const StructuredClassifier = meta("StructuredClassifier", {
  abstract: true,
  supers: [Classifier],
  features: { ownedAttribute: contains("Property"), ownedConnector: contains("Connector") },
});
export const EncapsulatedClassifier = meta("EncapsulatedClassifier", { abstract: true, supers: [StructuredClassifier] });

export const BehavioredClassifier = meta("BehavioredClassifier", {
  abstract: true,
  supers: [Classifier],
  features: {
    ownedBehavior: contains("Behavior"),
    interfaceRealization: contains("InterfaceRealization"),
  },
});

export const Class = meta("Class", {
  supers: [EncapsulatedClassifier, BehavioredClassifier],
  features: {
    isActive: bool(),
    ownedOperation: contains("Operation"),
    nestedClassifier: contains("Classifier"),
  },
});

export const Interface = meta("Interface", {
  supers: [Classifier],
  features: {
    ownedAttribute: contains("Property"),
    ownedOperation: contains("Operation"),
    nestedClassifier: contains("Classifier"),
  },
});

export const DataType = meta("DataType", {
  supers: [Classifier],
  features: { ownedAttribute: contains("Property"), ownedOperation: contains("Operation") },
});
export const PrimitiveType = meta("PrimitiveType", { supers: [DataType] });
export const Enumeration = meta("Enumeration", {
  supers: [DataType],
  features: { ownedLiteral: contains("EnumerationLiteral") },
});
// UML: EnumerationLiteral is an InstanceSpecification. FM: named element only.
export const EnumerationLiteral = meta("EnumerationLiteral", { supers: [NamedElement] });

export const Signal = meta("Signal", {
  supers: [Classifier],
  features: { ownedAttribute: contains("Property") },
});

export const Property = meta("Property", {
  supers: [TypedElement, MultiplicityElement, RedefinableElement],
  features: {
    isStatic: bool(),
    isReadOnly: bool(),
    isDerived: bool(),
    isID: bool(),
    aggregation: enumOf(AGGREGATIONS, "none"),
    // UML: defaultValue is a ValueSpecification. FM: its text.
    defaultValue: str(),
    navigability: enumOf(NAVIGABILITIES, "unspecified"),
  },
});

export const Operation = meta("Operation", {
  supers: [NamedElement, RedefinableElement],
  features: {
    isStatic: bool(),
    isAbstract: bool(),
    isQuery: bool(),
    concurrency: enumOf(CONCURRENCIES, "sequential"),
    ownedParameter: contains("Parameter"),
  },
});

export const Parameter = meta("Parameter", {
  supers: [TypedElement, MultiplicityElement],
  features: { direction: enumOf(DIRECTIONS, "in"), defaultValue: str() },
});

export const Generalization = meta("Generalization", {
  supers: [DirectedRelationship],
  features: {
    general: ref("Classifier", { cascade: "delete" }),
    // UML: specific is the owner. FM: stored, because imported files may place it elsewhere.
    specific: ref("Classifier", { cascade: "delete" }),
  },
});

export const Dependency = meta("Dependency", {
  supers: [PackageableElement, DirectedRelationship],
  features: {
    // UML: client/supplier are [1..*]. FM: one each.
    client: ref("NamedElement", { cascade: "delete" }),
    supplier: ref("NamedElement", { cascade: "delete" }),
  },
});
export const Abstraction = meta("Abstraction", { supers: [Dependency] });
export const Realization = meta("Realization", { supers: [Abstraction] });
export const Usage = meta("Usage", { supers: [Dependency] });

export const InterfaceRealization = meta("InterfaceRealization", {
  supers: [Realization],
  features: {
    contract: ref("Interface", { cascade: "delete" }),
    implementingClassifier: ref("Classifier", { cascade: "delete" }),
  },
});

export const Association = meta("Association", {
  supers: [Classifier, Relationship],
  // UML: memberEnd/ownedEnd/navigableOwnedEnd. FM: both ends are owned (ownedEnd, in order).
  features: { ownedEnd: contains("Property") },
});

// ------------------------------------------------------------------ interactions (UML 13, 17)

export const Behavior = meta("Behavior", { abstract: true, supers: [Class] });

export const Collaboration = meta("Collaboration", {
  supers: [StructuredClassifier, BehavioredClassifier],
});

export const InteractionFragment = meta("InteractionFragment", { abstract: true, supers: [NamedElement] });

export const Interaction = meta("Interaction", {
  supers: [Behavior, InteractionFragment],
  features: {
    lifeline: contains("Lifeline"),
    message: contains("Message"),
    fragment: contains("InteractionFragment"),
  },
});

export const Lifeline = meta("Lifeline", {
  supers: [NamedElement],
  features: { represents: ref("Property") },
});

export const Message = meta("Message", {
  supers: [NamedElement],
  features: {
    messageSort: enumOf(MESSAGE_SORTS, "synchCall"),
    signature: ref("NamedElement"),
    // UML: sendEvent/receiveEvent occurrence specifications. FM (P1): the lifelines directly.
    sender: ref("Lifeline", { cascade: "delete" }),
    receiver: ref("Lifeline", { cascade: "delete" }),
    // UML: argument ValueSpecifications. FM: their text.
    argumentText: str(),
    assignmentTarget: str(),
    // Communication diagrams: the connector the message travels on.
    connector: ref("Connector"),
  },
});

export const CombinedFragment = meta("CombinedFragment", {
  supers: [InteractionFragment],
  features: {
    interactionOperator: enumOf(INTERACTION_OPERATORS, "seq"),
    operand: contains("InteractionOperand"),
  },
});

export const InteractionOperand = meta("InteractionOperand", {
  supers: [InteractionFragment],
  // UML: guard is an InteractionConstraint. FM: its text.
  features: { guard: str() },
});

// ------------------------------------------------------------------ notation (FM)

export const Diagram = meta("Diagram", {
  supers: [Element],
  extension: true,
  notation: true,
  features: {
    name: str(),
    /** class, sequence, usecase, ... (diagram/kinds.ts) */
    kind: str(),
    isDefault: bool(),
    views: contains("View"),
    /** Default format of the diagram's figures (fill, line, text colours, font). */
    style: json(),
  },
});

export const View = meta("View", {
  abstract: true,
  supers: [Element],
  extension: true,
  notation: true,
  features: { element: ref("Element", { cascade: "delete" }) },
});

export const Shape = meta("Shape", {
  supers: [View],
  features: {
    x: int(0),
    y: int(0),
    w: int(0),
    h: int(0),
    /** Which figure to draw, e.g. class.box, interface.ball, note. */
    notation: str(),
    /** Text of view-only shapes such as notes. */
    text: str(),
    options: json(),
    style: json(),
  },
});

export const Edge = meta("Edge", {
  supers: [View],
  features: {
    source: ref("View", { cascade: "delete" }),
    target: ref("View", { cascade: "delete" }),
    /** Polyline points [[x, y], ...]. */
    points: json(),
    routing: enumOf(["straight", "orthogonal", "curved"], "straight"),
    style: json(),
  },
});
