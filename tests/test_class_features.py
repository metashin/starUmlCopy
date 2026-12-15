"""Class modeling: relationships, member editing, interfaces,
and turning sequence lifelines into classes."""

import pytest

from freemodeler import mdj
from freemodeler.model import notation, sequence, uml
from freemodeler.model.core import ModelError, Ref


@pytest.fixture
def project():
    return uml.new_project(kind="class")


def diagram_of(project):
    return uml.diagrams(project)[0]


def box(project, type_="UMLClass", name="C", x=0, y=0):
    element, view = uml.create_node(project, diagram_of(project), type_, x, y)
    element.set("name", name)
    return element, view


# ---------------------------------------------------------------- relationships


def test_directed_association_and_navigability(project):
    a, av = box(project, name="A")
    b, bv = box(project, name="B", x=300)
    rel, _ = uml.create_relationship(project, diagram_of(project), "UMLAssociation", av, bv, directed=True)
    assert uml.navigability(rel.get("end1")) == "unspecified"
    assert uml.navigability(rel.get("end2")) == "navigable"

    uml.update_element(project, rel, {"end1": {"navigable": "nonnavigable", "visibility": "private"}, "end2": {"navigable": "unspecified"}})
    assert rel.get("end1").get("navigable") == "nonnavigable"
    assert rel.get("end1").get("visibility") == "private"
    assert "navigable" not in rel.get("end2").props
    # Older files store booleans.
    rel.get("end2").set("navigable", True)
    assert uml.navigability(rel.get("end2")) == "navigable"
    with pytest.raises(ModelError):
        uml.update_element(project, rel, {"end1": {"aggregation": "weird"}})


def test_relationship_stereotype_and_required_interfaces(project):
    c, cv = box(project, name="Camera")
    log, lv = box(project, "UMLInterface", name="Logger", x=300)
    dep, _ = uml.create_relationship(project, diagram_of(project), "UMLDependency", cv, lv)
    uml.update_element(project, dep, {"stereotype": "use", "name": "logs"})
    assert notation.stereotype_text(project, dep) == "use"
    assert uml.required_interfaces(project, c) == [log]
    reloaded = mdj.loads(mdj.dumps(project))
    assert reloaded.get(dep.id).get("stereotype") == "use"


def test_stereotype_reference_is_kept_while_its_name_matches(project):
    c, _ = box(project)
    stereo = uml.create_element(project, next(project.elements("UMLModel")), "UMLClass")
    stereo.set("name", "entity")
    c.set("stereotype", Ref(stereo.id))
    project.reindex()
    uml.update_element(project, c, {"stereotype": "entity"})
    assert c.get("stereotype") == Ref(stereo.id)
    uml.update_element(project, c, {"stereotype": ""})
    assert "stereotype" not in c.props


# ---------------------------------------------------------------- members


def test_member_text_edit_keeps_identity(project):
    c, _ = box(project)
    attr = uml.add_member(project, c, "UMLAttribute")
    uml.update_element(project, attr, {"memberText": "-/total: Money[0..1] = 0"})
    assert notation.format_attribute(project, attr) == "-/total: Money[0..1] = 0"
    assert attr.get("isDerived") is True

    op = uml.add_member(project, c, "UMLOperation")
    uml.update_element(project, op, {"memberText": "run"})  # parentheses are optional
    assert notation.format_operation(project, op) == "+run()"
    uml.update_element(project, op, {"memberText": '#run(n: int = 3, out r: String): bool'})
    assert notation.format_operation(project, op) == '#run(n: int = 3, out r: String): bool'
    assert notation.parameters_of(op)[0][0].get("defaultValue") == "3"
    with pytest.raises(ModelError):
        uml.edit_member_text(project, op, "  ")


def test_member_order_and_move_to_other_class(project):
    a, _ = box(project, name="A")
    b, _ = box(project, name="B")
    uml.update_element(project, a, {"operations": "+x()\n+y()\n+z()"})
    z = a.get("operations")[2]
    uml.update_element(project, z, {"moveBy": -1})
    assert [o.name for o in a.get("operations")] == ["x", "z", "y"]
    assert uml.move_member(project, a.get("operations")[0], -1) is False

    # A message calling the moved operation keeps pointing at it.
    message_project_op = a.get("operations")[0]
    uml.update_element(project, message_project_op, {"owner": b.id})
    assert [o.name for o in a.get("operations")] == ["z", "y"]
    assert b.get("operations")[0] is message_project_op
    assert project.get(message_project_op.id).parent is b
    with pytest.raises(ModelError):
        uml.move_member_to(project, b.get("operations")[0], next(project.elements("UMLModel")))


def test_parameter_rows(project):
    c, _ = box(project)
    op = uml.add_member(project, c, "UMLOperation")
    uml.update_element(
        project,
        op,
        {
            "parameterRows": [
                {"name": "id", "type": "C", "direction": "in", "defaultValue": "", "multiplicity": ""},
                {"name": "tags", "type": "String", "direction": "inout", "defaultValue": "", "multiplicity": "0..*"},
            ],
            "returnType": "bool",
        },
    )
    inputs, result = notation.parameters_of(op)
    assert [p.name for p in inputs] == ["id", "tags"]
    assert inputs[0].get("type") == Ref(c.id)
    assert inputs[1].get("multiplicity") == "0..*"
    assert result is not None and result.get("type") == "bool"
    first_id = inputs[0].id
    uml.update_element(project, op, {"parameterRows": [{"name": "key", "type": "", "direction": "in"}], "returnType": ""})
    inputs, result = notation.parameters_of(op)
    assert [p.name for p in inputs] == ["key"] and inputs[0].id == first_id and result is None
    with pytest.raises(ModelError):
        uml.apply_parameter_rows(project, op, [{"name": "", "direction": "in"}])
    with pytest.raises(ModelError):
        uml.apply_parameter_rows(project, op, [{"direction": "return"}, {"direction": "return"}])

    # Parameters can be added from the explorer and edited on their own.
    param = uml.create_element(project, op, "UMLParameter")
    assert param.name == "param1" and notation.parameters_of(op)[0][-1] is param
    uml.update_element(project, param, {"direction": "out", "type": "int"})
    assert notation.format_member(project, param) == "out param1: int"


def test_more_flags(project):
    c, _ = box(project)
    attr = uml.add_member(project, c, "UMLAttribute")
    uml.update_element(project, attr, {"isOrdered": True, "isUnique": True, "isID": True})
    op = uml.add_member(project, c, "UMLOperation")
    uml.update_element(project, op, {"concurrency": "guarded", "specification": "lock first", "isLeaf": True})
    uml.update_element(project, c, {"isActive": True, "isLeaf": True, "visibility": "package"})
    assert (attr.get("isOrdered"), attr.get("isUnique"), attr.get("isID")) == (True, True, True)
    assert (op.get("concurrency"), op.get("specification"), op.get("isLeaf")) == ("guarded", "lock first", True)
    assert (c.get("isActive"), c.get("visibility")) == (True, "package")
    with pytest.raises(ModelError):
        uml.update_element(project, op, {"concurrency": "fast"})


def test_view_options(project):
    _, view = box(project, "UMLInterface", name="I")
    uml.set_view_option(view, "stereotypeDisplay", "icon")
    assert uml.is_icon_view(view)
    uml.set_view_option(view, "suppressOperations", True)
    with pytest.raises(ModelError):
        uml.set_view_option(view, "colour", "red")


# ---------------------------------------------------------------- sequence -> classes


def _sequence_project():
    project = uml.new_project()
    diagram = uml.diagrams(project)[0]
    a, av = sequence.create_lifeline(project, diagram, 0)
    b, bv = sequence.create_lifeline(project, diagram, 300)
    sequence.update_element(project, a, {"name": "client", "lifelineType": ""})
    sequence.update_element(project, b, {"name": "DRM", "lifelineType": "망제어"})
    calls = []
    for sort, name, y in (("synchCall", "REGIST", 100), ("asynchCall", "망기동 RUN", 140), ("reply", "ok", 180), ("synchCall", "REGIST", 220)):
        tail, head = (bv, av) if sort == "reply" else (av, bv)
        message, _ = sequence.create_message(project, diagram, sort, tail, head, y)
        message.set("name", name)
        calls.append(message)
    return project, a, b, calls


def test_classes_from_sequences():
    project, client, drm, messages = _sequence_project()
    assert sequence.lifeline_type_is_text(project, drm)
    assert not sequence.lifeline_type_is_text(project, client)  # untyped: left alone

    counts = sequence.classes_from_sequences(project)
    assert counts == {"classes": 1, "lifelines": 1, "operations": 2, "messages": 3}
    cls = sequence.lifeline_classifier(project, drm)
    assert cls is not None and cls.type == "UMLClass" and cls.name == "망제어"
    assert [o.name for o in cls.get("operations")] == ["REGIST", "망기동 RUN"]
    # Both REGIST messages call the same operation; the reply is not an operation.
    assert sequence.signature_of(project, messages[0]) is sequence.signature_of(project, messages[3])
    assert sequence.signature_of(project, messages[2]) is None
    # Running it again changes nothing.
    assert sequence.classes_from_sequences(project) == {"classes": 0, "lifelines": 0, "operations": 0, "messages": 0}
    reloaded = mdj.loads(mdj.dumps(project))
    assert sequence.lifeline_classifier(reloaded, reloaded.get(drm.id)).name == "망제어"


def test_make_lifeline_classifier_from_panel():
    project, client, drm, messages = _sequence_project()
    sequence.update_element(project, client, {"makeClassifier": "UMLInterface"})
    iface = sequence.lifeline_classifier(project, client)
    assert iface.type == "UMLInterface" and iface.name == "client"
    # Reuses an existing classifier of the same name.
    existing = uml.create_element(project, next(project.elements("UMLModel")), "UMLClass")
    existing.set("name", "망제어")
    sequence.update_element(project, drm, {"makeClassifier": "UMLClass"})
    assert sequence.lifeline_classifier(project, drm) is existing
    sequence.update_element(project, drm, {"linkMessages": True})
    assert sorted(o.name for o in existing.get("operations")) == ["REGIST", "망기동 RUN"]
    with pytest.raises(ModelError):
        sequence.update_element(project, drm, {"makeClassifier": "UMLEnumeration"})


def test_partial_association_end_edit_keeps_other_values(project):
    a, av = box(project, name="A")
    b, bv = box(project, name="B", x=300)
    rel, _ = uml.create_relationship(project, diagram_of(project), "UMLAssociation", av, bv, "composite", directed=True)
    uml.update_element(project, rel, {"end1": {"navigable": "nonnavigable"}})
    assert rel.get("end1").get("aggregation") == "composite"
    assert uml.navigability(rel.get("end2")) == "navigable"
