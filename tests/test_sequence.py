import pytest

from freemodeler import geometry, mdj
from freemodeler.model import sequence, uml
from freemodeler.model.core import ModelError, Ref


@pytest.fixture
def setup():
    project = uml.new_project()
    diagram = uml.diagrams(project)[0]
    return project, diagram


def test_new_project_has_sequence_diagram(setup):
    project, diagram = setup
    assert diagram.type == "UMLSequenceDiagram"
    assert diagram.get("defaultDiagram") is True
    interaction = sequence.interaction_of(diagram)
    assert interaction.type == "UMLInteraction"
    assert interaction.parent.type == "UMLCollaboration"


def test_lifeline_has_role_and_line_part(setup):
    project, diagram = setup
    lifeline, view = sequence.create_lifeline(project, diagram, 100)
    role = project.deref(lifeline.get("represent"))
    assert role.type == "UMLAttribute" and role.parent.type == "UMLCollaboration"
    part = sequence.line_part(project, view)
    assert part.type == "UMLLinePartView"
    assert part.get("left") == round(sequence.center_x(view))


def test_messages_connect_line_parts_and_are_ordered_by_height(setup):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    m1, v1 = sequence.create_message(project, diagram, "synchCall", a, b, 200)
    m2, v2 = sequence.create_message(project, diagram, "reply", b, a, 120)
    interaction = sequence.interaction_of(diagram)
    assert interaction.get("messages") == [m2, m1]
    assert v1.get("tail") == Ref(sequence.line_part(project, a).id)
    assert v1.get("head") == Ref(sequence.line_part(project, b).id)
    points = geometry.parse_points(v1.get("points"))
    # Synchronous call ends at the edge of the activation bar on the receiver.
    assert points == [(sequence.center_x(a), 200), (sequence.center_x(b) - sequence.ACTIVATION_WIDTH / 2, 200)]
    assert sequence.activation_of(project, v2) is None


def test_moving_message_reorders(setup):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    m1, v1 = sequence.create_message(project, diagram, "synchCall", a, b, 120)
    m2, _ = sequence.create_message(project, diagram, "asynchCall", a, b, 200)
    sequence.set_message_y(project, diagram, v1, 300)
    sequence.relayout(project, diagram)
    assert sequence.interaction_of(diagram).get("messages") == [m2, m1]
    # Lifelines grow to cover the lowest message.
    assert sequence.diagram_bottom(project, diagram) >= 300 + sequence.BOTTOM_MARGIN


def test_message_cannot_go_above_headers(setup):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    _, view = sequence.create_message(project, diagram, "synchCall", a, b, 0)
    assert sequence.message_y(view) == sequence.header_bottom(a) + sequence.MESSAGE_GAP


def test_create_message_moves_created_lifeline(setup):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    sequence.create_message(project, diagram, "createMessage", a, b, 160)
    assert b.get("top") == 160 - sequence.LIFELINE_HEADER // 2
    with pytest.raises(ModelError):
        sequence.create_message(project, diagram, "createMessage", a, a, 200)


def test_self_message(setup):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, view = sequence.create_message(project, diagram, "synchCall", a, a, 150)
    assert len(geometry.parse_points(view.get("points"))) == 4


def test_deleting_lifeline_removes_its_messages(setup):
    project, diagram = setup
    a_ll, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    _, c = sequence.create_lifeline(project, diagram, 400)
    sequence.create_message(project, diagram, "synchCall", a, b, 150)
    keep, _ = sequence.create_message(project, diagram, "synchCall", b, c, 200)
    uml.delete_elements(project, [a_ll])
    interaction = sequence.interaction_of(diagram)
    assert interaction.get("messages") == [keep]
    assert [v.type for v in diagram.get("ownedViews")] == ["UMLSeqLifelineView", "UMLSeqLifelineView", "UMLSeqMessageView"]
    # No reference in the document points at something deleted.
    text = mdj.dumps(project)
    for ref_id in _all_ref_ids(project):
        assert project.get(ref_id) is not None, ref_id
    assert text


def _all_ref_ids(project):
    for element in project.root.walk():
        for value in element.props.values():
            values = value if isinstance(value, list) else [value]
            for item in values:
                if isinstance(item, Ref):
                    yield item.id


def test_fragment_operands_follow_guards(setup):
    project, diagram = setup
    fragment, view = sequence.create_fragment(project, diagram, 10, 100)
    assert len(fragment.get("operands")) == 2
    sequence.update_element(project, fragment, {"interactionOperator": "alt", "guards": "x > 0\nx == 0\nelse"})
    operands = fragment.get("operands")
    assert [o.get("guard") for o in operands] == ["x > 0", "x == 0", "else"]
    compartment = project.deref(view.get("operandCompartment"))
    assert [project.deref(v.get("model")) for v in compartment.get("subViews")] == operands
    sequence.update_element(project, fragment, {"interactionOperator": "loop", "guards": "i < 10"})
    assert fragment.get("interactionOperator") == "loop"
    assert len(fragment.get("operands")) == 1
    assert len(compartment.get("subViews")) == 1


def test_lifeline_type_and_rename(setup):
    project, diagram = setup
    lifeline, _ = sequence.create_lifeline(project, diagram, 0)
    sequence.update_element(project, lifeline, {"name": "order", "lifelineType": "OrderService"})
    role = project.deref(lifeline.get("represent"))
    assert role.name == "order"
    assert sequence.lifeline_label(project, lifeline) == "order: OrderService"


def test_message_properties(setup):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    message, _ = sequence.create_message(project, diagram, "synchCall", a, b, 150)
    sequence.update_element(
        project, message, {"name": "find", "arguments": "id", "assignmentTarget": "order", "messageSort": "asynchCall"}
    )
    assert sequence.message_label(project, message) == "order = find(id)"
    assert message.get("messageSort") == "asynchCall"


def test_sequence_project_survives_save_and_load(setup, tmp_path):
    project, diagram = setup
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 200)
    sequence.create_message(project, diagram, "synchCall", a, b, 150)
    sequence.create_fragment(project, diagram, 10, 120, "opt")
    path = tmp_path / "seq.mdj"
    mdj.save(project, path)
    again = mdj.load(path)
    assert mdj.dumps(again) == mdj.dumps(project)
