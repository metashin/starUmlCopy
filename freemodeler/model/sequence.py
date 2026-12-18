"""Sequence diagram operations: lifelines, messages, combined fragments.

Model structure (as in .mdj files):
  UMLCollaboration
    attributes: UMLAttribute            <- the role a lifeline represents
    ownedElements: UMLInteraction
      participants: UMLLifeline         (represent -> role attribute)
      messages:     UMLMessage          (source/target -> lifelines, messageSort)
      fragments:    UMLCombinedFragment (interactionOperator, operands[guard])
      ownedElements: UMLSequenceDiagram (ownedViews: the views below)

Views: UMLSeqLifelineView (with a UMLLinePartView for the dashed line),
UMLSeqMessageView (head/tail -> line parts, ``points`` "x:y;x:y", optional
UMLActivationView), UMLCombinedFragmentView (with UMLInteractionOperandViews).

A message's vertical position comes from its ``points``; messages are kept
ordered by that position in ``interaction.messages``.
"""

from __future__ import annotations

from typing import Any

from .. import geometry
from . import uml
from .core import Element, ModelError, Project, Ref

MESSAGE_SORTS = {
    "synchCall": "Call (동기 호출)",
    "asynchCall": "Async Call (비동기 호출)",
    "asynchSignal": "Send (신호 보내기)",
    "reply": "Return (반환)",
    "createMessage": "Create (생성)",
    "deleteMessage": "Destroy (소멸)",
}
NEW_OPERATION = "__new__"  # property-panel choice: add the message as an operation of the receiver
OPERATORS = ("alt", "opt", "loop", "par", "break", "critical", "neg", "assert", "strict", "seq", "ignore", "consider")

LIFELINE_TOP = 40
LIFELINE_WIDTH = 100
LIFELINE_HEADER = 40
MIN_LINE = 200
BOTTOM_MARGIN = 60
SELF_WIDTH = 40
SELF_HEIGHT = 20
ACTIVATION_WIDTH = 14
ACTIVATION_HEIGHT = 30
MESSAGE_GAP = 20
FRAGMENT_SIZE = (320, 160)


# ---------------------------------------------------------------- queries


def is_sequence(diagram: Element | None) -> bool:
    return diagram is not None and diagram.type == "UMLSequenceDiagram"


def interaction_of(diagram: Element) -> Element:
    owner = diagram.parent
    if owner is None or owner.type != "UMLInteraction":
        raise ModelError("이 시퀀스 다이어그램은 UMLInteraction 안에 있지 않아 편집할 수 없습니다.")
    return owner


def _num(value: Any, default: float = 0.0) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else default


def line_part(project: Project, lifeline_view: Element) -> Element | None:
    part = project.deref(lifeline_view.get("linePart"))
    return part if isinstance(part, Element) else None


def activation_of(project: Project, message_view: Element) -> Element | None:
    act = project.deref(message_view.get("activation"))
    return act if isinstance(act, Element) else None


def shows_activation(project: Project, message_view: Element) -> bool:
    act = activation_of(project, message_view)
    return act is not None and act.get("visible", True) is not False and _num(act.get("height")) > 0


def lifeline_classifier(project: Project, lifeline: Element | None) -> Element | None:
    """The class/interface a lifeline is typed by (through its role attribute)."""
    if lifeline is None:
        return None
    role = project.deref(lifeline.get("represent"))
    target = project.deref(role.get("type")) if isinstance(role, Element) else None
    return target if isinstance(target, Element) and target.type in uml.CLASSIFIER_TYPES else None


def receiver_classifier(project: Project, message: Element) -> Element | None:
    target = project.deref(message.get("target"))
    return lifeline_classifier(project, target if isinstance(target, Element) else None)


def available_operations(project: Project, message: Element) -> list[tuple[Element, Element]]:
    """Operations the receiver can be called with: (operation, owning classifier), inherited ones included."""
    classifier = receiver_classifier(project, message)
    return uml.all_members(project, classifier, "operations") if classifier is not None else []


def signature_of(project: Project, message: Element) -> Element | None:
    op = project.deref(message.get("signature"))
    return op if isinstance(op, Element) and op.type == "UMLOperation" else None


def center_x(view: Element) -> float:
    return _num(view.get("left")) + _num(view.get("width"), LIFELINE_WIDTH) / 2


def header_bottom(view: Element) -> float:
    return _num(view.get("top")) + _num(view.get("height"), LIFELINE_HEADER)


def message_y(view: Element) -> float | None:
    points = geometry.parse_points(view.get("points", ""))
    return points[0][1] if points else None


def top_level_view(project: Project, ref: Any, diagram: Element) -> Element | None:
    """The diagram's own view that contains the referenced (sub)view, if any."""
    view = project.deref(ref)
    while isinstance(view, Element) and view.parent is not diagram:
        view = view.parent
    return view if isinstance(view, Element) else None


def message_ends(project: Project, diagram: Element, view: Element) -> tuple[Element | None, Element | None]:
    return top_level_view(project, view.get("tail"), diagram), top_level_view(project, view.get("head"), diagram)


def message_points(
    tail_cx: float,
    head_cx: float,
    y: float,
    *,
    is_self: bool = False,
    head_activation: bool = False,
    create_box: tuple[float, float] | None = None,
) -> list[geometry.Point]:
    """Polyline of a message. ``create_box`` is (left, width) of a created lifeline's header."""
    if is_self:
        end_x = tail_cx + (ACTIVATION_WIDTH / 2 if head_activation else 0)
        right = tail_cx + SELF_WIDTH
        return [(tail_cx, y), (right, y), (right, y + SELF_HEIGHT), (end_x, y + SELF_HEIGHT)]
    if create_box is not None:
        left, width = create_box
        head_x = left if head_cx > tail_cx else left + width
    elif head_activation:
        head_x = head_cx - (ACTIVATION_WIDTH / 2 if head_cx > tail_cx else -ACTIVATION_WIDTH / 2)
    else:
        head_x = head_cx
    return [(tail_cx, y), (head_x, y)]


# ---------------------------------------------------------------- creation


def _lifeline_view(lifeline: Element, x: int, y: int) -> Element:
    names = uml.name_compartment(lifeline)
    line = Element(
        "UMLLinePartView",
        props={
            "model": Ref(lifeline.id),
            "left": x + LIFELINE_WIDTH // 2,
            "top": y + LIFELINE_HEADER,
            "width": 1,
            "height": MIN_LINE,
        },
    )
    view = Element("UMLSeqLifelineView")
    view.set("model", Ref(lifeline.id))
    view.set("subViews", [names, line])
    view.set("left", x)
    view.set("top", y)
    view.set("width", LIFELINE_WIDTH)
    view.set("height", LIFELINE_HEADER)
    view.set("stereotypeDisplay", "label")
    view.set("nameCompartment", Ref(names.id))
    view.set("linePart", Ref(line.id))
    return view


def create_lifeline(
    project: Project,
    diagram: Element,
    x: float,
    y: float | None = None,
    classifier: Element | None = None,
) -> tuple[Element, Element]:
    """A new lifeline; with ``classifier`` it is an anonymous instance of it (``: Order``)."""
    interaction = interaction_of(diagram)
    if y is None:
        tops = [_num(v.get("top")) for v in diagram.get("ownedViews") or [] if v.type == "UMLSeqLifelineView"]
        y = min(tops) if tops else LIFELINE_TOP
    name = "" if classifier is not None else uml.unique_name(interaction, "Lifeline")
    lifeline = Element("UMLLifeline", props={"name": name})
    collaboration = interaction.parent
    if collaboration is not None and collaboration.type == "UMLCollaboration":
        role = collaboration.append("attributes", Element("UMLAttribute", props={"name": name}))
        if classifier is not None:
            role.set("type", Ref(classifier.id))
        lifeline.set("represent", Ref(role.id))
    lifeline.set("isMultiInstance", False)
    interaction.append("participants", lifeline)
    view = diagram.append("ownedViews", _lifeline_view(lifeline, round(x), round(y)))
    project.reindex()
    relayout(project, diagram)
    return lifeline, view


def min_message_y(views: list[Element]) -> float:
    return max(header_bottom(v) for v in views) + MESSAGE_GAP


def create_message(
    project: Project, diagram: Element, sort: str, tail_view: Element, head_view: Element, y: float
) -> tuple[Element, Element]:
    """Send a message from the lifeline ``tail_view`` to ``head_view`` at height ``y``."""
    if sort not in MESSAGE_SORTS:
        raise ModelError(f"알 수 없는 메시지 종류: {sort}")
    interaction = interaction_of(diagram)
    source, target = uml.model_of(project, tail_view), uml.model_of(project, head_view)
    if source is None or target is None or source.type != "UMLLifeline" or target.type != "UMLLifeline":
        raise ModelError("메시지는 생명선끼리만 연결할 수 있습니다.")
    if sort in ("createMessage", "deleteMessage") and source is target:
        raise ModelError("생성/삭제 메시지는 자기 자신에게 보낼 수 없습니다.")

    if sort == "createMessage":
        y = max(y, header_bottom(tail_view) + MESSAGE_GAP)
        head_view.set("top", round(y - _num(head_view.get("height"), LIFELINE_HEADER) / 2))
    else:
        y = max(y, min_message_y([tail_view, head_view]))

    name = "" if sort == "reply" else uml.unique_name(interaction, "Message")
    message = Element(
        "UMLMessage",
        props={"name": name, "source": Ref(source.id), "target": Ref(target.id), "messageSort": sort},
    )
    interaction.append("messages", message)

    view = Element("UMLSeqMessageView")
    view.set("model", Ref(message.id))
    labels = {key: Element("EdgeLabelView", props={"model": Ref(message.id)}) for key in ("nameLabel", "stereotypeLabel", "propertyLabel")}
    sub_views = list(labels.values())
    activation = None
    if sort == "synchCall":
        activation = Element(
            "UMLActivationView",
            props={"model": Ref(message.id), "left": 0, "top": round(y), "width": ACTIVATION_WIDTH, "height": ACTIVATION_HEIGHT},
        )
        sub_views.append(activation)
    view.set("subViews", sub_views)
    head_part = line_part(project, head_view) or head_view
    tail_part = line_part(project, tail_view) or tail_view
    view.set("head", Ref(head_part.id))
    view.set("tail", Ref(tail_part.id))
    view.set("lineStyle", 0)
    view.set("points", geometry.format_points([(0, y), (0, y)]))
    for key, label in labels.items():
        view.set(key, Ref(label.id))
    if activation is not None:
        view.set("activation", Ref(activation.id))
    diagram.append("ownedViews", view)
    project.reindex()
    relayout(project, diagram)
    return message, view


def _fragment_view(fragment: Element, x: int, y: int, width: int, height: int) -> Element:
    name_label = Element("LabelView")
    operator_label = Element("LabelView")
    compartment = Element(
        "UMLInteractionOperandCompartmentView", props={"model": Ref(fragment.id), "subViews": []}
    )
    view = Element("UMLCombinedFragmentView")
    view.set("model", Ref(fragment.id))
    view.set("subViews", [name_label, operator_label, compartment])
    view.set("left", x)
    view.set("top", y)
    view.set("width", width)
    view.set("height", height)
    view.set("nameLabel", Ref(name_label.id))
    view.set("interactionOperatorLabel", Ref(operator_label.id))
    view.set("operandCompartment", Ref(compartment.id))
    return view


def create_fragment(
    project: Project, diagram: Element, x: float, y: float, operator: str = "alt"
) -> tuple[Element, Element]:
    interaction = interaction_of(diagram)
    fragment = Element("UMLCombinedFragment", props={"name": "", "interactionOperator": operator})
    for _ in range(2 if operator == "alt" else 1):
        fragment.append("operands", Element("UMLInteractionOperand", props={"name": "", "guard": ""}))
    interaction.append("fragments", fragment)
    width, height = FRAGMENT_SIZE
    view = diagram.append("ownedViews", _fragment_view(fragment, round(x), round(y), width, height))
    project.reindex()
    layout_operands(project, view)
    return fragment, view


def layout_operands(project: Project, fragment_view: Element) -> None:
    """Split the fragment's area evenly between its operands' views."""
    fragment = uml.model_of(project, fragment_view)
    compartment = project.deref(fragment_view.get("operandCompartment"))
    if fragment is None or not isinstance(compartment, Element):
        return
    operands = [o for o in fragment.get("operands") or [] if isinstance(o, Element)]
    existing = {}
    for sub in compartment.get("subViews") or []:
        model = sub.get("model") if isinstance(sub, Element) else None
        if isinstance(model, Ref):
            existing[model.id] = sub
    left, top = _num(fragment_view.get("left")), _num(fragment_view.get("top"))
    width, height = _num(fragment_view.get("width")), _num(fragment_view.get("height"))
    each = height / max(len(operands), 1)
    sub_views = []
    for index, operand in enumerate(operands):
        view = existing.get(operand.id)
        if view is None:
            guard = Element("LabelView")
            view = Element("UMLInteractionOperandView", props={"model": Ref(operand.id), "subViews": [guard]})
            view.set("guardLabel", Ref(guard.id))
        view.set("left", round(left))
        view.set("top", round(top + index * each))
        view.set("width", round(width))
        view.set("height", round(each))
        sub_views.append(view)
    compartment.set("subViews", sub_views)
    project.reindex()


# ---------------------------------------------------------------- layout


def relayout(project: Project, diagram: Element) -> None:
    """Recompute message endpoints, activations, message order and lifeline lengths
    from lifeline positions and message heights."""
    views = [v for v in diagram.get("ownedViews") or [] if isinstance(v, Element)]
    lifelines = [v for v in views if v.type == "UMLSeqLifelineView"]
    bottom = 0.0
    order: dict[str, float] = {}
    destroyed: dict[str, float] = {}  # lifeline view id -> y of the first destroy message

    for view in views:
        if view.type != "UMLSeqMessageView":
            continue
        tail, head = message_ends(project, diagram, view)
        y = message_y(view)
        if tail is None or head is None or y is None:
            continue
        message = uml.model_of(project, view)
        sort = message.get("messageSort", "synchCall") if message else "synchCall"
        if sort == "createMessage" and head is not tail:
            head.set("top", round(y - _num(head.get("height"), LIFELINE_HEADER) / 2))
        create_box = (_num(head.get("left")), _num(head.get("width"), LIFELINE_WIDTH)) if sort == "createMessage" else None
        has_activation = shows_activation(project, view)
        points = message_points(
            center_x(tail), center_x(head), y, is_self=tail is head, head_activation=has_activation, create_box=create_box
        )
        view.set("points", geometry.format_points(points))
        activation = activation_of(project, view)
        if activation is not None:
            activation.set("left", round(center_x(head) - ACTIVATION_WIDTH / 2))
            activation.set("top", round(y))
            activation.set("width", ACTIVATION_WIDTH)
        extent = points[-1][1] + (_num(activation.get("height")) if has_activation else 0)
        bottom = max(bottom, extent)
        if message is not None:
            order[message.id] = y
        if sort == "deleteMessage" and head is not tail:
            destroyed[head.id] = min(y, destroyed.get(head.id, y))

    interaction = diagram.parent
    if order and interaction is not None and isinstance(interaction.get("messages"), list):
        messages = interaction.get("messages")
        ranked = sorted(enumerate(messages), key=lambda pair: (order.get(getattr(pair[1], "id", None), float("inf")), pair[0]))
        interaction.props["messages"] = [m for _, m in ranked]

    if lifelines:
        line_bottom = max(bottom + BOTTOM_MARGIN, max(header_bottom(v) for v in lifelines) + MIN_LINE)
        for view in lifelines:
            part = line_part(project, view)
            if part is None:
                continue
            part.set("left", round(center_x(view)))
            part.set("top", round(header_bottom(view)))
            part.set("width", 1)
            end = destroyed.get(view.id, line_bottom)
            part.set("height", round(max(end, header_bottom(view) + MESSAGE_GAP) - header_bottom(view)))


def diagram_bottom(project: Project, diagram: Element) -> float:
    """Where the lifelines' dashed lines end (they all end at the same height)."""
    result = 0.0
    for view in diagram.get("ownedViews") or []:
        if isinstance(view, Element) and view.type == "UMLSeqLifelineView":
            part = line_part(project, view)
            if part is not None:
                result = max(result, _num(part.get("top")) + _num(part.get("height")))
            else:
                result = max(result, header_bottom(view) + MIN_LINE)
    return result


def set_message_y(project: Project, diagram: Element, view: Element, y: float) -> None:
    tail, head = message_ends(project, diagram, view)
    if tail is not None and head is not None:
        message = uml.model_of(project, view)
        if message is not None and message.get("messageSort") == "createMessage":
            y = max(y, header_bottom(tail) + MESSAGE_GAP)
        else:
            y = max(y, min_message_y([tail, head]))
    points = geometry.parse_points(view.get("points", "")) or [(0.0, y)]
    dy = y - points[0][1]
    view.set("points", geometry.format_points([(px, py + dy) for px, py in points]))


# ---------------------------------------------------------------- editing


def message_label(project: Project, message: Element) -> str:
    """``target = name(arguments)``; a message that calls an operation always shows
    parentheses, and takes the operation's current name."""
    op = signature_of(project, message)
    text = op.name if op is not None else message.name
    arguments = message.get("arguments")
    if arguments or op is not None:
        text += f"({arguments or ''})"
    target = message.get("assignmentTarget")
    if target:
        text = f"{target} = {text}"
    return text


def lifeline_label(project: Project, lifeline: Element) -> str:
    role = project.deref(lifeline.get("represent"))
    type_name = ""
    if isinstance(role, Element):
        from .notation import type_text

        type_name = type_text(project, role.get("type"))
    return f"{lifeline.name}: {type_name}" if type_name else lifeline.name


def lifeline_type(project: Project, lifeline: Element) -> str:
    role = project.deref(lifeline.get("represent"))
    if not isinstance(role, Element):
        return ""
    from .notation import type_text

    return type_text(project, role.get("type"))


def _apply_signature(project: Project, message: Element, values: dict[str, Any], choice: str | None) -> None:
    """Link a message to the operation it calls (``signature``).

    ``choice`` is an operation id, "" for none, NEW_OPERATION to add the message
    to the receiver's class as a new operation, or None (not edited). When only the
    name is edited, the message follows an operation of that name if there is one."""
    current = signature_of(project, message)
    name = values.get("name", message.name).strip()
    options = available_operations(project, message)

    if choice == NEW_OPERATION:
        classifier = receiver_classifier(project, message)
        if classifier is None:
            raise ModelError("받는 생명선에 타입(클래스나 인터페이스)을 먼저 지정해 주세요.")
        if not name:
            raise ModelError("오퍼레이션으로 추가하려면 메시지 이름이 있어야 합니다.")
        op = next((o for o, _ in options if o.name == name), None)
        if op is None:
            op = uml.add_member(project, classifier, "UMLOperation", name)
        message.set("signature", Ref(op.id))
        values["name"] = op.name
        return
    if choice is not None and choice != (current.id if current is not None else ""):
        if not choice:
            message.props.pop("signature", None)
            return
        op = project.get(choice)
        if op is None or op.type != "UMLOperation":
            raise ModelError("선택한 오퍼레이션을 찾을 수 없습니다.")
        message.set("signature", Ref(op.id))
        values["name"] = op.name
        return
    if current is not None and name == current.name:
        return
    if current is None and name == message.name:
        return  # nothing about the call changed
    matches = [o for o, _ in options if o.name == name]
    if len(matches) == 1:
        message.set("signature", Ref(matches[0].id))
    elif current is not None:
        message.props.pop("signature", None)


# Messages that call something on the receiver (and so can be its operations).
CALL_SORTS = ("synchCall", "asynchCall", "asynchSignal")


def lifeline_type_is_text(project: Project, lifeline: Element) -> bool:
    """True when the lifeline's type is only a name, not a class/interface in the model."""
    return bool(lifeline_type(project, lifeline)) and lifeline_classifier(project, lifeline) is None


def make_lifeline_classifier(project: Project, lifeline: Element, type_: str = "UMLClass") -> Element:
    """Give a lifeline a real classifier: the one named like its type text, or a new
    class/interface of that name (the lifeline's name when it has no type)."""
    if type_ not in ("UMLClass", "UMLInterface"):
        raise ModelError("생명선 타입은 클래스나 인터페이스로만 만들 수 있습니다.")
    existing = lifeline_classifier(project, lifeline)
    if existing is not None:
        return existing
    name = lifeline_type(project, lifeline).strip() or lifeline.name.strip()
    if not name:
        raise ModelError("생명선에 이름이나 타입이 있어야 클래스를 만들 수 있습니다.")
    classifier = uml.find_classifier(project, name)
    if classifier is None:
        namespace = uml.namespace_of(lifeline) or next(project.elements("UMLModel"), project.root)
        classifier = namespace.append("ownedElements", Element(type_, props={"name": name}))
        project.reindex()
    role = project.deref(lifeline.get("represent"))
    if not isinstance(role, Element):
        update_element(project, lifeline, {"lifelineType": name})
        role = project.deref(lifeline.get("represent"))
    role.set("type", Ref(classifier.id))
    return classifier


def link_message_operation(project: Project, message: Element) -> Element | None:
    """Link a call message to the receiver's operation of the same name, adding the
    operation when the receiver has none. Returns the operation (None if not possible)."""
    if message.get("messageSort", "synchCall") not in CALL_SORTS or signature_of(project, message) is not None:
        return signature_of(project, message)
    classifier = receiver_classifier(project, message)
    name = message.name.strip()
    if classifier is None or not name:
        return None
    op = next((o for o, _ in available_operations(project, message) if o.name == name), None)
    if op is None:
        op = uml.add_member(project, classifier, "UMLOperation", name)
    message.set("signature", Ref(op.id))
    return op


def classes_from_sequences(project: Project, interactions: list[Element] | None = None) -> dict[str, int]:
    """Turn lifeline type names into classes and call messages into their operations.

    Lifelines without a type keep it that way. Returns counts:
    {"classes": new classes, "lifelines": lifelines linked, "operations": new operations, "messages": messages linked}."""
    before_classes = {e.id for e in project.elements(uml.CLASSIFIER_TYPES)}
    before_ops = {e.id for e in project.elements("UMLOperation")}
    targets = interactions if interactions is not None else list(project.elements("UMLInteraction"))
    counts = {"classes": 0, "lifelines": 0, "operations": 0, "messages": 0}
    for interaction in targets:
        for lifeline in interaction.get("participants") or []:
            if isinstance(lifeline, Element) and lifeline_type_is_text(project, lifeline):
                make_lifeline_classifier(project, lifeline)
                counts["lifelines"] += 1
        for message in interaction.get("messages") or []:
            if isinstance(message, Element) and signature_of(project, message) is None:
                if link_message_operation(project, message) is not None:
                    counts["messages"] += 1
    project.reindex()
    counts["classes"] = sum(1 for e in project.elements(uml.CLASSIFIER_TYPES) if e.id not in before_classes)
    counts["operations"] = sum(1 for e in project.elements("UMLOperation") if e.id not in before_ops)
    return counts


def update_element(project: Project, element: Element, values: dict[str, Any]) -> None:
    """Apply property-panel values to any element (sequence-specific keys first)."""
    values = dict(values)
    lifeline_type_text = values.pop("lifelineType", None)
    guards = values.pop("guards", None)
    operator = values.pop("interactionOperator", None)
    sort = values.pop("messageSort", None)
    signature = values.pop("signature", None)
    make_classifier = values.pop("makeClassifier", None)
    link_messages = values.pop("linkMessages", None)

    if element.type == "UMLLifeline":
        role = project.deref(element.get("represent"))
        if "name" in values and isinstance(role, Element) and role.name == element.name:
            role.set("name", values["name"])
        if lifeline_type_text is not None:
            if not isinstance(role, Element):
                collaboration = element.parent.parent if element.parent is not None else None
                if collaboration is None or collaboration.type != "UMLCollaboration":
                    raise ModelError("이 생명선에는 타입을 저장할 역할(represent)이 없습니다.")
                role = collaboration.append("attributes", Element("UMLAttribute", props={"name": element.name}))
                element.set("represent", Ref(role.id))
                project.reindex()
            uml.set_type(project, role, "type", lifeline_type_text)
        if make_classifier:
            make_lifeline_classifier(project, element, make_classifier)
        if link_messages:
            if lifeline_classifier(project, element) is None:
                raise ModelError("생명선의 타입을 먼저 클래스로 만들어 주세요.")
            for message in project.elements("UMLMessage"):
                target = project.deref(message.get("target"))
                if target is element:
                    link_message_operation(project, message)
            project.reindex()

    if element.type == "UMLMessage":
        if sort is not None:
            if sort not in MESSAGE_SORTS:
                raise ModelError(f"알 수 없는 메시지 종류: {sort}")
            element.set("messageSort", sort)
        _apply_signature(project, element, values, signature)
        if "arguments" in values:
            uml.set_text(element, "arguments", values.pop("arguments"))
        if "assignmentTarget" in values:
            uml.set_text(element, "assignmentTarget", values.pop("assignmentTarget"))

    if element.type == "UMLCombinedFragment":
        if operator is not None:
            element.set("interactionOperator", operator)
        if guards is not None:
            lines = [line.strip() for line in guards.splitlines()]
            while lines and not lines[-1]:
                lines.pop()
            lines = lines or [""]
            operands = [o for o in element.get("operands") or [] if isinstance(o, Element)]
            for index, guard in enumerate(lines):
                operand = (
                    operands[index]
                    if index < len(operands)
                    else element.append("operands", Element("UMLInteractionOperand", props={"name": ""}))
                )
                operand.set("guard", guard)
            if len(operands) > len(lines):
                uml.delete_elements(project, operands[len(lines) :])
            project.reindex()
            for view in uml.views_of(project, element):
                layout_operands(project, view)

    uml.update_element(project, element, values)
