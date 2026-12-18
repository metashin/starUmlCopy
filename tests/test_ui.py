"""GUI tests, run offscreen (QT_QPA_PLATFORM=offscreen is set in conftest.py)."""

import pytest

pytest.importorskip("PySide6")

from PySide6.QtCore import QPoint, QPointF, Qt  # noqa: E402
from PySide6.QtTest import QTest  # noqa: E402
from PySide6.QtWidgets import QApplication  # noqa: E402

from freemodeler import geometry, mdj  # noqa: E402
from freemodeler.model import sequence, uml  # noqa: E402
from freemodeler.ui.diagram import FragmentItem, LifelineItem, MessageItem, NodeItem  # noqa: E402
from freemodeler.ui.main_window import MainWindow  # noqa: E402


@pytest.fixture(scope="session")
def app():
    return QApplication.instance() or QApplication([])


@pytest.fixture
def window(app):
    win = MainWindow()
    win.show()
    QApplication.processEvents()
    yield win
    win.editor.dirty = False
    win.close()


def settle():
    QApplication.processEvents()
    QApplication.processEvents()


def items(win, cls):
    return [i for i in win.canvas.items_by_view.values() if isinstance(i, cls)]


def viewport_point(win, x, y) -> QPoint:
    return win.view.mapFromScene(QPointF(x, y))


def drag(win, start, end):
    viewport = win.view.viewport()
    QTest.mousePress(viewport, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, viewport_point(win, *start))
    QTest.mouseMove(viewport, viewport_point(win, (start[0] + end[0]) / 2, (start[1] + end[1]) / 2))
    QTest.mouseMove(viewport, viewport_point(win, *end))
    QTest.mouseRelease(viewport, Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, viewport_point(win, *end))
    settle()


def click(win, x, y):
    QTest.mouseClick(win.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, viewport_point(win, x, y))
    settle()


def test_sequence_editing_with_mouse(window, tmp_path):
    # Two lifelines by clicking with the lifeline tool.
    window.set_tool("lifeline")
    click(window, 150, 60)
    window.set_tool("lifeline")
    click(window, 400, 60)
    lifelines = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    assert len(lifelines) == 2
    assert window.canvas.tool == "select"  # the tool resets after use

    # A synchronous message by dragging between the dashed lines.
    a, b = lifelines
    window.set_tool("synchCall")
    drag(window, (a.center_x(), 150), (b.center_x(), 150))
    messages = items(window, MessageItem)
    assert len(messages) == 1 and messages[0].label == "1: Message1"

    # A reply below it.
    a, b = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    window.set_tool("reply")
    drag(window, (b.center_x(), 220), (a.center_x(), 220))
    assert len(items(window, MessageItem)) == 2

    # Drag the reply above the call: the numbering follows the new order.
    reply = next(m for m in items(window, MessageItem) if m.sort == "reply")
    mid_x = (reply.points[0][0] + reply.points[1][0]) / 2
    drag(window, (mid_x, 220), (mid_x, 110))
    labels = {m.sort: m.label for m in items(window, MessageItem)}
    assert labels["reply"].startswith("1:") and labels["synchCall"].startswith("2:")

    # Undo restores the previous order.
    window.editor.undo()
    settle()
    labels = {m.sort: m.label for m in items(window, MessageItem)}
    assert labels["synchCall"].startswith("1:")

    # Rename a lifeline and give it a type from the property panel.
    lifeline_item = sorted(items(window, LifelineItem), key=lambda i: i.center_x())[0]
    window.apply_properties(lifeline_item.model_id, {"name": "client", "lifelineType": "Client", "documentation": ""})
    settle()
    assert any(i.label == "client: Client" for i in items(window, LifelineItem))

    # A fragment, then save, reopen and export.
    window.set_tool("fragment")
    click(window, 60, 120)
    assert len(items(window, FragmentItem)) == 1
    path = tmp_path / "seq.mdj"
    window.editor.save(str(path))
    window.editor.open(str(path))
    settle()
    assert len(items(window, MessageItem)) == 2
    window.canvas.export_png(str(tmp_path / "seq.png"))
    window.canvas.export_svg(str(tmp_path / "seq.svg"))
    assert (tmp_path / "seq.png").stat().st_size > 0
    assert "<svg" in (tmp_path / "seq.svg").read_text(encoding="utf-8")


def test_lifeline_moves_horizontally_only(window):
    window.set_tool("lifeline")
    click(window, 200, 60)
    item = items(window, LifelineItem)[0]
    top = item.y()
    header_center = (item.center_x(), item.y() + 20)
    drag(window, header_center, (header_center[0] + 100, header_center[1] + 80))
    moved = items(window, LifelineItem)[0]
    assert moved.y() == top
    assert moved.center_x() == pytest.approx(header_center[0] + 100, abs=1)


def test_delete_key_removes_selection(window):
    window.set_tool("lifeline")
    click(window, 200, 60)
    item = items(window, LifelineItem)[0]
    item.setSelected(True)
    window.view.setFocus()
    window.delete_selection()
    settle()
    assert not items(window, LifelineItem)
    assert not list(window.editor.project.elements("UMLLifeline"))


def test_class_diagram_tools(window):
    window.add_diagram("class")
    settle()
    assert window.editor.current_diagram.type == "UMLClassDiagram"
    window.set_tool("class")
    click(window, 100, 100)
    window.set_tool("class")
    click(window, 400, 100)
    nodes = sorted(items(window, NodeItem), key=lambda n: n.x())
    assert len(nodes) == 2
    window.apply_properties(nodes[0].model_id, {"name": "Order", "attributes": "-id: Long\n-items: Item[0..*]", "operations": "+total(): Money"})
    settle()
    nodes = sorted(items(window, NodeItem), key=lambda n: n.x())
    window.set_tool("composition")
    centers = [geometry.center(n.rect()) for n in nodes]
    drag(window, centers[0], centers[1])
    rel = next(window.editor.project.elements("UMLAssociation"))
    assert rel.get("end1").get("aggregation") == "composite"
    order = window.editor.project.get(nodes[0].model_id)
    assert [a.name for a in order.get("attributes")] == ["id", "items"]


def test_opening_unknown_views_keeps_them(window, tmp_path):
    project = uml.new_project()
    diagram = uml.diagrams(project)[0]
    sequence.create_lifeline(project, diagram, 0)
    from freemodeler.model.core import Element

    diagram.append("ownedViews", Element("SomeFutureView", props={"weird": True}))
    path = tmp_path / "future.mdj"
    mdj.save(project, path)
    assert window.open_path(str(path))
    settle()
    assert len(items(window, LifelineItem)) == 1
    window.editor.save()
    assert "SomeFutureView" in path.read_text(encoding="utf-8")


def test_class_elements_from_toolbar(window):
    from PySide6.QtCore import QMimeData

    from freemodeler.ui.explorer import MIME_ELEMENT

    window.add_diagram("class")
    settle()
    model = next(window.editor.project.elements("UMLModel"))
    # Add a class from the explorer's "추가" menu: it exists in the model only.
    window.add_element(model.id, "UMLClass")
    settle()
    cls = next(window.editor.project.elements("UMLClass"))
    assert window.properties.target_id == cls.id
    assert not items(window, NodeItem)

    # Drag it from the explorer onto the diagram.
    data = QMimeData()
    data.setData(MIME_ELEMENT, cls.id.encode())
    window.canvas.drop_element(cls.id, QPointF(100, 100))
    settle()
    node = items(window, NodeItem)[0]
    assert node.model_id == cls.id

    # Add an operation from the box's menu; the panel shows the new operation.
    member_id = window.canvas.add_member(cls.id, "UMLOperation")
    window.canvas.member_added.emit(member_id)
    settle()
    assert window.properties.target_id == member_id
    window.apply_properties(member_id, {"name": "run", "visibility": "public", "parameters": "n: int", "returnType": "void"})
    settle()
    assert "+run(n: int): void" in [line.text for line in items(window, NodeItem)[0].node.sections[2]]

    # Delete takes the box off the diagram; the class stays in the model.
    items(window, NodeItem)[0].setSelected(True)
    window.delete_selection(from_model=False)
    settle()
    assert not items(window, NodeItem)
    assert window.editor.project.get(cls.id) is not None

    # Ctrl+Delete removes it from the model.
    window.canvas.drop_element(cls.id, QPointF(100, 100))
    settle()
    items(window, NodeItem)[0].setSelected(True)
    window.delete_selection(from_model=True)
    settle()
    assert window.editor.project.get(cls.id) is None


def test_lifeline_from_class_and_message_operation(window):
    project = window.editor.project
    model = next(project.elements("UMLModel"))
    window.add_element(model.id, "UMLClass")
    settle()
    cls = next(window.editor.project.elements("UMLClass"))
    window.apply_properties(cls.id, {"name": "Door", "operations": "+open()\n+close()"})
    settle()
    window.set_tool("lifeline")
    click(window, 150, 60)
    window.canvas.drop_element(cls.id, QPointF(450, 60))
    settle()
    a, b = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    assert b.label == ": Door"
    window.set_tool("synchCall")
    drag(window, (a.center_x(), 150), (b.center_x(), 150))
    message = next(window.editor.project.elements("UMLMessage"))

    from freemodeler.ui.properties import operation_choices

    options, hint = operation_choices(window.editor.project, message)
    assert hint is None
    assert [label for label in options.values()][1:3] == ["open()", "close()"]
    close = next(op_id for op_id, label in options.items() if label == "close()")
    window.apply_properties(message.id, {"name": message.name, "signature": close})
    settle()
    assert items(window, MessageItem)[0].label == "1: close()"

    # Destroy: the target lifeline ends at the message.
    a, b = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    window.set_tool("deleteMessage")
    drag(window, (a.center_x(), 260), (b.center_x(), 260))
    a, b = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    assert b.y() + b.boundingRect().bottom() < a.y() + a.boundingRect().bottom()


# ---------------------------------------------------------------- class boxes, in-place editing


def double_click(win, x, y):
    QTest.mouseDClick(win.view.viewport(), Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier, viewport_point(win, x, y))
    settle()


def class_box(window, name="Camera", attributes="-id: Long", operations="+start(): void\n+stop(): void"):
    window.add_diagram("class")
    settle()
    window.set_tool("class")
    click(window, 100, 100)
    node = items(window, NodeItem)[0]
    window.apply_properties(node.model_id, {"name": name, "attributes": attributes, "operations": operations})
    settle()
    return items(window, NodeItem)[0]


def line_center(window, node, ref):
    area = node.line_rect(ref).translated(node.pos())
    return area.center().x(), area.center().y()


def test_pick_and_delete_member_inside_box(window):
    node = class_box(window)
    cls = window.editor.project.get(node.model_id)
    stop = cls.get("operations")[1]
    click(window, *line_center(window, node, stop.id))
    assert window.canvas.focused_member == stop.id
    assert window.properties.target_id == stop.id
    # Clicking the name goes back to the class.
    node = items(window, NodeItem)[0]
    click(window, *line_center(window, node, cls.id))
    assert window.properties.target_id == cls.id
    # Delete with a member picked removes only that member.
    node = items(window, NodeItem)[0]
    click(window, *line_center(window, node, stop.id))
    window.view.setFocus()
    window.delete_selection()
    settle()
    cls = window.editor.project.get(node.model_id)
    assert [o.name for o in cls.get("operations")] == ["start"]
    assert items(window, NodeItem)


def test_inline_editing_on_canvas(window):
    node = class_box(window)
    cls = window.editor.project.get(node.model_id)
    attr = cls.get("attributes")[0]
    double_click(window, *line_center(window, node, attr.id))
    editor = window.canvas.inline_editor
    assert editor is not None and editor.text() == "-id: Long"
    editor.setText("+serial: String = \"x\"")
    QTest.keyClick(editor, Qt.Key.Key_Return)
    settle()
    attr = window.editor.project.get(attr.id)
    assert notation_of(window, attr) == '+serial: String = "x"'

    # Double click on the name renames the class; Esc cancels.
    node = items(window, NodeItem)[0]
    double_click(window, *line_center(window, node, cls.id))
    window.canvas.inline_editor.setText("Lens")
    QTest.keyClick(window.canvas.inline_editor, Qt.Key.Key_Escape)
    settle()
    assert window.editor.project.get(cls.id).name == "Camera"
    node = items(window, NodeItem)[0]
    double_click(window, *line_center(window, node, cls.id))
    window.canvas.inline_editor.setText("Lens")
    QTest.keyClick(window.canvas.inline_editor, Qt.Key.Key_Return)
    settle()
    assert window.editor.project.get(cls.id).name == "Lens"


def notation_of(window, member):
    from freemodeler.model import notation

    return notation.format_member(window.editor.project, member)


def test_plus_button_adds_member_and_opens_editor(window):
    node = class_box(window, attributes="", operations="")
    node.setSelected(True)
    settle()
    index = node.node.section_kinds.index("operations")
    button = node._add_button(index).translated(node.pos()).center()
    click(window, button.x(), button.y())
    cls = window.editor.project.get(node.model_id)
    assert len(cls.get("operations")) == 1
    editor = window.canvas.inline_editor
    assert editor is not None and editor.isVisible()
    editor.setText("open(force: bool): void")
    QTest.keyClick(editor, Qt.Key.Key_Return)
    settle()
    op = window.editor.project.get(node.model_id).get("operations")[0]
    assert notation_of(window, op) == "+open(force: bool): void"
    assert window.properties.target_id == op.id


def test_interface_lollipop_and_relationship_tools(window):
    window.add_diagram("class")
    settle()
    for tool, x, y in (("class", 60, 100), ("interface", 400, 100), ("class", 60, 350)):
        window.set_tool(tool)
        click(window, x, y)
    cls_node, iface_node, other = sorted(items(window, NodeItem), key=lambda n: (n.y(), n.x()))
    window.canvas.set_view_option(iface_node.view_id, "stereotypeDisplay", "icon")
    settle()
    iface_node = next(n for n in items(window, NodeItem) if n.view_id == iface_node.view_id)
    assert iface_node.icon

    def center(node_view_id):
        node = next(n for n in items(window, NodeItem) if n.view_id == node_view_id)
        return geometry.center(node.edge_rect())

    window.set_tool("realization")
    drag(window, center(cls_node.view_id), center(iface_node.view_id))
    window.set_tool("dependency")
    drag(window, center(other.view_id), center(iface_node.view_id))
    window.set_tool("directedAssociation")
    drag(window, center(other.view_id), center(cls_node.view_id))
    from freemodeler.ui.diagram import EdgeItem

    edges = {window.editor.project.get(e.model_id).type: e for e in items(window, EdgeItem)}
    assert edges["UMLInterfaceRealization"].head_marker is None and not edges["UMLInterfaceRealization"].dashed
    assert edges["UMLDependency"].head_marker == "socket"
    assert edges["UMLAssociation"].head_marker == "open"
    window.canvas.export_png(str(__import__("tempfile").mkdtemp()) + "/x.png")


def test_lifeline_inline_edit_and_make_class(window):
    window.set_tool("lifeline")
    click(window, 150, 60)
    item = items(window, LifelineItem)[0]
    double_click(window, item.center_x(), item.y() + 15)
    window.canvas.inline_editor.setText("DRM: 망제어")
    QTest.keyClick(window.canvas.inline_editor, Qt.Key.Key_Return)
    settle()
    assert items(window, LifelineItem)[0].label == "DRM: 망제어"
    lifeline = window.editor.project.get(items(window, LifelineItem)[0].model_id)
    assert sequence.lifeline_type_is_text(window.editor.project, lifeline)
    window.apply_properties(lifeline.id, {"makeClassifier": "UMLClass"})
    settle()
    lifeline = window.editor.project.get(lifeline.id)
    assert sequence.lifeline_classifier(window.editor.project, lifeline).name == "망제어"


def test_classes_from_sequences_menu(window):
    window.set_tool("lifeline")
    click(window, 150, 60)
    window.set_tool("lifeline")
    click(window, 400, 60)
    a, b = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    window.apply_properties(b.model_id, {"name": "nms", "lifelineType": "망관리"})
    settle()
    a, b = sorted(items(window, LifelineItem), key=lambda i: i.center_x())
    window.set_tool("synchCall")
    drag(window, (a.center_x(), 150), (b.center_x(), 150))
    counts, diagram_id = window.run_classes_from_sequences()
    settle()
    assert counts["classes"] == 1 and counts["messages"] == 1
    window.editor.open_diagram(window.editor.project.get(diagram_id))
    settle()
    boxes = items(window, NodeItem)
    assert len(boxes) == 1
    assert [line.text for line in boxes[0].node.sections[2]] == ["+Message1()"]
    window.editor.undo()
    settle()
    assert not list(window.editor.project.elements("UMLClass"))


def test_parameter_table_in_panel(window):
    node = class_box(window, operations="+find(id: Long): Item")
    op = window.editor.project.get(node.model_id).get("operations")[0]
    window.properties.show_element(window.editor.project, op)
    from freemodeler.ui.properties import ParameterTable

    table = window.properties.findChild(ParameterTable)
    assert table.rows() == [{"name": "id", "type": "Long", "direction": "in", "defaultValue": "", "multiplicity": ""}]
    table.add_row("limit", "int", "in", "10")
    table.move(-1)
    assert [r["name"] for r in table.rows()] == ["limit", "id"]
    window.properties.apply()
    settle()
    op = window.editor.project.get(op.id)
    assert notation_of(window, op) == "+find(limit: int = 10, id: Long): Item"
