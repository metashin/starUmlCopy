import pytest

from freemodeler import mdj
from freemodeler.editor import Editor
from freemodeler.model import notation, uml
from freemodeler.model.core import ModelError, Ref


@pytest.fixture
def class_setup():
    project = uml.new_project(kind="class")
    diagram = uml.diagrams(project)[0]
    return project, diagram


def test_attribute_notation_round_trip(class_setup):
    project, diagram = class_setup
    cls, _ = uml.create_node(project, diagram, "UMLClass", 0, 0)
    uml.update_element(project, cls, {"attributes": "-items: List[0..*] = []\n+count: int\n#flag"})
    lines = [notation.format_attribute(project, a) for a in cls.get("attributes")]
    assert lines == ["-items: List[0..*] = []", "+count: int", "#flag"]


def test_operation_notation_round_trip(class_setup):
    project, diagram = class_setup
    cls, _ = uml.create_node(project, diagram, "UMLClass", 0, 0)
    text = "+find(id: Long, out found: Map<K, V>): Order\n-reset()"
    uml.update_element(project, cls, {"operations": text})
    lines = [notation.format_operation(project, o) for o in cls.get("operations")]
    assert lines == ["+find(id: Long, out found: Map<K, V>): Order", "-reset()"]
    uml.update_element(project, cls, {"operations": "+find(id: Long)"})
    op = cls.get("operations")[0]
    assert [p.name for p in op.get("parameters")] == ["id"]


def test_edits_keep_element_ids(class_setup):
    project, diagram = class_setup
    cls, _ = uml.create_node(project, diagram, "UMLClass", 0, 0)
    uml.update_element(project, cls, {"attributes": "+a: int"})
    first_id = cls.get("attributes")[0].id
    uml.update_element(project, cls, {"attributes": "-renamed: String"})
    assert cls.get("attributes")[0].id == first_id


def test_bad_notation_changes_nothing(class_setup):
    project, diagram = class_setup
    cls, _ = uml.create_node(project, diagram, "UMLClass", 0, 0)
    with pytest.raises(ModelError):
        uml.update_element(project, cls, {"name": "Renamed", "operations": "broken("})
    assert cls.name == "Class1"


def test_types_link_to_classes(class_setup):
    project, diagram = class_setup
    order, _ = uml.create_node(project, diagram, "UMLClass", 0, 0)
    uml.update_element(project, order, {"name": "Order"})
    item, _ = uml.create_node(project, diagram, "UMLClass", 200, 0)
    uml.update_element(project, item, {"attributes": "+order: Order"})
    assert item.get("attributes")[0].get("type") == Ref(order.id)
    uml.delete_elements(project, [order])
    # A deleted type falls back to its name as plain text.
    assert item.get("attributes")[0].get("type") == "Order"


def test_relationship_rules(class_setup):
    project, diagram = class_setup
    _, c1 = uml.create_node(project, diagram, "UMLClass", 0, 0)
    _, c2 = uml.create_node(project, diagram, "UMLClass", 200, 0)
    _, i1 = uml.create_node(project, diagram, "UMLInterface", 400, 0)
    uml.create_relationship(project, diagram, "UMLGeneralization", c1, c2)
    uml.create_relationship(project, diagram, "UMLInterfaceRealization", c1, i1)
    rel, _ = uml.create_relationship(project, diagram, "UMLAssociation", c1, c2, aggregation="composite")
    assert rel.get("end1").get("aggregation") == "composite"
    with pytest.raises(ModelError):
        uml.create_relationship(project, diagram, "UMLGeneralization", c1, i1)
    with pytest.raises(ModelError):
        uml.create_relationship(project, diagram, "UMLInterfaceRealization", i1, c1)


def test_deleting_class_removes_relationships_and_views(class_setup):
    project, diagram = class_setup
    a, va = uml.create_node(project, diagram, "UMLClass", 0, 0)
    _, vb = uml.create_node(project, diagram, "UMLClass", 200, 0)
    uml.create_relationship(project, diagram, "UMLAssociation", vb, va)
    uml.delete_elements(project, [a])
    assert [v.type for v in diagram.get("ownedViews")] == ["UMLClassView"]
    assert not list(project.elements("UMLAssociation"))


def test_editor_undo_redo_and_files(tmp_path):
    editor = Editor()
    calls = []
    editor.subscribe(lambda: calls.append(1))
    diagram = editor.current_diagram
    from freemodeler.model import sequence

    with editor.change() as project:
        sequence.create_lifeline(project, project.get(diagram.id), 0)
    assert editor.dirty and editor.can_undo and calls
    count = lambda: len(list(editor.project.elements("UMLLifeline")))  # noqa: E731
    assert count() == 1
    editor.undo()
    assert count() == 0
    editor.redo()
    assert count() == 1

    path = tmp_path / "a.mdj"
    editor.save(str(path))
    assert not editor.dirty
    other = Editor()
    other.open(str(path))
    assert mdj.dumps(other.project) == mdj.dumps(editor.project)
    assert other.current_diagram.type == "UMLSequenceDiagram"


def test_failed_change_rolls_back():
    editor = Editor()
    before = mdj.dumps(editor.project)
    with pytest.raises(ModelError):
        with editor.change() as project:
            project.root.set("name", "changed")
            raise ModelError("boom")
    assert mdj.dumps(editor.project) == before
    assert not editor.can_undo


def test_no_op_change_is_not_an_undo_step():
    editor = Editor()
    with editor.change():
        pass
    assert not editor.can_undo
