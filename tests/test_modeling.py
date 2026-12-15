"""Classifiers, members, inheritance, and messages that call operations."""

import pytest

from freemodeler import mdj
from freemodeler.model import notation, sequence, uml
from freemodeler.model.core import ModelError, Ref


@pytest.fixture
def project():
    return uml.new_project()


def model_of(project):
    return next(project.elements("UMLModel"))


def new_class(project, name, type_="UMLClass", ops=""):
    element = uml.create_element(project, model_of(project), type_)
    values = {"name": name}
    if ops:
        values["operations"] = ops
    uml.update_element(project, element, values)
    return element


# ---------------------------------------------------------------- classifiers and members


def test_explorer_style_creation(project):
    model = model_of(project)
    package = uml.create_element(project, model, "UMLPackage")
    enum = uml.create_element(project, package, "UMLEnumeration")
    literal = uml.create_element(project, enum, "UMLEnumerationLiteral")
    attr = uml.create_element(project, enum, "UMLAttribute")
    op = uml.create_element(project, enum, "UMLOperation")
    assert (package.name, enum.name) == ("Package1", "Enumeration1")
    assert (literal.name, attr.name, op.name) == ("EnumerationLiteral1", "Attribute1", "Operation1")
    assert uml.add_member(project, enum, "UMLOperation").name == "Operation2"
    with pytest.raises(ModelError):
        uml.create_element(project, new_class(project, "C"), "UMLEnumerationLiteral")
    with pytest.raises(ModelError):
        uml.create_element(project, attr, "UMLClass")


def test_member_properties(project):
    order = new_class(project, "Order")
    item = new_class(project, "Item")
    attr = uml.add_member(project, item, "UMLAttribute")
    uml.update_element(
        project,
        attr,
        {"name": "order", "visibility": "private", "type": "Order", "multiplicity": "0..1", "defaultValue": "null", "isStatic": True},
    )
    assert attr.get("type") == Ref(order.id)
    assert notation.format_attribute(project, attr) == "-order: Order[0..1] = null"
    assert attr.get("isStatic") is True

    op = uml.add_member(project, item, "UMLOperation")
    uml.update_element(project, op, {"name": "find", "parameters": "id: Long, out hit: Order", "returnType": "Order"})
    assert notation.format_operation(project, op) == "+find(id: Long, out hit: Order): Order"
    param_id = op.get("parameters")[0].id
    uml.update_element(project, op, {"parameters": "key: Long", "returnType": ""})
    assert notation.format_operation(project, op) == "+find(key: Long)"
    assert op.get("parameters")[0].id == param_id
    with pytest.raises(ModelError):
        uml.update_element(project, op, {"parameters": "a: int, : broken"})
    with pytest.raises(ModelError):
        uml.update_element(project, attr, {"visibility": "secret"})


def test_enumeration_literals_and_view(project):
    diagram = uml.add_class_diagram(model_of(project))
    enum, view = uml.create_node(project, diagram, "UMLEnumeration", 0, 0)
    uml.update_element(project, enum, {"literals": "RED\nGREEN\n\nBLUE"})
    assert [lit.name for lit in enum.get("literals")] == ["RED", "GREEN", "BLUE"]
    first = enum.get("literals")[0].id
    uml.update_element(project, enum, {"literals": "CRIMSON\nGREEN"})
    assert [lit.name for lit in enum.get("literals")] == ["CRIMSON", "GREEN"]
    assert enum.get("literals")[0].id == first
    assert view.type == "UMLEnumerationView"
    assert project.deref(view.get("literalCompartment")).type == "UMLEnumerationLiteralCompartmentView"


# ---------------------------------------------------------------- inheritance


@pytest.fixture
def hierarchy(project):
    diagram = uml.add_class_diagram(model_of(project))
    animal, va = uml.create_node(project, diagram, "UMLClass", 0, 0)
    dog, vd = uml.create_node(project, diagram, "UMLClass", 0, 200)
    pet, vp = uml.create_node(project, diagram, "UMLInterface", 300, 0)
    uml.update_element(project, animal, {"name": "Animal", "operations": "+eat()\n+speak(): String", "attributes": "#age: int"})
    uml.update_element(project, dog, {"name": "Dog", "operations": "+speak(): String\n+fetch()"})
    uml.update_element(project, pet, {"name": "Pet", "operations": "+play()"})
    uml.create_relationship(project, diagram, "UMLGeneralization", vd, va)
    uml.create_relationship(project, diagram, "UMLInterfaceRealization", vd, vp)
    return project, diagram, animal, dog, pet, (va, vd, vp)


def test_inherited_members(hierarchy):
    project, _, animal, dog, pet, _ = hierarchy
    assert uml.parents(project, dog) == [animal]
    assert uml.realized_interfaces(project, dog) == [pet]
    assert uml.ancestors(project, dog) == [animal, pet]
    ops = [(op.name, owner.name) for op, owner in uml.all_members(project, dog, "operations")]
    # Dog.speak overrides Animal.speak; eat and play are inherited.
    assert ops == [("speak", "Dog"), ("fetch", "Dog"), ("eat", "Animal"), ("play", "Pet")]
    assert [(a.name, o.name) for a, o in uml.all_members(project, dog, "attributes")] == [("age", "Animal")]


def test_generalization_rules(hierarchy):
    project, diagram, animal, dog, _, (va, vd, _) = hierarchy
    with pytest.raises(ModelError, match="이미"):
        uml.create_relationship(project, diagram, "UMLGeneralization", vd, va)
    with pytest.raises(ModelError, match="순환"):
        uml.create_relationship(project, diagram, "UMLGeneralization", va, vd)


def test_dropping_a_class_shows_its_relationships(hierarchy):
    project, _, animal, dog, pet, _ = hierarchy
    other = uml.add_class_diagram(model_of(project))
    uml.add_node_view(project, other, animal, 0, 0)
    assert not [v for v in other.get("ownedViews") if uml.is_edge_view(v)]
    uml.add_node_view(project, other, dog, 0, 200)
    edges = [v for v in other.get("ownedViews") if uml.is_edge_view(v)]
    assert [uml.model_of(project, e).type for e in edges] == ["UMLGeneralization"]
    uml.add_node_view(project, other, pet, 300, 0)
    edges = [v for v in other.get("ownedViews") if uml.is_edge_view(v)]
    assert sorted(uml.model_of(project, e).type for e in edges) == ["UMLGeneralization", "UMLInterfaceRealization"]


def test_removing_a_view_keeps_the_class(hierarchy):
    project, diagram, animal, _, _, (va, _, _) = hierarchy
    uml.delete_elements(project, [va])
    assert project.get(animal.id) is animal
    assert not uml.views_of(project, animal)
    # The generalization stays in the model; only its view went with the box.
    assert len(list(project.elements("UMLGeneralization"))) == 1
    assert not [v for v in diagram.get("ownedViews") if v.type == "UMLGeneralizationView"]


# ---------------------------------------------------------------- messages calling operations


@pytest.fixture
def call_setup(hierarchy):
    project, _, animal, dog, pet, _ = hierarchy
    diagram = uml.diagrams(project)[0]
    assert diagram.type == "UMLSequenceDiagram"
    _, owner = sequence.create_lifeline(project, diagram, 0)
    lifeline, dog_view = sequence.create_lifeline(project, diagram, 300, classifier=dog)
    assert sequence.lifeline_label(project, lifeline) == ": Dog"
    message, _ = sequence.create_message(project, diagram, "synchCall", owner, dog_view, 150)
    return project, diagram, message, animal, dog


def test_message_picks_inherited_operation(call_setup):
    project, _, message, animal, dog = call_setup
    names = [(op.name, owner.name) for op, owner in sequence.available_operations(project, message)]
    assert ("eat", "Animal") in names and ("play", "Pet") in names
    eat = next(op for op, _ in sequence.available_operations(project, message) if op.name == "eat")
    sequence.update_element(project, message, {"name": "Message1", "signature": eat.id})
    assert message.get("signature") == Ref(eat.id) and message.name == "eat"
    assert sequence.message_label(project, message) == "eat()"
    # Renaming the operation renames the call.
    uml.update_element(project, eat, {"name": "feed"})
    assert message.name == "feed" and sequence.message_label(project, message) == "feed()"
    # Choosing "(없음)" unlinks it.
    sequence.update_element(project, message, {"name": "feed", "signature": ""})
    assert "signature" not in message.props
    assert sequence.message_label(project, message) == "feed"


def test_message_name_links_and_unlinks(call_setup):
    project, _, message, _, dog = call_setup
    sequence.update_element(project, message, {"name": "fetch", "signature": ""})
    fetch = next(op for op in dog.get("operations") if op.name == "fetch")
    assert message.get("signature") == Ref(fetch.id)
    sequence.update_element(project, message, {"name": "wander", "signature": fetch.id})
    assert "signature" not in message.props and message.name == "wander"


def test_message_creates_operation(call_setup):
    project, _, message, _, dog = call_setup
    sequence.update_element(project, message, {"name": "sit", "signature": sequence.NEW_OPERATION})
    sit = dog.get("operations")[-1]
    assert sit.name == "sit" and message.get("signature") == Ref(sit.id)
    # Deleting the operation leaves the message with its name.
    uml.delete_elements(project, [sit])
    assert "signature" not in message.props and message.name == "sit"


def test_new_operation_needs_typed_receiver(project):
    diagram = uml.diagrams(project)[0]
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 300)
    message, _ = sequence.create_message(project, diagram, "synchCall", a, b, 150)
    with pytest.raises(ModelError, match="타입"):
        sequence.update_element(project, message, {"name": "go", "signature": sequence.NEW_OPERATION})


def test_send_and_destroy(project, tmp_path):
    diagram = uml.diagrams(project)[0]
    _, a = sequence.create_lifeline(project, diagram, 0)
    _, b = sequence.create_lifeline(project, diagram, 300)
    signal, send = sequence.create_message(project, diagram, "asynchSignal", a, b, 120)
    assert signal.get("messageSort") == "asynchSignal" and sequence.activation_of(project, send) is None
    sequence.create_message(project, diagram, "deleteMessage", a, b, 200)
    sequence.create_message(project, diagram, "synchCall", a, a, 320)
    part_a, part_b = sequence.line_part(project, a), sequence.line_part(project, b)
    # The destroyed lifeline ends at the destroy message; the other keeps going.
    assert part_b.get("top") + part_b.get("height") == 200
    assert part_a.get("top") + part_a.get("height") > 320
    path = tmp_path / "d.mdj"
    mdj.save(project, path)
    assert mdj.dumps(mdj.load(path)) == mdj.dumps(project)
