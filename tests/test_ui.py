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
    assert len(messages) == 1 and messages[0].label == "1: Message1()"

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
