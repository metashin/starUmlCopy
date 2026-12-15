"""Diagram canvas: graphics items for class and sequence diagrams, and editing tools.

Items are rebuilt from the model after every change; they only hold view ids,
never element objects, so undo/redo (which replaces the whole project) is safe.
"""

from __future__ import annotations

import math
from typing import Callable

from PySide6.QtCore import QLineF, QPointF, QRect, QRectF, QSize, Qt, Signal
from PySide6.QtGui import QColor, QFont, QFontMetricsF, QImage, QPainter, QPainterPath, QPainterPathStroker, QPen, QPolygonF
from PySide6.QtSvg import QSvgGenerator
from PySide6.QtWidgets import QGraphicsItem, QGraphicsLineItem, QGraphicsScene, QGraphicsView, QLineEdit, QMenu

from .. import geometry
from ..editor import Editor
from ..model import notation, sequence, uml
from ..model.core import Element, ModelError, Project, Ref
from . import layout
from .explorer import MIME_ELEMENT

FILL = QColor(255, 253, 235)
NOTE_FILL = QColor(255, 249, 196)
LIFELINE_FILL = QColor(232, 240, 254)
BORDER = QColor(60, 60, 60)
TEXT = QColor(20, 20, 20)
SELECTED = QColor(30, 136, 229)
FOCUS_FILL = QColor(200, 225, 252)
GRID = QColor(240, 240, 240)

CLASS_TOOLS = [
    ("select", "선택", "요소 선택/이동 (Esc)"),
    ("class", "클래스", "빈 곳을 눌러 클래스 추가"),
    ("interface", "인터페이스", "빈 곳을 눌러 인터페이스 추가"),
    ("enumeration", "열거형", "빈 곳을 눌러 열거형 추가"),
    ("dataType", "데이터 타입", "빈 곳을 눌러 데이터 타입 추가"),
    ("signal", "시그널", "빈 곳을 눌러 시그널 추가"),
    ("association", "연관", "한 요소에서 다른 요소로 끌기 (양방향)"),
    ("directedAssociation", "방향 연관", "참조하는 쪽에서 참조되는 쪽으로 끌기 (→ 화살표)"),
    ("aggregation", "집합", "전체(◇)에서 부분으로 끌기"),
    ("composition", "합성", "전체(◆)에서 부분으로 끌기"),
    ("dependency", "의존", "의존하는 쪽에서 대상으로 끌기 (인터페이스로 끌면 요구 인터페이스)"),
    ("generalization", "일반화", "자식에서 부모로 끌기"),
    ("realization", "인터페이스 실체화", "클래스에서 인터페이스로 끌기 (제공 인터페이스)"),
    ("note", "노트", "빈 곳을 눌러 노트 추가"),
]
SEQUENCE_TOOLS = [
    ("select", "선택", "요소 선택/이동 (Esc). 메시지는 위아래로 끌어 순서 변경"),
    ("lifeline", "생명선", "빈 곳을 눌러 생명선 추가"),
    ("synchCall", "Call", "동기 호출: 보내는 생명선에서 받는 생명선으로 끌기 (같은 생명선이면 자기 호출)"),
    ("asynchCall", "Async Call", "비동기 호출: 보내는 생명선에서 받는 생명선으로 끌기"),
    ("asynchSignal", "Send", "신호 보내기: 보내는 생명선에서 받는 생명선으로 끌기"),
    ("reply", "Return", "반환: 응답하는 생명선에서 호출한 생명선으로 끌기"),
    ("createMessage", "Create", "생성: 생성하는 생명선에서 생성되는 생명선으로 끌기"),
    ("deleteMessage", "Destroy", "소멸: 소멸시키는 생명선에서 대상 생명선으로 끌기 (생명선이 그 자리에서 끝남)"),
    ("fragment", "결합 프래그먼트", "빈 곳을 눌러 alt/opt/loop 등 프래그먼트 추가"),
    ("note", "노트", "빈 곳을 눌러 노트 추가"),
]
NODE_TOOLS = {
    "class": "UMLClass",
    "interface": "UMLInterface",
    "enumeration": "UMLEnumeration",
    "dataType": "UMLDataType",
    "signal": "UMLSignal",
}

# tool -> (relationship type, aggregation of the tail end, directed)
EDGE_TOOLS = {
    "association": ("UMLAssociation", None, False),
    "directedAssociation": ("UMLAssociation", None, True),
    "aggregation": ("UMLAssociation", "shared", False),
    "composition": ("UMLAssociation", "composite", False),
    "generalization": ("UMLGeneralization", None, False),
    "dependency": ("UMLDependency", None, False),
    "realization": ("UMLInterfaceRealization", None, False),
}
COMPARTMENT_MEMBER = {"attributes": "UMLAttribute", "operations": "UMLOperation", "literals": "UMLEnumerationLiteral"}
ADD_BUTTON = 12.0

_MOVABLE = QGraphicsItem.GraphicsItemFlag.ItemIsMovable
_SELECTABLE = QGraphicsItem.GraphicsItemFlag.ItemIsSelectable
_GEOMETRY = QGraphicsItem.GraphicsItemFlag.ItemSendsGeometryChanges
_POS_CHANGE = QGraphicsItem.GraphicsItemChange.ItemPositionChange
_POS_CHANGED = QGraphicsItem.GraphicsItemChange.ItemPositionHasChanged


def _num(value, default: float = 0.0) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else default


def _model_id(view: Element) -> str | None:
    model = view.get("model")
    return model.id if isinstance(model, Ref) else None


def _border_pen(selected: bool) -> QPen:
    return QPen(SELECTED if selected else BORDER, 2.0 if selected else 1.0)


def _polyline_path(points: list[geometry.Point]) -> QPainterPath:
    path = QPainterPath(QPointF(*points[0]))
    for point in points[1:]:
        path.lineTo(QPointF(*point))
    return path


def _stroke(path: QPainterPath, width: float = 10.0) -> QPainterPath:
    stroker = QPainterPathStroker()
    stroker.setWidth(width)
    return stroker.createStroke(path)


def draw_marker(painter: QPainter, tip: geometry.Point, prev: geometry.Point, kind: str | None, color: QColor) -> None:
    """Arrowheads and diamonds at ``tip`` for a line arriving from ``prev``."""
    if not kind:
        return
    dx, dy = tip[0] - prev[0], tip[1] - prev[1]
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux

    def p(a: float, b: float) -> QPointF:
        return QPointF(tip[0] - ux * a + nx * b, tip[1] - uy * a + ny * b)

    painter.setPen(QPen(color, 1.2))
    if kind == "triangle":
        painter.setBrush(Qt.GlobalColor.white)
        painter.drawPolygon(QPolygonF([p(0, 0), p(14, 7), p(14, -7)]))
    elif kind == "filled":
        painter.setBrush(color)
        painter.drawPolygon(QPolygonF([p(0, 0), p(11, 5), p(11, -5)]))
    elif kind == "open":
        painter.drawPolyline(QPolygonF([p(11, 6), p(0, 0), p(11, -6)]))
    elif kind in ("diamond", "filled_diamond"):
        painter.setBrush(color if kind == "filled_diamond" else Qt.GlobalColor.white)
        painter.drawPolygon(QPolygonF([p(0, 0), p(10, 6), p(20, 0), p(10, -6)]))
    elif kind == "socket":  # required interface: a half circle around the ball
        radius = layout.ICON_SIZE / 2 + 5
        center = QPointF(tip[0] + ux * radius, tip[1] + uy * radius)
        angle = math.degrees(math.atan2(-uy, ux))  # Qt angles run counter-clockwise, y up
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawArc(QRectF(center.x() - radius, center.y() - radius, 2 * radius, 2 * radius), int((angle + 180 - 75) * 16), int(150 * 16))
    elif kind == "small_cross":  # a non-navigable association end
        painter.drawLine(p(6, 4), p(14, -4))
        painter.drawLine(p(6, -4), p(14, 4))
    elif kind == "cross":
        painter.setPen(QPen(color, 2.0))
        painter.drawLine(QPointF(tip[0] - 7, tip[1] - 7), QPointF(tip[0] + 7, tip[1] + 7))
        painter.drawLine(QPointF(tip[0] - 7, tip[1] + 7), QPointF(tip[0] + 7, tip[1] - 7))


def draw_centered(painter: QPainter, font: QFont, text: str, at: geometry.Point) -> None:
    metrics = QFontMetricsF(font)
    width = metrics.horizontalAdvance(text) + 4
    rect = QRectF(at[0] - width / 2, at[1] - metrics.height() / 2, width, metrics.height())
    painter.setFont(font)
    painter.setPen(TEXT)
    painter.drawText(rect, Qt.AlignmentFlag.AlignCenter, text)


# ====================================================================== nodes


class NodeItem(QGraphicsItem):
    """A box-shaped view: class, interface, note, frame or any node type not yet supported.

    Inside a classifier box each attribute/operation line can be picked on its own:
    a click focuses the member, a double click edits it in place,
    and the "+" buttons of a selected box add members."""

    def __init__(self, canvas: "DiagramCanvas", view: Element):
        super().__init__()
        self.canvas = canvas
        self.view_id = view.id
        self.model_id = _model_id(view)
        self.edges: list[EdgeItem] = []
        self.node = layout.compute(canvas.project, view, canvas.font())
        self.frame = self.node.kind == "frame"
        self.icon = self.node.kind == "icon"
        if self.frame:
            self._w, self._h = max(_num(view.get("width")), 60.0), max(_num(view.get("height")), 40.0)
        else:
            self._w, self._h = self.node.width, self.node.height
        self.refs = {line.ref for section in self.node.sections for line in section if line.ref and line.ref != self.model_id}
        self._origin = QPointF(_num(view.get("left")), _num(view.get("top")))
        self.setFlags(_MOVABLE | _SELECTABLE | _GEOMETRY)
        self.setPos(self._origin)
        self.setZValue(-2 if self.frame else 1)

    def rect(self) -> geometry.Rect:
        return (self.x(), self.y(), self._w, self._h)

    def edge_rect(self) -> geometry.Rect:
        """The area edges attach to: the circle of an interface icon, else the box."""
        if self.icon:
            size = layout.ICON_SIZE
            return (self.x() + self._w / 2 - size / 2, self.y(), size, size)
        return self.rect()

    def _tab_rect(self) -> QRectF:
        line = self.node.sections[0][0]
        width = layout.text_width(layout.line_font(self.canvas.font(), line), line.text) + 2 * layout.PAD_X + 10
        return QRectF(0, 0, width, self.node.line_height + 2 * layout.PAD_Y)

    def boundingRect(self) -> QRectF:
        return QRectF(-4, -4, self._w + 10 + ADD_BUTTON, max(self._h, 3 * (ADD_BUTTON + 3)) + 8)

    def shape(self) -> QPainterPath:
        path = QPainterPath()
        if self.isSelected():
            for index, _kind in self._member_sections():
                path.addRect(self._add_button(index).adjusted(-2, -2, 2, 2))
        if self.frame:  # only the border and the name tab can be grabbed
            path.addRect(QRectF(-4, -4, self._w + 8, self._h + 8))
            inner = QPainterPath()
            inner.addRect(QRectF(4, 4, self._w - 8, self._h - 8))
            path = path.subtracted(inner)
            path.addRect(self._tab_rect())
        else:
            path.addRect(QRectF(0, 0, self._w, self._h))
        return path

    # ------------------------------------------------------------ members

    def _add_button(self, index: int) -> QRectF:
        """The "+" of a compartment, just outside the box's right edge (pushed down
        below the previous one when compartments are empty and thin)."""
        top = 0.0
        for other, _kind in self._member_sections():
            top = max(self.node.section_top(other) + 3, top)
            if other == index:
                break
            top += ADD_BUTTON + 3
        return QRectF(self._w + 3, top, ADD_BUTTON, ADD_BUTTON)

    def _member_sections(self):
        for index, kind in enumerate(self.node.section_kinds):
            if kind in COMPARTMENT_MEMBER:
                yield index, kind

    def line_rect(self, ref: str) -> QRectF | None:
        """Where the line showing ``ref`` is drawn (item coordinates)."""
        for index, section in enumerate(self.node.sections):
            y = self.node.section_top(index) + layout.PAD_Y
            for line in section:
                if line.ref == ref and (ref != self.model_id or line.bold):
                    return QRectF(0, y, self._w, self.node.line_height)
                y += self.node.line_height
        return None

    def hit(self, pos: QPointF) -> tuple[str, str | None, str]:
        """What is under ``pos``: ("add", None, compartment), ("member", id, compartment),
        ("name", model id, "name"), ("section", None, compartment) or ("box", None, "")."""
        if self.node.kind not in ("classifier", "icon"):
            return "box", None, ""
        if self.icon:
            return "name", self.model_id, "name"
        if self.isSelected():
            for index, kind in self._member_sections():
                if self._add_button(index).adjusted(-2, -2, 2, 2).contains(pos):
                    return "add", None, kind
        top = 0.0
        for section, height, kind in zip(self.node.sections, self.node.heights, self.node.section_kinds):
            if top <= pos.y() < top + height:
                row = math.floor((pos.y() - top - layout.PAD_Y) / self.node.line_height) if self.node.line_height else -1
                if kind == "name":
                    return "name", self.model_id, kind
                if 0 <= row < len(section) and section[row].ref:
                    return "member", section[row].ref, kind
                return "section", None, kind
            top += height
        return "box", None, ""

    # ------------------------------------------------------------ painting

    def paint(self, painter: QPainter, option, widget=None) -> None:
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        pen = _border_pen(self.isSelected())
        font = self.canvas.font()
        if self.frame:
            painter.setPen(pen)
            painter.setBrush(Qt.BrushStyle.NoBrush)
            painter.drawRect(QRectF(0, 0, self._w, self._h))
            tab = self._tab_rect()
            painter.drawPolyline(
                QPolygonF([QPointF(tab.right(), 0), QPointF(tab.right(), tab.bottom() - 6), QPointF(tab.right() - 6, tab.bottom()), QPointF(0, tab.bottom())])
            )
            line = self.node.sections[0][0]
            painter.setFont(layout.line_font(font, line))
            painter.setPen(TEXT)
            painter.drawText(tab.adjusted(layout.PAD_X, 0, 0, 0), Qt.AlignmentFlag.AlignVCenter, line.text)
            return
        if self.icon:
            size = layout.ICON_SIZE
            painter.setPen(pen)
            painter.setBrush(FILL)
            painter.drawEllipse(QRectF(self._w / 2 - size / 2, 0, size, size))
            line = self.node.sections[0][0]
            painter.setFont(layout.line_font(font, line))
            painter.setPen(TEXT)
            painter.drawText(QRectF(0, size + 2, self._w, self.node.line_height), Qt.AlignmentFlag.AlignHCenter, line.text)
            return

        painter.setPen(pen)
        if self.node.kind == "note":
            painter.setBrush(NOTE_FILL)
            fold = 10
            painter.drawPolygon(
                QPolygonF([QPointF(0, 0), QPointF(self._w - fold, 0), QPointF(self._w, fold), QPointF(self._w, self._h), QPointF(0, self._h)])
            )
        else:
            painter.setBrush(FILL)
            painter.drawRect(QRectF(0, 0, self._w, self._h))

        focused = self.canvas.focused_member if self.isSelected() else None
        if focused in self.refs:
            area = self.line_rect(focused)
            if area is not None:
                painter.fillRect(area.adjusted(1, 0, -1, 0), FOCUS_FILL)

        top = 0.0
        for index, (section, height) in enumerate(zip(self.node.sections, self.node.heights)):
            if index > 0:
                painter.setPen(QPen(BORDER, 1))
                painter.drawLine(QPointF(0, top), QPointF(self._w, top))
            y = top + layout.PAD_Y
            for line in section:
                painter.setFont(layout.line_font(font, line))
                painter.setPen(TEXT)
                align = Qt.AlignmentFlag.AlignHCenter if line.center else Qt.AlignmentFlag.AlignLeft
                rect = QRectF(layout.PAD_X, y, self._w - 2 * layout.PAD_X, self.node.line_height)
                painter.drawText(rect, align | Qt.AlignmentFlag.AlignVCenter, line.text)
                y += self.node.line_height
            top += height

        if self.isSelected() and not self.canvas._exporting:
            for index, _kind in self._member_sections():
                button = self._add_button(index)
                painter.setPen(QPen(SELECTED, 1))
                painter.setBrush(Qt.GlobalColor.white)
                painter.drawRect(button)
                c = button.center()
                painter.drawLine(QPointF(c.x() - 3.5, c.y()), QPointF(c.x() + 3.5, c.y()))
                painter.drawLine(QPointF(c.x(), c.y() - 3.5), QPointF(c.x(), c.y() + 3.5))

    def delete_member(self, member_id: str) -> None:
        """Delete an attribute/operation picked inside a box (always from the model)."""

        def change(project: Project, diagram: Element) -> None:
            member = project.get(member_id)
            if member is None:
                return
            owner = member.parent
            uml.delete_elements(project, [member])
            if owner is not None:
                for view in uml.views_of(project, owner):
                    layout.fit_node(project, view, self.font())
                    layout.refresh_edges(project, [view], self.font())
            for other in uml.diagrams(project):
                if sequence.is_sequence(other):
                    sequence.relayout(project, other)

        self.focused_member = None
        self._apply(change, finish_tool=False)

    # ------------------------------------------------------------ mouse

    def mousePressEvent(self, event) -> None:
        kind, ref, compartment = self.hit(event.pos())
        if event.button() == Qt.MouseButton.LeftButton and kind == "add":
            event.accept()
            self.canvas.add_member_inline(self.model_id, COMPARTMENT_MEMBER[compartment])
            return
        super().mousePressEvent(event)
        if event.button() in (Qt.MouseButton.LeftButton, Qt.MouseButton.RightButton):
            self.canvas.focus_member(ref if kind == "member" else None)

    def mouseDoubleClickEvent(self, event) -> None:
        if event.button() != Qt.MouseButton.LeftButton:
            super().mouseDoubleClickEvent(event)
            return
        event.accept()
        self.canvas.edit_node(self, *self.hit(event.pos()))

    def itemChange(self, change, value):
        if change == _POS_CHANGED:
            for edge in self.edges:
                edge.refresh()
        elif change == QGraphicsItem.GraphicsItemChange.ItemSelectedHasChanged:
            self.prepareGeometryChange()  # the "+" buttons join or leave the shape
        return super().itemChange(change, value)

    def moved(self) -> bool:
        return self.pos() != self._origin

    def write(self, project: Project, diagram: Element) -> None:
        view = project.get(self.view_id)
        if view is not None:
            view.set("left", round(self.x()))
            view.set("top", round(self.y()))


def _edge_style(project: Project, rel: Element | None, head_icon: bool = False):
    """(dashed, head marker, tail marker, middle label, [(text, at_tail, offset)]).

    ``head_icon``: the head is an interface drawn as a circle. A realization then
    becomes a plain line to the ball (provided interface) and a dependency ends in a
    socket around it (required interface)."""
    if rel is None:
        return False, None, None, "", []
    type_ = rel.type
    dashed = type_ in ("UMLDependency", "UMLInterfaceRealization", "UMLRealization", "UMLAbstraction", "UMLNoteLinkView")
    head = {"UMLGeneralization": "triangle", "UMLInterfaceRealization": "triangle", "UMLRealization": "triangle", "UMLDependency": "open"}.get(type_)
    tail = None
    labels: list[tuple[str, bool, float]] = []
    if head_icon and type_ in ("UMLInterfaceRealization", "UMLDependency"):
        dashed = False
        head = "socket" if type_ == "UMLDependency" else None
    if type_ == "UMLAssociation":
        end1, end2 = rel.get("end1"), rel.get("end2")
        diamonds = {"shared": "diamond", "composite": "filled_diamond"}

        def aggregation(end) -> str:
            return end.get("aggregation", "none") if isinstance(end, Element) else "none"

        nav1, nav2 = uml.navigability(end1), uml.navigability(end2)
        tail, head = diamonds.get(aggregation(end1)), diamonds.get(aggregation(end2))
        if head is None and nav2 == "navigable" and nav1 != "navigable":
            head = "open"
        if tail is None and nav1 == "navigable" and nav2 != "navigable":
            tail = "open"
        if head is None and nav2 == "nonnavigable":
            head = "small_cross"
        if tail is None and nav1 == "nonnavigable":
            tail = "small_cross"
        for end, at_tail in ((end1, True), (end2, False)):
            if isinstance(end, Element):
                if end.name:
                    vis = notation.VIS_SYMBOL.get(end.get("visibility", "public"), "+") if end.get("visibility") else ""
                    labels.append((vis + end.name, at_tail, -12.0))
                if end.get("multiplicity"):
                    labels.append((str(end.get("multiplicity")), at_tail, 12.0))
    label = rel.name
    stereotype = notation.stereotype_text(project, rel)
    if stereotype:
        label = f"«{stereotype}» {label}".strip()
    return dashed, head, tail, label, labels


def _circle_point(rect: geometry.Rect, toward: geometry.Point) -> geometry.Point:
    """Where the line from the circle's center toward ``toward`` crosses the circle."""
    cx, cy = geometry.center(rect)
    dx, dy = toward[0] - cx, toward[1] - cy
    length = math.hypot(dx, dy) or 1.0
    radius = rect[2] / 2
    return (cx + dx / length * radius, cy + dy / length * radius)


class EdgeItem(QGraphicsItem):
    """A class-diagram relationship (or any other edge between two boxes)."""

    def __init__(self, canvas: "DiagramCanvas", view: Element, tail: NodeItem, head: NodeItem):
        super().__init__()
        self.canvas = canvas
        self.view_id = view.id
        self.model_id = _model_id(view)
        self.tail, self.head = tail, head
        tail.edges.append(self)
        if head is not tail:
            head.edges.append(self)
        rel = uml.model_of(canvas.project, view)
        self.dashed, self.head_marker, self.tail_marker, self.label, self.end_labels = _edge_style(
            canvas.project, rel, head_icon=head.icon
        )
        if view.type == "UMLNoteLinkView":
            self.dashed = True
        self.setFlags(_SELECTABLE)
        self.setZValue(0)
        self.points: list[geometry.Point] = []
        self._path = QPainterPath()
        self.refresh()

    def refresh(self) -> None:
        self.prepareGeometryChange()
        tail_rect, head_rect = self.tail.edge_rect(), self.head.edge_rect()
        self.points = geometry.edge_polyline(tail_rect, head_rect, self.tail is self.head)
        if self.tail is not self.head:
            if self.tail.icon:
                self.points[0] = _circle_point(tail_rect, geometry.center(head_rect))
            if self.head.icon:
                self.points[-1] = _circle_point(head_rect, geometry.center(tail_rect))
                if self.head_marker == "socket":  # stop short of the ball, the socket wraps it
                    cx, cy = geometry.center(head_rect)
                    tx, ty = self.points[0]
                    length = math.hypot(tx - cx, ty - cy) or 1.0
                    radius = layout.ICON_SIZE / 2 + 5
                    self.points[-1] = (cx + (tx - cx) / length * radius, cy + (ty - cy) / length * radius)
        self._path = _polyline_path(self.points)

    def boundingRect(self) -> QRectF:
        return self._path.boundingRect().adjusted(-80, -40, 80, 40)

    def shape(self) -> QPainterPath:
        path = _stroke(self._path)
        if self.label:
            path.addRect(self._label_rect())
        return path

    def _label_rect(self) -> QRectF:
        mid = geometry.midpoint(self.points)
        metrics = QFontMetricsF(self.canvas.font())
        width = metrics.horizontalAdvance(self.label) + 4
        return QRectF(mid[0] - width / 2, mid[1] - 10 - metrics.height() / 2, width, metrics.height())

    def paint(self, painter: QPainter, option, widget=None) -> None:
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        color = SELECTED if self.isSelected() else BORDER
        pen = QPen(color, 2.0 if self.isSelected() else 1.2)
        if self.dashed:
            pen.setStyle(Qt.PenStyle.DashLine)
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawPath(self._path)
        draw_marker(painter, self.points[-1], self.points[-2], self.head_marker, color)
        draw_marker(painter, self.points[0], self.points[1], self.tail_marker, color)
        font = self.canvas.font()
        if self.label:
            mid = geometry.midpoint(self.points)
            draw_centered(painter, font, self.label, (mid[0], mid[1] - 10))
        for text, at_tail, offset in self.end_labels:
            draw_centered(painter, font, text, geometry.point_along(self.points, at_tail, 24, offset))

    def mouseDoubleClickEvent(self, event) -> None:
        event.accept()
        self.start_edit()

    def start_edit(self) -> None:
        rel = self.canvas.project.get(self.model_id)
        if rel is not None:
            rect = self._label_rect() if self.label else QRectF(*geometry.midpoint(self.points), 120, 20).translated(-60, -20)
            self.canvas.start_inline_edit(rect, rel.name, lambda text: {"name": text}, self.model_id)

    def moved(self) -> bool:
        return False


# ====================================================================== sequence


class LifelineItem(QGraphicsItem):
    """A lifeline: header box plus dashed line. Moves horizontally only."""

    def __init__(self, canvas: "DiagramCanvas", view: Element, bottom: float):
        super().__init__()
        self.canvas = canvas
        self.view_id = view.id
        self.model_id = _model_id(view)
        self.messages: list[MessageItem] = []
        lifeline = uml.model_of(canvas.project, view)
        self.label = sequence.lifeline_label(canvas.project, lifeline) if lifeline else "?"
        self.multi = bool(lifeline.get("isMultiInstance")) if lifeline else False
        self._w = _num(view.get("width"), sequence.LIFELINE_WIDTH) or sequence.LIFELINE_WIDTH
        self._h = _num(view.get("height"), sequence.LIFELINE_HEADER) or sequence.LIFELINE_HEADER
        self._top = _num(view.get("top"))
        self._line = max(bottom - (self._top + self._h), 20.0)
        self._origin = QPointF(_num(view.get("left")), self._top)
        self.setFlags(_MOVABLE | _SELECTABLE | _GEOMETRY)
        self.setPos(self._origin)
        self.setZValue(1)

    def center_x(self) -> float:
        return self.x() + self._w / 2

    def boundingRect(self) -> QRectF:
        return QRectF(-4, -4, self._w + 8, self._h + self._line + 8)

    def shape(self) -> QPainterPath:
        path = QPainterPath()
        path.addRect(QRectF(0, 0, self._w, self._h))
        path.addRect(QRectF(self._w / 2 - 8, self._h, 16, self._line))
        return path

    def paint(self, painter: QPainter, option, widget=None) -> None:
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        pen = _border_pen(self.isSelected())
        painter.setPen(QPen(pen.color(), 1.0, Qt.PenStyle.DashLine))
        painter.drawLine(QPointF(self._w / 2, self._h), QPointF(self._w / 2, self._h + self._line))
        painter.setPen(pen)
        painter.setBrush(LIFELINE_FILL)
        if self.multi:
            painter.drawRect(QRectF(4, -4, self._w, self._h))
        painter.drawRect(QRectF(0, 0, self._w, self._h))
        font = QFont(self.canvas.font())
        font.setBold(True)
        painter.setFont(font)
        painter.setPen(TEXT)
        painter.drawText(QRectF(0, 0, self._w, self._h), Qt.AlignmentFlag.AlignCenter, self.label)

    def mouseDoubleClickEvent(self, event) -> None:
        event.accept()
        self.start_edit()

    def start_edit(self) -> None:
        project = self.canvas.project
        lifeline = project.get(self.model_id)
        if lifeline is None:
            return
        type_name = sequence.lifeline_type(project, lifeline)
        text = f"{lifeline.name}: {type_name}" if type_name else lifeline.name
        self.canvas.start_inline_edit(QRectF(self.x(), self.y(), self._w, self._h), text, parse_lifeline_text, self.model_id)

    def itemChange(self, change, value):
        if change == _POS_CHANGE:
            return QPointF(value.x(), self._top)
        if change == _POS_CHANGED:
            for message in self.messages:
                message.refresh()
        return super().itemChange(change, value)

    def moved(self) -> bool:
        return self.pos() != self._origin

    def write(self, project: Project, diagram: Element) -> None:
        view = project.get(self.view_id)
        if view is not None:
            view.set("left", round(self.x()))


_MESSAGE_HEAD = {"synchCall": "filled", "deleteMessage": "filled"}


class MessageItem(QGraphicsItem):
    """A message arrow (with its activation bar). Moves vertically only."""

    def __init__(self, canvas: "DiagramCanvas", view: Element, tail: LifelineItem, head: LifelineItem, number: int):
        super().__init__()
        self.canvas = canvas
        self.view_id = view.id
        self.model_id = _model_id(view)
        project = canvas.project
        message = uml.model_of(project, view)
        self.sort = message.get("messageSort", "synchCall") if message else "synchCall"
        self.label = f"{number}: {sequence.message_label(project, message)}" if message else ""
        self.y0 = sequence.message_y(view) or 0.0
        activation = sequence.activation_of(project, view)
        self.activation_height = _num(activation.get("height")) if sequence.shows_activation(project, view) else 0.0
        self.tail, self.head = tail, head
        tail.messages.append(self)
        if head is not tail:
            head.messages.append(self)
        self.setFlags(_MOVABLE | _SELECTABLE | _GEOMETRY)
        self.setZValue(3)
        self.points: list[geometry.Point] = []
        self._path = QPainterPath()
        self._activation = QRectF()
        self._label_at: geometry.Point = (0.0, 0.0)
        self.refresh()

    def refresh(self) -> None:
        self.prepareGeometryChange()
        create_box = (self.head.x(), self.head._w) if self.sort == "createMessage" and self.head is not self.tail else None
        self.points = sequence.message_points(
            self.tail.center_x(),
            self.head.center_x(),
            self.y0,
            is_self=self.tail is self.head,
            head_activation=self.activation_height > 0,
            create_box=create_box,
        )
        self._path = _polyline_path(self.points)
        if self.activation_height > 0:
            self._activation = QRectF(
                self.head.center_x() - sequence.ACTIVATION_WIDTH / 2, self.y0, sequence.ACTIVATION_WIDTH, self.activation_height
            )
        else:
            self._activation = QRectF()
        metrics = QFontMetricsF(self.canvas.font())
        if self.tail is self.head:
            width = metrics.horizontalAdvance(self.label)
            self._label_at = (self.points[1][0] + 6 + width / 2, self.y0 + sequence.SELF_HEIGHT / 2)
        else:
            mid = (self.points[0][0] + self.points[1][0]) / 2
            self._label_at = (mid, self.y0 - metrics.height() / 2 - 2)

    def _label_rect(self) -> QRectF:
        metrics = QFontMetricsF(self.canvas.font())
        width = metrics.horizontalAdvance(self.label) + 4
        return QRectF(self._label_at[0] - width / 2, self._label_at[1] - metrics.height() / 2, width, metrics.height())

    def boundingRect(self) -> QRectF:
        return self._path.boundingRect().united(self._label_rect()).united(self._activation).adjusted(-10, -10, 10, 10)

    def shape(self) -> QPainterPath:
        path = _stroke(self._path)
        path.addRect(self._label_rect())
        if not self._activation.isNull():
            path.addRect(self._activation)
        return path

    def paint(self, painter: QPainter, option, widget=None) -> None:
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        color = SELECTED if self.isSelected() else BORDER
        if not self._activation.isNull():
            painter.setPen(QPen(BORDER, 1.0))
            painter.setBrush(Qt.GlobalColor.white)
            painter.drawRect(self._activation)
        pen = QPen(color, 2.0 if self.isSelected() else 1.2)
        if self.sort in ("reply", "createMessage"):
            pen.setStyle(Qt.PenStyle.DashLine)
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawPath(self._path)
        draw_marker(painter, self.points[-1], self.points[-2], _MESSAGE_HEAD.get(self.sort, "open"), color)
        if self.sort == "deleteMessage":
            draw_marker(painter, (self.head.center_x(), self.y0), self.points[-2], "cross", color)
        draw_centered(painter, self.canvas.font(), self.label, self._label_at)

    def mouseDoubleClickEvent(self, event) -> None:
        event.accept()
        self.start_edit()

    def start_edit(self) -> None:
        message = self.canvas.project.get(self.model_id)
        if message is None:
            return
        text = sequence.message_label(self.canvas.project, message)
        rect = self._label_rect().adjusted(-30, 0, 30, 0)
        self.canvas.start_inline_edit(rect, text, parse_message_text, self.model_id)

    def itemChange(self, change, value):
        if change == _POS_CHANGE:
            return QPointF(0.0, value.y())
        return super().itemChange(change, value)

    def moved(self) -> bool:
        return self.pos().y() != 0

    def write(self, project: Project, diagram: Element) -> None:
        view = project.get(self.view_id)
        if view is not None:
            sequence.set_message_y(project, diagram, view, self.y0 + self.pos().y())


class FragmentItem(QGraphicsItem):
    """A combined fragment (alt/opt/loop/...) with operands; resizable from its corner."""

    GRIP = 10.0

    def __init__(self, canvas: "DiagramCanvas", view: Element):
        super().__init__()
        self.canvas = canvas
        self.view_id = view.id
        self.model_id = _model_id(view)
        project = canvas.project
        fragment = uml.model_of(project, view)
        self.operator = str(fragment.get("interactionOperator", "alt")) if fragment else "?"
        operands = [o for o in (fragment.get("operands") or []) if isinstance(o, Element)] if fragment else []
        self.guards = [str(o.get("guard") or "") for o in operands]
        self._w = max(_num(view.get("width"), 200), 60.0)
        self._h = max(_num(view.get("height"), 100), 40.0)
        self._size0 = (self._w, self._h)
        self._fractions = self._operand_fractions(project, view, operands)
        self._origin = QPointF(_num(view.get("left")), _num(view.get("top")))
        self._resizing = False
        self.setFlags(_MOVABLE | _SELECTABLE | _GEOMETRY)
        self.setPos(self._origin)
        self.setZValue(-1)

    def _operand_fractions(self, project: Project, view: Element, operands: list[Element]) -> list[float]:
        """Relative top of each operand, from the stored operand views when they are usable."""
        count = max(len(operands), 1)
        even = [i / count for i in range(count)]
        compartment = project.deref(view.get("operandCompartment"))
        if not isinstance(compartment, Element) or self._h <= 0:
            return even
        tops = {}
        for sub in compartment.get("subViews") or []:
            if isinstance(sub, Element) and isinstance(sub.get("model"), Ref):
                tops[sub.get("model").id] = _num(sub.get("top"), math.nan)
        values = [tops.get(o.id, math.nan) for o in operands]
        if not values or any(math.isnan(v) for v in values):
            return even
        top = _num(view.get("top"))
        fractions = [min(max((v - top) / self._h, 0.0), 1.0) for v in values]
        return fractions if fractions == sorted(fractions) else even

    def _tab(self) -> QRectF:
        font = QFont(self.canvas.font())
        font.setBold(True)
        width = layout.text_width(font, self.operator) + 2 * layout.PAD_X + 8
        return QRectF(0, 0, width, QFontMetricsF(font).height() + 2 * layout.PAD_Y)

    def _grip(self) -> QRectF:
        return QRectF(self._w - self.GRIP, self._h - self.GRIP, self.GRIP, self.GRIP)

    def boundingRect(self) -> QRectF:
        return QRectF(-4, -4, self._w + 8, self._h + 8)

    def shape(self) -> QPainterPath:
        path = QPainterPath()
        path.addRect(QRectF(-4, -4, self._w + 8, self._h + 8))
        inner = QPainterPath()
        inner.addRect(QRectF(4, 4, self._w - 8, self._h - 8))
        path = path.subtracted(inner)
        path.addRect(self._tab())
        path.addRect(self._grip())
        return path

    def paint(self, painter: QPainter, option, widget=None) -> None:
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        pen = _border_pen(self.isSelected())
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawRect(QRectF(0, 0, self._w, self._h))
        tab = self._tab()
        painter.setBrush(Qt.GlobalColor.white)
        painter.drawPolygon(
            QPolygonF([QPointF(0, 0), QPointF(tab.right(), 0), QPointF(tab.right(), tab.bottom() - 6), QPointF(tab.right() - 6, tab.bottom()), QPointF(0, tab.bottom())])
        )
        bold = QFont(self.canvas.font())
        bold.setBold(True)
        painter.setFont(bold)
        painter.setPen(TEXT)
        painter.drawText(tab.adjusted(layout.PAD_X, 0, 0, 0), Qt.AlignmentFlag.AlignVCenter, self.operator)

        painter.setFont(self.canvas.font())
        line_height = QFontMetricsF(self.canvas.font()).height()
        for index, fraction in enumerate(self._fractions):
            top = fraction * self._h
            if index > 0:
                painter.setPen(QPen(BORDER, 1.0, Qt.PenStyle.DashLine))
                painter.drawLine(QPointF(0, top), QPointF(self._w, top))
            guard = self.guards[index] if index < len(self.guards) else ""
            if guard:
                x = tab.right() + 6 if index == 0 else layout.PAD_X
                painter.setPen(TEXT)
                painter.drawText(QRectF(x, top + 2, self._w - x - 4, line_height), Qt.AlignmentFlag.AlignLeft, f"[{guard}]")
        if self.isSelected():
            painter.fillRect(self._grip(), SELECTED)

    def mousePressEvent(self, event) -> None:
        if event.button() == Qt.MouseButton.LeftButton and self._grip().contains(event.pos()):
            self._resizing = True
            self.setSelected(True)
            event.accept()
            return
        super().mousePressEvent(event)

    def mouseMoveEvent(self, event) -> None:
        if self._resizing:
            self.prepareGeometryChange()
            self._w = max(event.pos().x(), 60.0)
            self._h = max(event.pos().y(), 40.0)
            self.update()
            return
        super().mouseMoveEvent(event)

    def mouseReleaseEvent(self, event) -> None:
        if self._resizing:
            self._resizing = False
            event.accept()
            return
        super().mouseReleaseEvent(event)

    def moved(self) -> bool:
        return self.pos() != self._origin or (self._w, self._h) != self._size0

    def write(self, project: Project, diagram: Element) -> None:
        view = project.get(self.view_id)
        if view is not None:
            view.set("left", round(self.x()))
            view.set("top", round(self.y()))
            view.set("width", round(self._w))
            view.set("height", round(self._h))
            sequence.layout_operands(project, view)


# ====================================================================== inline editing


def parse_lifeline_text(text: str) -> dict:
    """``name: Type`` typed on a lifeline header (``name`` alone keeps the type)."""
    name, sep, type_name = text.partition(":")
    values = {"name": name.strip()}
    if sep:
        values["lifelineType"] = type_name.strip()
    return values


def parse_message_text(text: str) -> dict:
    """``result = name(args)`` typed on a message."""
    target, sep, call = text.partition("=")
    if not sep or "(" in target:
        target, call = "", text
    name, paren, rest = call.partition("(")
    values = {"name": name.strip(), "assignmentTarget": target.strip()}
    values["arguments"] = rest.rsplit(")", 1)[0].strip() if paren else ""
    return values


class InlineEditor(QLineEdit):
    """A one-line editor placed over the canvas. Enter or leaving it commits, Esc cancels."""

    def __init__(self, view: QGraphicsView, commit: Callable[[str], None]):
        super().__init__(view.viewport())
        self._commit = commit
        self._done = False
        self.returnPressed.connect(self.finish)
        self.editingFinished.connect(self.finish)

    def keyPressEvent(self, event) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.cancel()
            return
        super().keyPressEvent(event)

    def cancel(self) -> None:
        if not self._done:
            self._done = True
            self.hide()
            self.deleteLater()

    def finish(self) -> None:
        if self._done:
            return
        self._done = True
        text = self.text()
        self.hide()
        self.deleteLater()
        self._commit(text)


# ====================================================================== scene


class DiagramCanvas(QGraphicsScene):
    status = Signal(str)
    tool_finished = Signal()
    member_added = Signal(str)
    focus_changed = Signal()
    # Edits made on the canvas go through the same path as the property panel.
    apply_requested = Signal(str, dict)

    def __init__(self, editor: Editor, parent=None):
        super().__init__(parent)
        self.editor = editor
        self.tool = "select"
        self.items_by_view: dict[str, QGraphicsItem] = {}
        self._pending: tuple[QGraphicsItem, QGraphicsLineItem, QPointF] | None = None
        self._select_after: list[str] | None = None
        self._edit_after: str | None = None
        self._exporting = False
        self.focused_member: str | None = None  # attribute/operation picked inside a selected box
        self.inline_editor: InlineEditor | None = None

    @property
    def project(self) -> Project:
        return self.editor.project

    @property
    def diagram(self) -> Element | None:
        return self.editor.current_diagram

    @property
    def is_sequence(self) -> bool:
        return sequence.is_sequence(self.diagram)

    def tools(self) -> list[tuple[str, str, str]]:
        if self.diagram is None:
            return []
        return SEQUENCE_TOOLS if self.is_sequence else CLASS_TOOLS

    def set_tool(self, tool: str) -> None:
        self._cancel_pending()
        self.tool = tool

    # ------------------------------------------------------------ building

    def drawBackground(self, painter: QPainter, rect: QRectF) -> None:
        painter.fillRect(rect, Qt.GlobalColor.white)
        if self._exporting:
            return
        painter.setPen(QPen(GRID, 1))
        step = 20
        x = math.floor(rect.left() / step) * step
        while x < rect.right():
            painter.drawLine(QPointF(x, rect.top()), QPointF(x, rect.bottom()))
            x += step
        y = math.floor(rect.top() / step) * step
        while y < rect.bottom():
            painter.drawLine(QPointF(rect.left(), y), QPointF(rect.right(), y))
            y += step

    def selected_view_ids(self) -> list[str]:
        return [item.view_id for item in self.selectedItems() if hasattr(item, "view_id")]

    def rebuild(self) -> int:
        """Recreate all items from the current diagram. Returns how many views were not shown."""
        selected = self._select_after if self._select_after is not None else self.selected_view_ids()
        self._select_after = None
        self.blockSignals(True)
        self._cancel_pending()
        self.clear()
        self.items_by_view = {}
        hidden = 0
        diagram = self.diagram
        if diagram is not None:
            views = [v for v in diagram.get("ownedViews") or [] if isinstance(v, Element)]
            hidden = self._build_sequence(diagram, views) if self.is_sequence else self._build_class(diagram, views)
        for view_id in selected:
            item = self.items_by_view.get(view_id)
            if item is not None:
                item.setSelected(True)
        if self.focused_member is not None and self.node_of_member(self.focused_member) is None:
            self.focused_member = None
        self.blockSignals(False)
        # Start at the origin (or a little before the leftmost/topmost item) so the
        # diagram opens at the top-left corner of the view, with room to grow.
        bounds = self.itemsBoundingRect().adjusted(-40, -40, 400, 400)
        self.setSceneRect(bounds.united(QRectF(0, 0, 1600, 1000)))
        edit, self._edit_after = self._edit_after, None
        if edit is not None:
            self.edit_member(edit)
        return hidden

    def _add(self, view: Element, item: QGraphicsItem) -> None:
        self.addItem(item)
        self.items_by_view[view.id] = item

    def _item_for(self, ref, diagram: Element) -> QGraphicsItem | None:
        top = sequence.top_level_view(self.project, ref, diagram)
        return self.items_by_view.get(top.id) if top is not None else None

    def _build_edges(self, diagram: Element, views: list[Element], skip: Callable[[Element], bool]) -> int:
        hidden = 0
        for view in views:
            if not uml.is_edge_view(view) or skip(view):
                continue
            tail, head = self._item_for(view.get("tail"), diagram), self._item_for(view.get("head"), diagram)
            if isinstance(tail, NodeItem) and isinstance(head, NodeItem):
                self._add(view, EdgeItem(self, view, tail, head))
            else:
                hidden += 1
        return hidden

    def _build_class(self, diagram: Element, views: list[Element]) -> int:
        hidden = 0
        for view in views:
            if uml.is_node_view(view):
                self._add(view, NodeItem(self, view))
            elif not uml.is_edge_view(view):
                hidden += 1
        return hidden + self._build_edges(diagram, views, lambda v: False)

    def _build_sequence(self, diagram: Element, views: list[Element]) -> int:
        hidden = 0
        bottom = sequence.diagram_bottom(self.project, diagram)
        for view in views:
            if view.type == "UMLSeqLifelineView":
                part = sequence.line_part(self.project, view)
                end = _num(part.get("top")) + _num(part.get("height")) if part is not None else bottom
                self._add(view, LifelineItem(self, view, end))
            elif view.type == "UMLCombinedFragmentView":
                self._add(view, FragmentItem(self, view))
            elif uml.is_node_view(view):
                self._add(view, NodeItem(self, view))
            elif not uml.is_edge_view(view):
                hidden += 1
        messages = sorted(
            (v for v in views if v.type == "UMLSeqMessageView"), key=lambda v: sequence.message_y(v) or 0.0
        )
        number = 0
        for view in messages:
            tail, head = self._item_for(view.get("tail"), diagram), self._item_for(view.get("head"), diagram)
            if isinstance(tail, LifelineItem) and isinstance(head, LifelineItem) and sequence.message_y(view) is not None:
                number += 1
                self._add(view, MessageItem(self, view, tail, head, number))
            else:
                hidden += 1
        return hidden + self._build_edges(diagram, views, lambda v: v.type == "UMLSeqMessageView")

    def select_model(self, model_id: str | None) -> None:
        self.blockSignals(True)
        self.clearSelection()
        for item in self.items_by_view.values():
            if model_id and getattr(item, "model_id", None) == model_id:
                item.setSelected(True)
        self.blockSignals(False)

    # ------------------------------------------------------------ members inside boxes

    def node_of_member(self, member_id: str | None) -> NodeItem | None:
        for item in self.items_by_view.values():
            if isinstance(item, NodeItem) and member_id in item.refs:
                return item
        return None

    def focus_member(self, member_id: str | None) -> None:
        if member_id == self.focused_member:
            return
        old = self.node_of_member(self.focused_member)
        self.focused_member = member_id
        for node in (old, self.node_of_member(member_id)):
            if node is not None:
                node.update()
        self.focus_changed.emit()

    def current_target_id(self) -> str | None:
        """The element the selection stands for: a focused member, else the single selected item's model."""
        selected = [i for i in self.selectedItems() if hasattr(i, "view_id")]
        if len(selected) != 1:
            return None
        item = selected[0]
        if isinstance(item, NodeItem) and self.focused_member in item.refs:
            return self.focused_member
        return getattr(item, "model_id", None) or item.view_id

    def add_member_inline(self, model_id: str | None, type_: str) -> str | None:
        """Add a member from the box's "+" button and start typing its text right away."""
        if model_id is None:
            return None
        node = next((i for i in self.items_by_view.values() if isinstance(i, NodeItem) and i.model_id == model_id), None)
        if node is not None:
            self._select_after = [node.view_id]
        member_id = self.add_member(model_id, type_)
        if member_id:
            self.focused_member = member_id
            self._edit_after = member_id
        return member_id

    def edit_member(self, member_id: str) -> None:
        """Open the inline editor on a member line of a box in this diagram."""
        node = self.node_of_member(member_id)
        member = self.project.get(member_id)
        if node is None or member is None:
            return
        area = node.line_rect(member_id)
        if area is None:
            return
        self.clearSelection()
        node.setSelected(True)
        self.focus_member(member_id)
        rect = area.translated(node.pos()).adjusted(layout.PAD_X - 4, -2, 40, 2)
        self.start_inline_edit(rect, notation.format_member(self.project, member), lambda text: {"memberText": text}, member_id)

    def edit_node(self, node: NodeItem, kind: str, ref: str | None, compartment: str) -> None:
        """Double click inside a box: edit the name or a member, or add one in an empty compartment."""
        model = self.project.get(node.model_id)
        if model is None:
            view = self.project.get(node.view_id)
            if node.node.kind == "note" and view is not None and "\n" in (view.get("text") or ""):
                self.status.emit("여러 줄 노트는 속성 패널에서 편집합니다.")
            elif node.node.kind == "note":
                rect = QRectF(node.x(), node.y(), max(node._w, 160), node.node.line_height + 6)
                self.start_inline_edit(rect, (view.get("text") or "") if view else "", lambda text: {"text": text}, node.view_id)
            return
        if kind == "member" and ref:
            self.edit_member(ref)
        elif kind in ("section", "add") and compartment in COMPARTMENT_MEMBER:
            self.add_member_inline(model.id, COMPARTMENT_MEMBER[compartment])
        elif kind == "name":
            line = node.line_rect(model.id)
            area = (line or QRectF(0, 0, node._w, node.node.line_height)).translated(node.pos())
            if node.icon:
                area = QRectF(node.x() - 30, node.y() + layout.ICON_SIZE, node._w + 60, node.node.line_height + 4)
            self.start_inline_edit(area.adjusted(2, -2, 40, 2), model.name, lambda text: {"name": text}, model.id)

    def start_inline_edit(self, scene_rect: QRectF, text: str, to_values: Callable[[str], dict], element_id: str) -> None:
        views = self.views()
        if not views:
            return
        if self.inline_editor is not None:
            try:
                self.inline_editor.finish()
            except RuntimeError:  # already deleted by Qt
                pass
        view = views[0]

        def commit(new_text: str) -> None:
            self.inline_editor = None
            if new_text != text:
                try:
                    values = to_values(new_text)
                except ModelError as err:
                    self.status.emit(str(err))
                    return
                self.apply_requested.emit(element_id, values)

        editor = InlineEditor(view, commit)
        editor.destroyed.connect(lambda _=None, e=editor: self._editor_closed(e))
        scale = view.transform().m11()
        font = QFont(self.font())
        if font.pointSizeF() > 0:
            font.setPointSizeF(font.pointSizeF() * scale)
        editor.setFont(font)
        top_left = view.mapFromScene(scene_rect.topLeft())
        bottom_right = view.mapFromScene(scene_rect.bottomRight())
        height = max(bottom_right.y() - top_left.y(), editor.sizeHint().height())
        editor.setGeometry(top_left.x(), top_left.y(), max(bottom_right.x() - top_left.x(), 120), height)
        editor.setText(text)
        editor.selectAll()
        editor.show()
        editor.setFocus()
        self.inline_editor = editor

    def _editor_closed(self, editor: InlineEditor) -> None:
        if self.inline_editor is editor:
            self.inline_editor = None

    def move_member(self, member_id: str, delta: int) -> None:
        def change(project: Project, diagram: Element) -> None:
            member = project.get(member_id)
            if member is None:
                raise ModelError("요소를 찾을 수 없습니다.")
            uml.move_member(project, member, delta)

        self._apply(change, finish_tool=False)

    def set_view_option(self, view_id: str, key: str, value) -> None:
        def change(project: Project, diagram: Element) -> None:
            view = project.get(view_id)
            if view is None:
                raise ModelError("뷰를 찾을 수 없습니다.")
            uml.set_view_option(view, key, value)
            layout.fit_node(project, view, self.font())
            layout.refresh_edges(project, [view], self.font())

        self._apply(change, finish_tool=False)

    # ------------------------------------------------------------ changes

    def _apply(self, change: Callable[[Project, Element], Element | None], finish_tool: bool) -> Element | None:
        """Run ``change(project, diagram)`` as one undoable step and select the view it returns."""
        diagram_id = self.editor.current_diagram_id
        try:
            with self.editor.change() as project:
                diagram = project.get(diagram_id)
                if diagram is None:
                    raise ModelError("열린 다이어그램이 없습니다.")
                result = change(project, diagram)
                if result is not None:
                    self._select_after = [result.id]
        except ModelError as err:
            self.status.emit(str(err))
            result = None
        if finish_tool:
            self.tool_finished.emit()
        return result

    def create_node(self, type_: str, pos: QPointF) -> Element | None:
        def change(project: Project, diagram: Element) -> Element:
            _, view = uml.create_node(project, diagram, type_, round(pos.x()), round(pos.y()))
            layout.fit_node(project, view, self.font())
            return view

        return self._apply(change, finish_tool=True)

    def create_note(self, pos: QPointF) -> Element | None:
        def change(project: Project, diagram: Element) -> Element:
            return uml.create_note(project, diagram, round(pos.x()), round(pos.y()), "Note")

        return self._apply(change, finish_tool=True)

    def drop_element(self, element_id: str, pos: QPointF) -> Element | None:
        """Place a model element dragged from the explorer: a classifier becomes a
        box in a class diagram, or a lifeline typed by it in a sequence diagram."""

        def change(project: Project, diagram: Element) -> Element:
            element = project.get(element_id)
            if element is None:
                raise ModelError("요소를 찾을 수 없습니다.")
            if element.type not in uml.CLASSIFIER_TYPES:
                raise ModelError("클래스, 인터페이스 같은 분류자만 다이어그램에 끌어 놓을 수 있습니다.")
            if sequence.is_sequence(diagram):
                _, view = sequence.create_lifeline(project, diagram, pos.x() - sequence.LIFELINE_WIDTH / 2, classifier=element)
                layout.fit_lifeline(project, view, self.font())
                sequence.relayout(project, diagram)
                return view
            view = uml.add_node_view(project, diagram, element, round(pos.x()), round(pos.y()))
            layout.fit_node(project, view, self.font())
            layout.refresh_edges(project, [view], self.font())
            return view

        return self._apply(change, finish_tool=False)

    def add_member(self, model_id: str, type_: str) -> str | None:
        """Add an attribute/operation/literal to a classifier; returns the new member's id."""
        created: list[str] = []

        def change(project: Project, diagram: Element) -> None:
            owner = project.get(model_id)
            if owner is None:
                raise ModelError("요소를 찾을 수 없습니다.")
            created.append(uml.add_member(project, owner, type_).id)
            for view in uml.views_of(project, owner):
                layout.fit_node(project, view, self.font())
                layout.refresh_edges(project, [view], self.font())

        self._apply(change, finish_tool=False)
        return created[0] if created else None

    def create_lifeline(self, pos: QPointF) -> Element | None:
        def change(project: Project, diagram: Element) -> Element:
            _, view = sequence.create_lifeline(project, diagram, pos.x() - sequence.LIFELINE_WIDTH / 2)
            layout.fit_lifeline(project, view, self.font())
            sequence.relayout(project, diagram)
            return view

        return self._apply(change, finish_tool=True)

    def create_fragment(self, pos: QPointF) -> Element | None:
        def change(project: Project, diagram: Element) -> Element:
            _, view = sequence.create_fragment(project, diagram, pos.x(), pos.y())
            return view

        return self._apply(change, finish_tool=True)

    def connect(self, start: QGraphicsItem, target: QGraphicsItem, y: float, tool: str | None = None) -> Element | None:
        tool = tool or self.tool

        def change(project: Project, diagram: Element) -> Element:
            tail, head = project.get(start.view_id), project.get(target.view_id)
            if tool in sequence.MESSAGE_SORTS:
                _, view = sequence.create_message(project, diagram, tool, tail, head, y)
            else:
                kind, aggregation, directed = EDGE_TOOLS[tool]
                _, view = uml.create_relationship(project, diagram, kind, tail, head, aggregation, directed)
                layout.refresh_edges(project, [tail], self.font())
            return view

        return self._apply(change, finish_tool=True)

    def commit_moves(self) -> None:
        changed = [item for item in self.items_by_view.values() if item.moved()]
        if not changed:
            return

        def change(project: Project, diagram: Element) -> None:
            for item in changed:
                item.write(project, diagram)
            if sequence.is_sequence(diagram):
                sequence.relayout(project, diagram)
            else:
                moved_nodes = [project.get(i.view_id) for i in changed if isinstance(i, NodeItem)]
                layout.refresh_edges(project, [v for v in moved_nodes if v is not None], self.font())

        self._apply(change, finish_tool=False)

    def delete_selected(self, from_model: bool | None = None) -> None:
        """Delete the selection. Delete takes class-diagram elements off
        the diagram only (they stay in the model) and Ctrl+Delete removes them from the
        model. Sequence elements belong to their interaction and are always removed."""
        picked = [(getattr(i, "model_id", None), i.view_id) for i in self.selectedItems() if hasattr(i, "view_id")]
        if not picked:
            return
        member_id = self.current_target_id()
        if member_id is not None and member_id == self.focused_member:
            self.delete_member(member_id)
            return
        if from_model is None or self.is_sequence:
            from_model = True

        def change(project: Project, diagram: Element) -> None:
            targets = []
            for model_id, view_id in picked:
                model = project.get(model_id)
                # Views without a model of their own (notes, frames) are deleted as views.
                use_model = from_model and model is not None and not uml.is_diagram(model)
                target = model if use_model else project.get(view_id)
                if target is not None:
                    targets.append(target)
            uml.delete_elements(project, targets)
            if sequence.is_sequence(diagram):
                sequence.relayout(project, diagram)

        self._apply(change, finish_tool=False)

    def delete_member(self, member_id: str) -> None:
        """Delete an attribute/operation picked inside a box (always from the model)."""

        def change(project: Project, diagram: Element) -> None:
            member = project.get(member_id)
            if member is None:
                return
            owner = member.parent
            uml.delete_elements(project, [member])
            if owner is not None:
                for view in uml.views_of(project, owner):
                    layout.fit_node(project, view, self.font())
                    layout.refresh_edges(project, [view], self.font())
            for other in uml.diagrams(project):
                if sequence.is_sequence(other):
                    sequence.relayout(project, other)

        self.focused_member = None
        self._apply(change, finish_tool=False)

    # ------------------------------------------------------------ mouse

    def _connectable_at(self, pos: QPointF) -> QGraphicsItem | None:
        wanted = LifelineItem if self.is_sequence else NodeItem
        for item in self.items(pos):
            if isinstance(item, wanted) and not getattr(item, "frame", False):
                return item
        return None

    def _cancel_pending(self) -> None:
        if self._pending is not None:
            line = self._pending[1]
            if line.scene() is self:
                self.removeItem(line)
            self._pending = None

    def mousePressEvent(self, event) -> None:
        if event.button() != Qt.MouseButton.LeftButton or self.tool == "select":
            super().mousePressEvent(event)
            return
        event.accept()
        pos = event.scenePos()
        if self.tool in NODE_TOOLS:
            self.create_node(NODE_TOOLS[self.tool], pos)
        elif self.tool == "lifeline":
            self.create_lifeline(pos)
        elif self.tool == "fragment":
            self.create_fragment(pos)
        elif self.tool == "note":
            self.create_note(pos)
        elif self.tool in EDGE_TOOLS or self.tool in sequence.MESSAGE_SORTS:
            start = self._connectable_at(pos)
            if start is None:
                what = "생명선" if self.is_sequence else "요소"
                self.status.emit(f"시작 {what} 위에서 누른 채로 대상 {what}까지 끌어 놓으세요.")
                return
            if isinstance(start, LifelineItem):
                origin = QPointF(start.center_x(), pos.y())
            else:
                origin = QPointF(*geometry.center(start.rect()))
            line = QGraphicsLineItem(QLineF(origin, pos))
            line.setPen(QPen(SELECTED, 1.0, Qt.PenStyle.DashLine))
            line.setZValue(10)
            self.addItem(line)
            self._pending = (start, line, origin)

    def mouseMoveEvent(self, event) -> None:
        if self._pending is not None:
            start, line, origin = self._pending
            end = event.scenePos()
            if isinstance(start, LifelineItem):
                end = QPointF(end.x(), origin.y())
            line.setLine(QLineF(origin, end))
            return
        super().mouseMoveEvent(event)

    def mouseReleaseEvent(self, event) -> None:
        if self._pending is not None:
            start, _, origin = self._pending
            self._cancel_pending()
            target = self._connectable_at(event.scenePos())
            if target is None:
                self.status.emit("대상 요소 위에서 놓아야 연결됩니다.")
            else:
                self.connect(start, target, origin.y())
            event.accept()
            return
        super().mouseReleaseEvent(event)
        self.commit_moves()

    def contextMenuEvent(self, event) -> None:
        item = next((i for i in self.items(event.scenePos()) if hasattr(i, "view_id")), None)
        if item is None:
            super().contextMenuEvent(event)
            return
        if not item.isSelected():
            self.clearSelection()
            item.setSelected(True)
        hit_kind, ref = (None, None)
        if isinstance(item, NodeItem):
            hit_kind, ref, _ = item.hit(item.mapFromScene(event.scenePos()))
            self.focus_member(ref if hit_kind == "member" else None)
        model = self.project.get(getattr(item, "model_id", None))
        menu = QMenu()
        member = self.project.get(ref) if hit_kind == "member" else None
        if member is not None:
            label = {"UMLAttribute": "속성", "UMLOperation": "오퍼레이션", "UMLEnumerationLiteral": "리터럴"}.get(member.type, "멤버")
            menu.addAction(f"{label} 편집\tF2", lambda: self.edit_member(member.id))
            menu.addAction("위로 이동", lambda: self.move_member(member.id, -1))
            menu.addAction("아래로 이동", lambda: self.move_member(member.id, 1))
            menu.addAction(f"{label} 삭제\tDelete", lambda: self.delete_member(member.id))
            menu.addSeparator()
        if model is not None and model.type in uml.CLASSIFIER_TYPES:
            if model.type == "UMLEnumeration":
                menu.addAction("리터럴 추가", lambda: self._add_member(model.id, "UMLEnumerationLiteral"))
            if not self.is_sequence:
                menu.addAction("속성 추가", lambda: self.add_member_inline(model.id, "UMLAttribute"))
                menu.addAction("오퍼레이션 추가", lambda: self.add_member_inline(model.id, "UMLOperation"))
            else:
                menu.addAction("속성 추가", lambda: self._add_member(model.id, "UMLAttribute"))
                menu.addAction("오퍼레이션 추가", lambda: self._add_member(model.id, "UMLOperation"))
            menu.addSeparator()
            if isinstance(item, NodeItem):
                self._add_view_options(menu, item, model)
                menu.addSeparator()
        if self.is_sequence:
            menu.addAction("삭제\tDelete", lambda: self.delete_selected(True))
        else:
            menu.addAction("다이어그램에서 제거\tDelete", lambda: self.delete_selected(False))
            menu.addAction("모델에서 삭제\tCtrl+Delete", lambda: self.delete_selected(True))
        menu.exec(event.screenPos())
        event.accept()

    def _add_view_options(self, menu: QMenu, item: NodeItem, model: Element) -> None:
        view = self.project.get(item.view_id)
        if view is None:
            return
        display = menu.addMenu("표시")

        def toggle(text: str, key: str, on_value, off_value, checked: bool) -> None:
            action = display.addAction(text)
            action.setCheckable(True)
            action.setChecked(checked)
            action.triggered.connect(lambda on: self.set_view_option(item.view_id, key, on_value if on else off_value))

        if model.type == "UMLInterface":
            toggle("동그라미로 표시 (lollipop)", "stereotypeDisplay", "icon", "label", uml.is_icon_view(view))
        if not uml.is_icon_view(view):
            if model.type == "UMLEnumeration":
                toggle("리터럴 칸", "suppressLiterals", False, True, not view.get("suppressLiterals"))
            toggle("속성 칸", "suppressAttributes", False, True, not view.get("suppressAttributes"))
            toggle("오퍼레이션 칸", "suppressOperations", False, True, not view.get("suppressOperations"))

    def _add_member(self, model_id: str, type_: str) -> None:
        member_id = self.add_member(model_id, type_)
        if member_id:
            self.member_added.emit(member_id)

    # ------------------------------------------------------------ export

    def _render_area(self) -> QRectF:
        rect = self.itemsBoundingRect()
        if rect.isEmpty():
            raise ModelError("내보낼 요소가 없습니다.")
        return rect.adjusted(-20, -20, 20, 20)

    def _render(self, painter: QPainter, target: QRectF, source: QRectF) -> None:
        selected = self.selectedItems()
        self.blockSignals(True)
        self.clearSelection()
        self._exporting = True
        try:
            painter.setRenderHints(QPainter.RenderHint.Antialiasing | QPainter.RenderHint.TextAntialiasing)
            self.render(painter, target, source)
        finally:
            self._exporting = False
            for item in selected:
                item.setSelected(True)
            self.blockSignals(False)

    def export_png(self, path: str, scale: float = 2.0) -> None:
        source = self._render_area()
        image = QImage(int(source.width() * scale), int(source.height() * scale), QImage.Format.Format_ARGB32)
        image.fill(Qt.GlobalColor.white)
        painter = QPainter(image)
        self._render(painter, QRectF(0, 0, image.width(), image.height()), source)
        painter.end()
        if not image.save(path, "PNG"):
            raise OSError(f"PNG 파일을 쓸 수 없습니다: {path}")

    def export_svg(self, path: str) -> None:
        source = self._render_area()
        width, height = int(math.ceil(source.width())), int(math.ceil(source.height()))
        generator = QSvgGenerator()
        generator.setFileName(path)
        generator.setSize(QSize(width, height))
        generator.setViewBox(QRect(0, 0, width, height))
        generator.setTitle(self.diagram.name if self.diagram is not None else "diagram")
        generator.setDescription("Exported from FreeModeler")
        painter = QPainter(generator)
        self._render(painter, QRectF(0, 0, width, height), source)
        painter.end()


class DiagramView(QGraphicsView):
    def __init__(self, canvas: DiagramCanvas):
        super().__init__(canvas)
        self.setRenderHints(QPainter.RenderHint.Antialiasing | QPainter.RenderHint.TextAntialiasing)
        self.setViewportUpdateMode(QGraphicsView.ViewportUpdateMode.FullViewportUpdate)
        self.setTransformationAnchor(QGraphicsView.ViewportAnchor.AnchorUnderMouse)
        self.setDragMode(QGraphicsView.DragMode.RubberBandDrag)
        self.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignTop)
        self.setAcceptDrops(True)
        self.canvas = canvas

    # Elements dragged from the model explorer.
    def dragEnterEvent(self, event) -> None:
        if event.mimeData().hasFormat(MIME_ELEMENT):
            event.acceptProposedAction()
        else:
            super().dragEnterEvent(event)

    def dragMoveEvent(self, event) -> None:
        if event.mimeData().hasFormat(MIME_ELEMENT):
            event.acceptProposedAction()
        else:
            super().dragMoveEvent(event)

    def dropEvent(self, event) -> None:
        if not event.mimeData().hasFormat(MIME_ELEMENT):
            super().dropEvent(event)
            return
        element_id = bytes(event.mimeData().data(MIME_ELEMENT)).decode("utf-8")
        self.canvas.drop_element(element_id, self.mapToScene(event.position().toPoint()))
        event.acceptProposedAction()

    def set_tool(self, tool: str) -> None:
        select = tool == "select"
        self.setDragMode(QGraphicsView.DragMode.RubberBandDrag if select else QGraphicsView.DragMode.NoDrag)
        self.viewport().setCursor(Qt.CursorShape.ArrowCursor if select else Qt.CursorShape.CrossCursor)

    def zoom(self, factor: float) -> None:
        current = self.transform().m11()
        factor = min(max(current * factor, 0.2), 5.0) / current
        self.scale(factor, factor)

    def reset_zoom(self) -> None:
        self.resetTransform()

    def wheelEvent(self, event) -> None:
        if event.modifiers() & Qt.KeyboardModifier.ControlModifier:
            self.zoom(1.15 if event.angleDelta().y() > 0 else 1 / 1.15)
            event.accept()
            return
        super().wheelEvent(event)
