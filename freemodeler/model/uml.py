"""UML operations on the generic element tree: create, connect, edit, delete.

The element and view structures written here follow the publicly visible .mdj
file format (element types, property names, ``$ref`` links). FreeModeler does
not use or derive from StarUML's program code.
"""

from __future__ import annotations

from typing import Any, Iterable

from . import notation
from .core import Element, ModelError, Project, Ref

NODE_VIEW = {"UMLClass": "UMLClassView", "UMLInterface": "UMLInterfaceView"}
EDGE_VIEW = {
    "UMLAssociation": "UMLAssociationView",
    "UMLGeneralization": "UMLGeneralizationView",
    "UMLDependency": "UMLDependencyView",
    "UMLInterfaceRealization": "UMLInterfaceRealizationView",
}
DEFAULT_NAME = {"UMLClass": "Class", "UMLInterface": "Interface"}
AGGREGATIONS = ("none", "shared", "composite")
CLASSIFIER_TYPES = ("UMLClass", "UMLInterface", "UMLEnumeration", "UMLDataType", "UMLPrimitiveType")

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


# ---------------------------------------------------------------- creation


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
    compartments = {
        key: Element(type_, props={"model": Ref(model.id), "subViews": []}) for key, type_ in _COMPARTMENTS.items()
    }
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


def create_relationship(
    project: Project,
    diagram: Element,
    type_: str,
    tail_view: Element,
    head_view: Element,
    aggregation: str | None = None,
) -> tuple[Element, Element]:
    """Connect two node views. The tail is where the user started dragging."""
    if type_ not in EDGE_VIEW:
        raise ModelError(f"{type_} 관계는 아직 만들 수 없습니다.")
    tail, head = model_of(project, tail_view), model_of(project, head_view)
    if tail is None or head is None:
        raise ModelError("모델 요소가 없는 뷰는 연결할 수 없습니다.")
    if type_ != "UMLAssociation" and tail is head:
        raise ModelError("이 관계는 자기 자신과 연결할 수 없습니다.")
    if type_ == "UMLGeneralization" and tail.type != head.type:
        raise ModelError("일반화는 같은 종류(클래스-클래스, 인터페이스-인터페이스)끼리만 연결할 수 있습니다.")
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


def apply_attributes(project: Project, owner: Element, parsed: list[notation.ParsedAttribute]) -> None:
    """Update attributes in place (by position) so ids and other data survive edits."""
    existing = [a for a in owner.get("attributes") or [] if isinstance(a, Element)]
    for index, item in enumerate(parsed):
        attr = existing[index] if index < len(existing) else owner.append("attributes", Element("UMLAttribute"))
        attr.set("name", item.name)
        set_default(attr, "visibility", item.visibility, "public")
        set_type(project, attr, "type", item.type)
        set_text(attr, "multiplicity", item.multiplicity)
        set_text(attr, "defaultValue", item.default)
    surplus = existing[len(parsed) :]
    if surplus:
        delete_elements(project, surplus)


def apply_operations(project: Project, owner: Element, parsed: list[notation.ParsedOperation]) -> None:
    existing = [o for o in owner.get("operations") or [] if isinstance(o, Element)]
    for index, item in enumerate(parsed):
        op = existing[index] if index < len(existing) else owner.append("operations", Element("UMLOperation"))
        op.set("name", item.name)
        set_default(op, "visibility", item.visibility, "public")
        params = [p for p in op.get("parameters") or [] if isinstance(p, Element)]
        inputs = [p for p in params if p.get("direction") != "return"]
        result = next((p for p in params if p.get("direction") == "return"), None)
        for pos, parsed_param in enumerate(item.params):
            param = inputs[pos] if pos < len(inputs) else op.append("parameters", Element("UMLParameter"))
            param.set("name", parsed_param.name)
            set_type(project, param, "type", parsed_param.type)
            set_default(param, "direction", parsed_param.direction, "in")
        removed = inputs[len(item.params) :]
        if item.return_type:
            if result is None:
                result = op.append("parameters", Element("UMLParameter", props={"direction": "return"}))
            set_type(project, result, "type", item.return_type)
        elif result is not None:
            removed.append(result)
        for param in removed:
            op.remove_child(param)
    surplus = existing[len(parsed) :]
    if surplus:
        delete_elements(project, surplus)


def update_element(project: Project, element: Element, values: dict[str, Any]) -> None:
    """Apply the values edited in the property panel. Parsing happens first, so a
    typo in one field leaves the element untouched."""
    attributes = notation.parse_attributes(values["attributes"]) if "attributes" in values else None
    operations = notation.parse_operations(values["operations"]) if "operations" in values else None

    if "name" in values:
        element.set("name", values["name"])
    if "isAbstract" in values:
        set_default(element, "isAbstract", bool(values["isAbstract"]), False)
    if "text" in values:
        set_text(element, "text", values["text"])
    if "documentation" in values:
        set_text(element, "documentation", values["documentation"])
    for end_key in ("end1", "end2"):
        end = element.get(end_key)
        end_values = values.get(end_key)
        if isinstance(end, Element) and end_values:
            set_text(end, "name", end_values.get("name", ""))
            set_text(end, "multiplicity", end_values.get("multiplicity", ""))
            set_default(end, "aggregation", end_values.get("aggregation", "none"), "none")
    if attributes is not None:
        apply_attributes(project, element, attributes)
    if operations is not None:
        apply_operations(project, element, operations)
    project.reindex()
