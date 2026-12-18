"""UML operations on the generic element tree: create, connect, edit, delete.

The element and view structures written here follow the publicly visible .mdj
file format (element types, property names, ``$ref`` links). FreeModeler does
not use or derive from StarUML's program code.
"""

from __future__ import annotations

from typing import Any, Iterable

from . import notation
from .core import Element, ModelError, Project, Ref

NODE_VIEW = {
    "UMLClass": "UMLClassView",
    "UMLInterface": "UMLInterfaceView",
    "UMLEnumeration": "UMLEnumerationView",
    "UMLDataType": "UMLDataTypeView",
    "UMLSignal": "UMLSignalView",
}
EDGE_VIEW = {
    "UMLAssociation": "UMLAssociationView",
    "UMLGeneralization": "UMLGeneralizationView",
    "UMLDependency": "UMLDependencyView",
    "UMLInterfaceRealization": "UMLInterfaceRealizationView",
}
DEFAULT_NAME = {
    "UMLPackage": "Package",
    "UMLClass": "Class",
    "UMLInterface": "Interface",
    "UMLEnumeration": "Enumeration",
    "UMLDataType": "DataType",
    "UMLSignal": "Signal",
}
AGGREGATIONS = ("none", "shared", "composite")
# Association end navigability as written in .mdj files (older files use booleans).
NAVIGABILITIES = ("unspecified", "navigable", "nonnavigable")
VISIBILITIES = ("public", "protected", "private", "package")
CONCURRENCIES = ("sequential", "guarded", "concurrent")
DIRECTIONS = ("in", "inout", "out", "return")
RELATIONSHIP_TYPES = tuple(EDGE_VIEW)
CLASSIFIER_TYPES = ("UMLClass", "UMLInterface", "UMLEnumeration", "UMLDataType", "UMLPrimitiveType", "UMLSignal")
NAMESPACE_TYPES = ("UMLModel", "UMLPackage")
# Member element type -> (owner's list property, default name).
MEMBERS = {
    "UMLAttribute": ("attributes", "Attribute"),
    "UMLOperation": ("operations", "Operation"),
    "UMLEnumerationLiteral": ("literals", "EnumerationLiteral"),
}

_NAME_LABELS = ("stereotypeLabel", "nameLabel", "namespaceLabel", "propertyLabel")
_COMPARTMENTS = {
    "attributeCompartment": "UMLAttributeCompartmentView",
    "operationCompartment": "UMLOperationCompartmentView",
    "receptionCompartment": "UMLReceptionCompartmentView",
    "templateParameterCompartment": "UMLTemplateParameterCompartmentView",
}
_EDGE_LABELS = ("nameLabel", "stereotypeLabel", "propertyLabel")
_END_LABELS = ("RoleNameLabel", "PropertyLabel", "MultiplicityLabel")


# ---------------------------------------------------------------- queries


def is_diagram(element: Element) -> bool:
    return element.type.endswith("Diagram")


def diagrams(project: Project) -> list[Element]:
    return [e for e in project.root.walk() if is_diagram(e)]


def navigability(end: Element | None) -> str:
    """'navigable', 'nonnavigable' or 'unspecified' for an association end."""
    if not isinstance(end, Element):
        return "unspecified"
    value = end.get("navigable")
    if value is True or value == "navigable":
        return "navigable"
    if value is False or value == "nonnavigable":
        return "nonnavigable"
    return "unspecified"


def is_edge_view(view: Element) -> bool:
    return isinstance(view.get("head"), Ref) and isinstance(view.get("tail"), Ref)


def is_node_view(view: Element) -> bool:
    return not is_edge_view(view) and "left" in view.props and "top" in view.props


def model_of(project: Project, view: Element) -> Element | None:
    target = project.deref(view.get("model"))
    return target if isinstance(target, Element) else None


def views_of(project: Project, element: Element) -> list[Element]:
    """Top-level diagram views (in any diagram) that show ``element``."""
    result = []
    for diagram in diagrams(project):
        for view in diagram.get("ownedViews") or []:
            model = view.get("model") if isinstance(view, Element) else None
            if isinstance(model, Ref) and model.id == element.id:
                result.append(view)
    return result


def edges_attached(project: Project, view: Element) -> list[Element]:
    diagram = view.parent
    if diagram is None:
        return []
    return [
        v
        for v in diagram.get("ownedViews") or []
        if isinstance(v, Element) and is_edge_view(v) and view.id in (v.get("head").id, v.get("tail").id)
    ]


def find_classifier(project: Project, name: str) -> Element | None:
    """The single class/interface/... named ``name``, or None if absent or ambiguous."""
    matches = [e for e in project.elements(CLASSIFIER_TYPES) if e.name == name]
    return matches[0] if len(matches) == 1 else None


def unique_name(owner: Element, base: str) -> str:
    used = {child.name for child in owner.children()}
    number = 1
    while f"{base}{number}" in used:
        number += 1
    return f"{base}{number}"


def classifier_names(project: Project) -> list[str]:
    return sorted({e.name for e in project.elements(CLASSIFIER_TYPES) if e.name})


# ---------------------------------------------------------------- inheritance


def _related(project: Project, element: Element, rel_type: str) -> list[Element]:
    result = []
    for rel in project.elements(rel_type):
        source, target = project.deref(rel.get("source")), project.deref(rel.get("target"))
        if source is element and isinstance(target, Element) and target not in result:
            result.append(target)
    return result


def parents(project: Project, classifier: Element) -> list[Element]:
    """Direct superclasses (targets of generalizations from ``classifier``)."""
    return _related(project, classifier, "UMLGeneralization")


def realized_interfaces(project: Project, classifier: Element) -> list[Element]:
    return _related(project, classifier, "UMLInterfaceRealization")


def required_interfaces(project: Project, classifier: Element) -> list[Element]:
    """Interfaces the classifier uses (dependencies to interfaces)."""
    return [t for t in _related(project, classifier, "UMLDependency") if t.type == "UMLInterface"]


def ancestors(project: Project, classifier: Element, interfaces: bool = True) -> list[Element]:
    """All superclasses (and realized interfaces), nearest first, each once."""
    result: list[Element] = []
    queue = [classifier]
    while queue:
        current = queue.pop(0)
        found = parents(project, current) + (realized_interfaces(project, current) if interfaces else [])
        for item in found:
            if item is not classifier and item not in result:
                result.append(item)
                queue.append(item)
    return result


def _member_key(project: Project, member: Element) -> tuple:
    if member.type == "UMLOperation":
        from . import notation

        inputs = notation.parameters_of(member)[0]
        return member.name, tuple(notation.type_text(project, p.get("type")) for p in inputs)
    return (member.name,)


def all_members(project: Project, classifier: Element, key: str) -> list[tuple[Element, Element]]:
    """(member, owner) pairs: own members first, then inherited ones that are not
    overridden (same name, and for operations the same parameter types)."""
    result: list[tuple[Element, Element]] = []
    seen: set[tuple] = set()
    for owner in [classifier, *ancestors(project, classifier)]:
        for member in owner.get(key) or []:
            if not isinstance(member, Element):
                continue
            signature = _member_key(project, member)
            if signature not in seen:
                seen.add(signature)
                result.append((member, owner))
    return result


# ---------------------------------------------------------------- creation


def namespace_of(element: Element) -> Element | None:
    """The nearest model or package that contains ``element``."""
    owner = element.parent
    while owner is not None and owner.type not in NAMESPACE_TYPES:
        owner = owner.parent
    return owner


def new_project(name: str = "Untitled", kind: str = "sequence") -> Project:
    """A new project whose default diagram is a sequence (or class) diagram."""
    root = Element("Project", props={"name": name})
    model = root.append("ownedElements", Element("UMLModel", props={"name": "Model"}))
    if kind == "class":
        add_class_diagram(model, "Main", default=True)
    else:
        add_sequence_diagram(model, "Main", default=True)
    return Project(root)


def _diagram_name(owner: Element, base: str) -> str:
    used = {e.name for e in owner.walk() if is_diagram(e)}
    number = 1
    while f"{base}{number}" in used:
        number += 1
    return f"{base}{number}"


def add_class_diagram(owner: Element, name: str | None = None, default: bool = False) -> Element:
    diagram = Element("UMLClassDiagram", props={"name": name or _diagram_name(owner, "ClassDiagram")})
    if default:
        diagram.set("defaultDiagram", True)
    diagram.set("ownedViews", [])
    owner.append("ownedElements", diagram)
    return diagram


def add_sequence_diagram(owner: Element, name: str | None = None, default: bool = False) -> Element:
    """A sequence diagram lives in an interaction, which lives in a collaboration:
    Collaboration > Interaction > SequenceDiagram (lifeline roles are collaboration attributes)."""
    collaboration = owner.append(
        "ownedElements", Element("UMLCollaboration", props={"name": unique_name(owner, "Collaboration")})
    )
    interaction = collaboration.append("ownedElements", Element("UMLInteraction", props={"name": "Interaction1"}))
    diagram = Element("UMLSequenceDiagram", props={"name": name or _diagram_name(owner, "SequenceDiagram")})
    if default:
        diagram.set("defaultDiagram", True)
    diagram.set("ownedViews", [])
    interaction.append("ownedElements", diagram)
    return diagram


def name_compartment(model: Element) -> Element:
    compartment = Element("UMLNameCompartmentView", props={"model": Ref(model.id)})
    labels = [Element("LabelView") for _ in _NAME_LABELS]
    compartment.set("subViews", labels)
    for key, label in zip(_NAME_LABELS, labels):
        compartment.set(key, Ref(label.id))
    return compartment


def _node_view(view_type: str, model: Element, x: int, y: int) -> Element:
    names = name_compartment(model)
    kinds = dict(_COMPARTMENTS)
    if view_type == "UMLEnumerationView":
        kinds = {"literalCompartment": "UMLEnumerationLiteralCompartmentView", **kinds}
    compartments = {key: Element(type_, props={"model": Ref(model.id), "subViews": []}) for key, type_ in kinds.items()}
    view = Element(view_type)
    view.set("model", Ref(model.id))
    view.set("subViews", [names, *compartments.values()])
    view.set("left", x)
    view.set("top", y)
    view.set("width", 0)
    view.set("height", 0)
    view.set("nameCompartment", Ref(names.id))
    for key, compartment in compartments.items():
        view.set(key, Ref(compartment.id))
    return view


def _edge_view(view_type: str, rel: Element, tail_view: Element, head_view: Element) -> Element:
    view = Element(view_type)
    view.set("model", Ref(rel.id))
    sub_views = []
    deferred_refs: dict[str, Ref] = {}
    for key in _EDGE_LABELS:
        label = Element("EdgeLabelView", props={"model": Ref(rel.id)})
        sub_views.append(label)
        deferred_refs[key] = Ref(label.id)
    if rel.type == "UMLAssociation":
        for side, end_key in (("tail", "end1"), ("head", "end2")):
            end = rel.get(end_key)
            for suffix in _END_LABELS:
                label = Element("EdgeLabelView", props={"model": Ref(end.id)})
                sub_views.append(label)
                deferred_refs[side + suffix] = Ref(label.id)
            qualifiers = Element("UMLQualifierCompartmentView", props={"model": Ref(end.id), "subViews": []})
            sub_views.append(qualifiers)
            deferred_refs[side + "QualifiersCompartment"] = Ref(qualifiers.id)
    view.set("subViews", sub_views)
    view.set("head", Ref(head_view.id))
    view.set("tail", Ref(tail_view.id))
    view.set("lineStyle", 1)
    view.set("points", "")
    for key, ref in deferred_refs.items():
        view.set(key, ref)
    return view


def create_node(project: Project, diagram: Element, type_: str, x: int, y: int) -> tuple[Element, Element]:
    if type_ not in NODE_VIEW:
        raise ModelError(f"{type_} 요소는 아직 만들 수 없습니다.")
    owner = diagram.parent or project.root
    element = owner.append("ownedElements", Element(type_, props={"name": unique_name(owner, DEFAULT_NAME[type_])}))
    view = diagram.append("ownedViews", _node_view(NODE_VIEW[type_], element, int(x), int(y)))
    project.reindex()
    return element, view


def create_note(project: Project, diagram: Element, x: int, y: int, text: str = "") -> Element:
    view = Element("UMLNoteView", props={"text": text, "left": int(x), "top": int(y), "width": 160, "height": 50})
    diagram.append("ownedViews", view)
    project.reindex()
    return view


def create_element(project: Project, owner: Element, type_: str) -> Element:
    """A model element without any view (as added from the model explorer)."""
    if type_ in MEMBERS:
        return add_member(project, owner, type_)
    if type_ == "UMLParameter":
        return add_parameter(project, owner)
    if type_ not in DEFAULT_NAME:
        raise ModelError(f"{type_} 요소는 아직 만들 수 없습니다.")
    if owner.type not in (*NAMESPACE_TYPES, "Project"):
        raise ModelError("모델이나 패키지 안에만 추가할 수 있습니다.")
    if owner.type == "Project" and type_ != "UMLPackage":
        raise ModelError("프로젝트 바로 아래에는 패키지만 추가할 수 있습니다. 모델을 선택해 주세요.")
    element = owner.append("ownedElements", Element(type_, props={"name": unique_name(owner, DEFAULT_NAME[type_])}))
    project.reindex()
    return element


def add_member(project: Project, owner: Element, type_: str, name: str | None = None) -> Element:
    """Add an attribute, operation or enumeration literal to a classifier."""
    key, base = MEMBERS[type_]
    if owner.type not in CLASSIFIER_TYPES:
        raise ModelError("속성과 오퍼레이션은 클래스·인터페이스 같은 분류자에만 추가할 수 있습니다.")
    if type_ == "UMLEnumerationLiteral" and owner.type != "UMLEnumeration":
        raise ModelError("리터럴은 열거형에만 추가할 수 있습니다.")
    if not name:
        used = {m.name for m in owner.get(key) or [] if isinstance(m, Element)}
        number = 1
        while f"{base}{number}" in used:
            number += 1
        name = f"{base}{number}"
    member = owner.append(key, Element(type_, props={"name": name}))
    project.reindex()
    return member


def add_parameter(project: Project, op: Element, name: str | None = None) -> Element:
    """Add an input parameter to an operation (before its return parameter)."""
    if op.type != "UMLOperation":
        raise ModelError("파라미터는 오퍼레이션에만 추가할 수 있습니다.")
    params = op.get("parameters")
    if not isinstance(params, list):
        params = []
        op.set("parameters", params)
    used = {p.name for p in params if isinstance(p, Element)}
    if not name:
        number = 1
        while f"param{number}" in used:
            number += 1
        name = f"param{number}"
    param = Element("UMLParameter", props={"name": name})
    index = next((i for i, p in enumerate(params) if isinstance(p, Element) and p.get("direction") == "return"), len(params))
    params.insert(index, param)
    param.parent = op
    project.reindex()
    return param


def member_list(member: Element) -> list | None:
    """The owner's list that holds ``member`` (attributes, operations, literals, parameters)."""
    owner = member.parent
    if owner is None:
        return None
    for value in owner.props.values():
        if isinstance(value, list) and any(item is member for item in value):
            return value
    return None


def move_member(project: Project, member: Element, delta: int) -> bool:
    """Move a member up (-1) or down (+1) among its siblings. Returns False at an end."""
    items = member_list(member)
    if items is None:
        raise ModelError("순서를 바꿀 수 없는 요소입니다.")
    index = next(i for i, item in enumerate(items) if item is member)
    target = index + delta
    if not 0 <= target < len(items):
        return False
    items[index], items[target] = items[target], items[index]
    return True


def move_member_to(project: Project, member: Element, owner: Element) -> None:
    """Move an attribute or operation to another classifier (references stay valid)."""
    if member.type not in ("UMLAttribute", "UMLOperation"):
        raise ModelError("속성과 오퍼레이션만 다른 분류자로 옮길 수 있습니다.")
    if owner.type not in CLASSIFIER_TYPES:
        raise ModelError("클래스·인터페이스 같은 분류자로만 옮길 수 있습니다.")
    if member.parent is owner:
        return
    key = MEMBERS[member.type][0]
    if member.parent is not None:
        member.parent.remove_child(member)
    owner.append(key, member)
    project.reindex()


def edit_member_text(project: Project, member: Element, text: str) -> None:
    """Apply one line of notation typed on the diagram (``-id: Long``, ``run(n: int): void``)."""
    parsed = notation.parse_member(member.type, text)
    if member.type == "UMLAttribute":
        _apply_attribute(project, member, parsed)
    elif member.type == "UMLOperation":
        _apply_operation(project, member, parsed)
    else:
        rename(project, member, parsed)
    project.reindex()


def set_view_option(view: Element, key: str, value: Any) -> None:
    """Per-view display options: suppressAttributes, suppressOperations, stereotypeDisplay."""
    if key not in ("suppressAttributes", "suppressOperations", "suppressLiterals", "stereotypeDisplay"):
        raise ModelError(f"알 수 없는 표시 옵션: {key}")
    view.set(key, value)


def is_icon_view(view: Element | None) -> bool:
    """An interface drawn as a circle (lollipop) instead of a box."""
    return isinstance(view, Element) and view.type == "UMLInterfaceView" and view.get("stereotypeDisplay") == "icon"


def _views_in(diagram: Element, element: Element) -> list[Element]:
    return [
        v
        for v in diagram.get("ownedViews") or []
        if isinstance(v, Element) and isinstance(v.get("model"), Ref) and v.get("model").id == element.id
    ]


def _relationship_ends(project: Project, rel: Element) -> tuple[Element | None, Element | None]:
    if rel.type == "UMLAssociation":
        ends = [rel.get("end1"), rel.get("end2")]
        refs = [e.get("reference") if isinstance(e, Element) else None for e in ends]
        return project.deref(refs[0]), project.deref(refs[1])
    return project.deref(rel.get("source")), project.deref(rel.get("target"))


def add_node_view(project: Project, diagram: Element, element: Element, x: int, y: int) -> Element:
    """Show an existing classifier in a class diagram, with its relationships to
    classifiers already shown there."""
    if element.type not in NODE_VIEW:
        raise ModelError(f"{element.type} 요소는 클래스 다이어그램에 놓을 수 없습니다.")
    view = diagram.append("ownedViews", _node_view(NODE_VIEW[element.type], element, int(x), int(y)))
    project.reindex()
    for rel in project.elements(tuple(EDGE_VIEW)):
        if _views_in(diagram, rel):
            continue
        tail, head = _relationship_ends(project, rel)
        if element not in (tail, head) or not isinstance(tail, Element) or not isinstance(head, Element):
            continue
        tail_views, head_views = _views_in(diagram, tail), _views_in(diagram, head)
        if tail_views and head_views:
            diagram.append("ownedViews", _edge_view(EDGE_VIEW[rel.type], rel, tail_views[0], head_views[0]))
    project.reindex()
    return view


def create_relationship(
    project: Project,
    diagram: Element,
    type_: str,
    tail_view: Element,
    head_view: Element,
    aggregation: str | None = None,
    directed: bool = False,
) -> tuple[Element, Element]:
    """Connect two node views. The tail is where the user started dragging.

    For associations, ``aggregation`` marks the tail end as the whole (◇/◆) and
    ``directed`` makes only the head end navigable (an arrow at the head)."""
    if type_ not in EDGE_VIEW:
        raise ModelError(f"{type_} 관계는 아직 만들 수 없습니다.")
    tail, head = model_of(project, tail_view), model_of(project, head_view)
    if tail is None or head is None:
        raise ModelError("모델 요소가 없는 뷰는 연결할 수 없습니다.")
    if type_ != "UMLAssociation" and tail is head:
        raise ModelError("이 관계는 자기 자신과 연결할 수 없습니다.")
    if type_ == "UMLGeneralization":
        if tail.type != head.type:
            raise ModelError("일반화는 같은 종류(클래스-클래스, 인터페이스-인터페이스)끼리만 연결할 수 있습니다.")
        if head in parents(project, tail):
            raise ModelError(f"{tail.name}은(는) 이미 {head.name}을(를) 상속합니다.")
        if tail in ancestors(project, head, interfaces=False):
            raise ModelError("순환 상속은 만들 수 없습니다 (상위 클래스가 다시 하위 클래스를 상속하게 됩니다).")
    if type_ == "UMLInterfaceRealization" and head in realized_interfaces(project, tail):
        raise ModelError(f"{tail.name}은(는) 이미 {head.name}을(를) 구현합니다.")
    if type_ == "UMLInterfaceRealization" and (tail.type != "UMLClass" or head.type != "UMLInterface"):
        raise ModelError("실체화는 클래스에서 인터페이스 방향으로만 연결할 수 있습니다.")
    if aggregation not in (None, *AGGREGATIONS):
        raise ModelError(f"알 수 없는 집합 종류: {aggregation}")

    if type_ == "UMLAssociation":
        rel = Element("UMLAssociation")
        end1 = Element("UMLAssociationEnd", props={"reference": Ref(tail.id)})
        if aggregation and aggregation != "none":
            end1.set("aggregation", aggregation)
        end2 = Element("UMLAssociationEnd", props={"reference": Ref(head.id)})
        if directed:
            end2.set("navigable", "navigable")
        rel.set("end1", end1)
        rel.set("end2", end2)
    else:
        rel = Element(type_, props={"source": Ref(tail.id), "target": Ref(head.id)})
    tail.append("ownedElements", rel)
    view = diagram.append("ownedViews", _edge_view(EDGE_VIEW[type_], rel, tail_view, head_view))
    project.reindex()
    return rel, view


# ---------------------------------------------------------------- deletion

_DEPENDENCY_KEYS = ("model", "head", "tail", "source", "target")


def _refers_to(element: Element, ids: set[str], keys: Iterable[str]) -> bool:
    return any(isinstance(element.get(k), Ref) and element.get(k).id in ids for k in keys)


def delete_elements(project: Project, targets: Iterable[Element]) -> None:
    """Delete elements together with everything that cannot exist without them:
    their views, relationships attached to them and views of those relationships.
    References left pointing at deleted elements are removed (a deleted type
    becomes its name as plain text)."""
    project.reindex()
    doomed: set[str] = set()
    names: dict[str, str] = {}

    def mark(element: Element) -> None:
        for item in element.walk():
            doomed.add(item.id)
            names[item.id] = item.name

    for target in targets:
        if target is project.root:
            raise ModelError("프로젝트 자체는 삭제할 수 없습니다.")
        mark(target)

    changed = True
    while changed:
        changed = False
        for element in list(project.root.walk()):
            if element.id in doomed:
                continue
            dangling = _refers_to(element, doomed, _DEPENDENCY_KEYS)
            if element.type == "UMLAssociation":
                ends = [element.get("end1"), element.get("end2")]
                dangling |= any(isinstance(e, Element) and _refers_to(e, doomed, ("reference",)) for e in ends)
            if dangling:
                mark(element)
                changed = True

    for element in list(project.root.walk()):
        if element.id in doomed and element.parent is not None and element.parent.id not in doomed:
            element.parent.remove_child(element)

    for element in project.root.walk():
        for key, value in list(element.props.items()):
            if isinstance(value, Ref) and value.id in doomed:
                if key == "type" and names.get(value.id):
                    element.props[key] = names[value.id]
                else:
                    del element.props[key]
            elif isinstance(value, list) and any(isinstance(v, Ref) and v.id in doomed for v in value):
                element.props[key] = [v for v in value if not (isinstance(v, Ref) and v.id in doomed)]
    project.reindex()


# ---------------------------------------------------------------- editing


def set_text(element: Element, key: str, value: str) -> None:
    if value:
        element.set(key, value)
    else:
        element.props.pop(key, None)


def set_default(element: Element, key: str, value: Any, default: Any) -> None:
    """Write ``value``, but don't add a key just to store its default."""
    if value != default or key in element.props:
        element.set(key, value)


def set_type(project: Project, element: Element, key: str, text: str) -> None:
    text = text.strip()
    old = element.get(key)
    if isinstance(old, Ref) and notation.type_text(project, old) == text:
        return
    target = find_classifier(project, text) if text else None
    if target is not None:
        element.set(key, Ref(target.id))
    else:
        set_text(element, key, text)


def rename(project: Project, element: Element, name: str) -> None:
    """Rename an element; messages that call a renamed operation follow it."""
    old_name = element.name
    element.set("name", name)
    if element.type == "UMLOperation" and old_name != name:
        for message in project.elements("UMLMessage"):
            signature = message.get("signature")
            if isinstance(signature, Ref) and signature.id == element.id:
                message.set("name", name)


def _apply_attribute(project: Project, attr: Element, item: notation.ParsedAttribute) -> None:
    attr.set("name", item.name)
    set_default(attr, "visibility", item.visibility, "public")
    set_default(attr, "isDerived", item.derived, False)
    set_type(project, attr, "type", item.type)
    set_text(attr, "multiplicity", item.multiplicity)
    set_text(attr, "defaultValue", item.default)


def _apply_operation(project: Project, op: Element, item: notation.ParsedOperation) -> None:
    rename(project, op, item.name)
    set_default(op, "visibility", item.visibility, "public")
    apply_parameters(project, op, item.params, item.return_type)


def apply_attributes(project: Project, owner: Element, parsed: list[notation.ParsedAttribute]) -> None:
    """Update attributes in place (by position) so ids and other data survive edits."""
    existing = [a for a in owner.get("attributes") or [] if isinstance(a, Element)]
    for index, item in enumerate(parsed):
        attr = existing[index] if index < len(existing) else owner.append("attributes", Element("UMLAttribute"))
        _apply_attribute(project, attr, item)
    surplus = existing[len(parsed) :]
    if surplus:
        delete_elements(project, surplus)


def apply_operations(project: Project, owner: Element, parsed: list[notation.ParsedOperation]) -> None:
    existing = [o for o in owner.get("operations") or [] if isinstance(o, Element)]
    for index, item in enumerate(parsed):
        op = existing[index] if index < len(existing) else owner.append("operations", Element("UMLOperation"))
        _apply_operation(project, op, item)
    surplus = existing[len(parsed) :]
    if surplus:
        delete_elements(project, surplus)


def apply_literals(project: Project, owner: Element, names: list[str]) -> None:
    existing = [m for m in owner.get("literals") or [] if isinstance(m, Element)]
    for index, name in enumerate(names):
        literal = existing[index] if index < len(existing) else owner.append("literals", Element("UMLEnumerationLiteral"))
        literal.set("name", name)
    surplus = existing[len(names) :]
    if surplus:
        delete_elements(project, surplus)


def apply_parameters(project: Project, op: Element, params: list[notation.ParsedParam], result_type: str) -> None:
    inputs, result = notation.parameters_of(op)
    for pos, parsed in enumerate(params):
        param = inputs[pos] if pos < len(inputs) else op.append("parameters", Element("UMLParameter"))
        param.set("name", parsed.name)
        set_type(project, param, "type", parsed.type)
        set_default(param, "direction", parsed.direction, "in")
        set_text(param, "defaultValue", parsed.default)
    removed = inputs[len(params) :]
    result_type = result_type.strip()
    if result_type:
        if result is None:
            result = op.append("parameters", Element("UMLParameter", props={"direction": "return"}))
        set_type(project, result, "type", result_type)
    elif result is not None:
        removed.append(result)
    for param in removed:
        op.remove_child(param)


_FLAGS = ("isAbstract", "isStatic", "isReadOnly", "isQuery", "isLeaf", "isDerived", "isOrdered", "isUnique", "isActive", "isID")


def set_stereotype(project: Project, element: Element, text: str) -> None:
    """A stereotype typed as text. A referenced UMLStereotype is kept while its name matches."""
    text = text.strip()
    if notation.stereotype_text(project, element) == text:
        return
    set_text(element, "stereotype", text)


def apply_parameter_rows(project: Project, op: Element, rows: list[dict[str, str]]) -> None:
    """Parameters edited as a table: [{name, type, direction, defaultValue, multiplicity}].
    Rows keep the ids of the parameters at the same position; a 'return' row replaces
    the return parameter."""
    params = [p for p in op.get("parameters") or [] if isinstance(p, Element)]
    if sum(1 for r in rows if r.get("direction") == "return") > 1:
        raise ModelError("반환(return) 파라미터는 하나만 둘 수 있습니다.")
    result: list[Element] = []
    for index, row in enumerate(rows):
        name = (row.get("name") or "").strip()
        direction = row.get("direction") or "in"
        if direction not in DIRECTIONS:
            raise ModelError(f"알 수 없는 방향: {direction}")
        if not name and direction != "return":
            raise ModelError(f"{index + 1}번째 파라미터에 이름이 없습니다.")
        param = params[index] if index < len(params) else Element("UMLParameter")
        param.set("name", name)
        set_type(project, param, "type", row.get("type") or "")
        set_default(param, "direction", direction, "in")
        set_text(param, "defaultValue", (row.get("defaultValue") or "").strip())
        set_text(param, "multiplicity", (row.get("multiplicity") or "").strip())
        result.append(param)
    # Keep the return parameter last, as in the usual notation.
    result.sort(key=lambda p: p.get("direction") == "return")
    op.set("parameters", result)
    project.reindex()


def update_element(project: Project, element: Element, values: dict[str, Any]) -> None:
    """Apply the values edited in the property panel. Parsing happens first, so a
    typo in one field leaves the element untouched."""
    attributes = notation.parse_attributes(values["attributes"]) if "attributes" in values else None
    operations = notation.parse_operations(values["operations"]) if "operations" in values else None
    parameters = notation.parse_parameters(values["parameters"]) if "parameters" in values else None
    literals = None
    if "literals" in values:
        literals = [line.strip() for line in values["literals"].splitlines() if line.strip()]

    if "memberText" in values:
        edit_member_text(project, element, values["memberText"])
    if "moveBy" in values:
        move_member(project, element, int(values["moveBy"]))
    if "name" in values:
        rename(project, element, values["name"])
    for flag in _FLAGS:
        if flag in values:
            set_default(element, flag, bool(values[flag]), False)
    if "visibility" in values:
        if values["visibility"] not in VISIBILITIES:
            raise ModelError(f"알 수 없는 가시성: {values['visibility']}")
        set_default(element, "visibility", values["visibility"], "public")
    if "stereotype" in values:
        set_stereotype(project, element, values["stereotype"])
    if "concurrency" in values:
        if values["concurrency"] not in CONCURRENCIES:
            raise ModelError(f"알 수 없는 동시성: {values['concurrency']}")
        set_default(element, "concurrency", values["concurrency"], "sequential")
    if "direction" in values:
        if values["direction"] not in DIRECTIONS:
            raise ModelError(f"알 수 없는 방향: {values['direction']}")
        set_default(element, "direction", values["direction"], "in")
    if "specification" in values:
        set_text(element, "specification", values["specification"])
    if "type" in values:
        set_type(project, element, "type", values["type"])
    for key in ("multiplicity", "defaultValue"):
        if key in values:
            set_text(element, key, values[key].strip())
    if parameters is not None:
        apply_parameters(project, element, parameters, values.get("returnType", ""))
    elif "parameterRows" in values:
        rows = [r for r in values["parameterRows"] if r.get("direction") != "return"]
        ret = (values.get("returnType") or "").strip()
        _, old_result = notation.parameters_of(element)
        if ret:
            rows.append({"name": old_result.name if old_result is not None else "", "type": ret, "direction": "return"})
        apply_parameter_rows(project, element, rows)
    if literals is not None:
        apply_literals(project, element, literals)
    if "text" in values:
        set_text(element, "text", values["text"])
    if "documentation" in values:
        set_text(element, "documentation", values["documentation"])
    for end_key in ("end1", "end2"):
        end = element.get(end_key)
        end_values = values.get(end_key)
        if isinstance(end, Element) and end_values:
            # Only the keys given are changed, so a partial edit keeps the rest.
            for key in ("name", "multiplicity"):
                if key in end_values:
                    set_text(end, key, end_values[key])
            if "aggregation" in end_values:
                if end_values["aggregation"] not in AGGREGATIONS:
                    raise ModelError(f"알 수 없는 집합 종류: {end_values['aggregation']}")
                set_default(end, "aggregation", end_values["aggregation"], "none")
            if "navigable" in end_values and end_values["navigable"] != navigability(end):
                if end_values["navigable"] not in NAVIGABILITIES:
                    raise ModelError(f"알 수 없는 탐색 가능성: {end_values['navigable']}")
                if end_values["navigable"] == "unspecified":
                    end.props.pop("navigable", None)
                else:
                    end.set("navigable", end_values["navigable"])
            if "visibility" in end_values:
                set_default(end, "visibility", end_values["visibility"], "public")
    if "owner" in values and element.type in ("UMLAttribute", "UMLOperation"):
        new_owner = project.get(values["owner"])
        if new_owner is None:
            raise ModelError("옮길 분류자를 찾을 수 없습니다.")
        move_member_to(project, element, new_owner)
    if attributes is not None:
        apply_attributes(project, element, attributes)
    if operations is not None:
        apply_operations(project, element, operations)
    project.reindex()
