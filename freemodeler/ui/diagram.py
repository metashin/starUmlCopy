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
from PySide6.QtWidgets import QGraphicsItem, QGraphicsLineItem, QGraphicsScene, QGraphicsView

from .. import geometry
from ..editor import Editor
from ..model import sequence, uml
from ..model.core import Element, ModelError, Project, Ref
from . import layout

FILL = QColor(255, 253, 235)
NOTE_FILL = QColor(255, 249, 196)
LIFELINE_FILL = QColor(232, 240, 254)
BORDER = QColor(60, 60, 60)
TEXT = QColor(20, 20, 20)
SELECTED = QColor(30, 136, 229)
GRID = QColor(240, 240, 240)

CLASS_TOOLS = [
    ("select", "선택", "요소 선택/이동 (Esc)"),
    ("class", "클래스", "빈 곳을 눌러 클래스 추가"),
    ("interface", "인터페이스", "빈 곳을 눌러 인터페이스 추가"),
    ("association", "연관", "시작 요소에서 대상 요소로 끌기"),
    ("aggregation", "집합", "전체(◇)에서 부분으로 끌기"),
    ("composition", "합성", "전체(◆)에서 부분으로 끌기"),
    ("generalization", "일반화", "자식에서 부모로 끌기"),
    ("dependency", "의존", "의존하는 쪽에서 대상으로 끌기"),
    ("realization", "실체화", "클래스에서 인터페이스로 끌기"),
]
SEQUENCE_TOOLS = [
    ("select", "선택", "요소 선택/이동 (Esc). 메시지는 위아래로 끌어 순서 변경"),
    ("lifeline", "생명선", "빈 곳을 눌러 생명선 추가"),
    ("synchCall", "동기 메시지", "보내는 생명선에서 받는 생명선으로 끌기 (같은 생명선이면 자기 호출)"),
    ("asynchCall", "비동기 메시지", "보내는 생명선에서 받는 생명선으로 끌기"),
    ("reply", "응답 메시지", "응답하는 생명선에서 호출한 생명선으로 끌기"),
    ("createMessage", "생성 메시지", "생성하는 생명선에서 생성되는 생명선으로 끌기"),
    ("deleteMessage", "삭제 메시지", "삭제하는 생명선에서 삭제되는 생명선으로 끌기"),
    ("fragment", "결합 프래그먼트", "빈 곳을 눌러 alt/opt/loop 등 프래그먼트 추가"),
]
NODE_TOOLS = {"class": "UMLClass", "interface": "UMLInterface"}
EDGE_TOOLS = {
    "association": ("UMLAssociation", None),
    "aggregation": ("UMLAssociation", "shared"),
    "composition": ("UMLAssociation", "composite"),
    "generalization": ("UMLGeneralization", None),
    "dependency": ("UMLDependency", None),
    "realization": ("UMLInterfaceRealization", None),
}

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
    """A box-shaped view: class, interface, note, frame or any node type not yet supported."""

    def __init__(self, canvas: "DiagramCanvas", view: Element):
        super().__init__()
        self.canvas = canvas
        self.view_id = view.id
        self.model_id = _model_id(view)
        self.edges: list[EdgeItem] = []
        self.node = layout.compute(canvas.project, view, canvas.font())
        self.frame = self.node.kind == "frame"
        if self.frame:
            self._w, self._h = max(_num(view.get("width")), 60.0), max(_num(view.get("height")), 40.0)
        else:
            self._w, self._h = self.node.width, self.node.height
        self._origin = QPointF(_num(view.get("left")), _num(view.get("top")))
        self.setFlags(_MOVABLE | _SELECTABLE | _GEOMETRY)
        self.setPos(self._origin)
        self.setZValue(-2 if self.frame else 1)

    def rect(self) -> geometry.Rect:
        return (self.x(), self.y(), self._w, self._h)

    def _tab_rect(self) -> QRectF:
        line = self.node.sections[0][0]
        width = layout.text_width(layout.line_font(self.canvas.font(), line), line.text) + 2 * layout.PAD_X + 10
        return QRectF(0, 0, width, self.node.line_height + 2 * layout.PAD_Y)

    def boundingRect(self) -> QRectF:
        return QRectF(-4, -4, self._w + 8, self._h + 8)

    def shape(self) -> QPainterPath:
        path = QPainterPath()
        if self.frame:  # only the border and the name tab can be grabbed
            path.addRect(QRectF(-4, -4, self._w + 8, self._h + 8))
            inner = QPainterPath()
            inner.addRect(QRectF(4, 4, self._w - 8, self._h - 8))
            path = path.subtracted(inner)
            path.addRect(self._tab_rect())
        else:
            path.addRect(QRectF(0, 0, self._w, self._h))
        return path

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

    def itemChange(self, change, value):
        if change == _POS_CHANGED:
            for edge in self.edges:
                edge.refresh()
        return super().itemChange(change, value)

    def moved(self) -> bool:
        return self.pos() != self._origin

    def write(self, project: Project, diagram: Element) -> None:
        view = project.get(self.view_id)
        if view is not None:
            view.set("left", round(self.x()))
            view.set("top", round(self.y()))


def _edge_style(project: Project, rel: Element | None):
    """(dashed, head marker, tail marker, middle label, [(text, at_tail, offset)])."""
    if rel is None:
        return False, None, None, "", []
    type_ = rel.type
    dashed = type_ in ("UMLDependency", "UMLInterfaceRealization", "UMLRealization", "UMLAbstraction", "UMLNoteLinkView")
    head = {"UMLGeneralization": "triangle", "UMLInterfaceRealization": "triangle", "UMLRealization": "triangle", "UMLDependency": "open"}.get(type_)
    tail = None
    labels: list[tuple[str, bool, float]] = []
    if type_ == "UMLAssociation":
        end1, end2 = rel.get("end1"), rel.get("end2")
        diamonds = {"shared": "diamond", "composite": "filled_diamond"}

        def aggregation(end) -> str:
            return end.get("aggregation", "none") if isinstance(end, Element) else "none"

        def navigable(end) -> bool:
            return isinstance(end, Element) and end.get("navigable") in (True, "navigable")

        tail, head = diamonds.get(aggregation(end1)), diamonds.get(aggregation(end2))
        if head is None and navigable(end2) and not navigable(end1):
            head = "open"
        if tail is None and navigable(end1) and not navigable(end2):
            tail = "open"
        for end, at_tail in ((end1, True), (end2, False)):
            if isinstance(end, Element):
                if end.name:
                    labels.append((end.name, at_tail, -12.0))
                if end.get("multiplicity"):
                    labels.append((str(end.get("multiplicity")), at_tail, 12.0))
    return dashed, head, tail, rel.name, labels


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
        self.dashed, self.head_marker, self.tail_marker, self.label, self.end_labels = _edge_style(canvas.project, rel)
        if view.type == "UMLNoteLinkView":
            self.dashed = True
        self.setFlags(_SELECTABLE)
        self.setZValue(0)
        self.points: list[geometry.Point] = []
        self._path = QPainterPath()
        self.refresh()

    def refresh(self) -> None:
        self.prepareGeometryChange()
        self.points = geometry.edge_polyline(self.tail.rect(), self.head.rect(), self.tail is self.head)
        self._path = _polyline_path(self.points)

    def boundingRect(self) -> QRectF:
        return self._path.boundingRect().adjusted(-80, -40, 80, 40)

    def shape(self) -> QPainterPath:
        return _stroke(self._path)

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
        self.label = f"{number}: {sequence.message_label(message)}" if message else ""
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


# ====================================================================== scene


class DiagramCanvas(QGraphicsScene):
    status = Signal(str)
    tool_finished = Signal()

    def __init__(self, editor: Editor, parent=None):
        super().__init__(parent)
        self.editor = editor
        self.tool = "select"
        self.items_by_view: dict[str, QGraphicsItem] = {}
        self._pending: tuple[QGraphicsItem, QGraphicsLineItem, QPointF] | None = None
        self._select_after: list[str] | None = None
        self._exporting = False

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
        self.blockSignals(False)
        # Start at the origin (or a little before the leftmost/topmost item) so the
        # diagram opens at the top-left corner of the view, with room to grow.
        bounds = self.itemsBoundingRect().adjusted(-40, -40, 400, 400)
        self.setSceneRect(bounds.united(QRectF(0, 0, 1600, 1000)))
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
                self._add(view, LifelineItem(self, view, bottom))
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
                kind, aggregation = EDGE_TOOLS[tool]
                _, view = uml.create_relationship(project, diagram, kind, tail, head, aggregation)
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

    def delete_selected(self) -> None:
        picked = [(getattr(i, "model_id", None), i.view_id) for i in self.selectedItems() if hasattr(i, "view_id")]
        if not picked:
            return

        def change(project: Project, diagram: Element) -> None:
            targets = []
            for model_id, view_id in picked:
                model = project.get(model_id)
                # Views without a model of their own (notes, frames) are deleted as views.
                target = model if model is not None and not uml.is_diagram(model) else project.get(view_id)
                if target is not None:
                    targets.append(target)
            uml.delete_elements(project, targets)
            if sequence.is_sequence(diagram):
                sequence.relayout(project, diagram)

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
