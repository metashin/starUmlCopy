"""Text layout of diagram nodes (needs Qt fonts, but no widgets)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from PySide6.QtGui import QFont, QFontMetricsF

from .. import geometry
from ..model import notation, sequence, uml
from ..model.core import Element, Project

PAD_X = 8.0
PAD_Y = 4.0
MIN_WIDTH = 120.0
EMPTY_SECTION = 10.0


@dataclass
class Line:
    text: str
    bold: bool = False
    italic: bool = False
    underline: bool = False
    center: bool = False


@dataclass
class NodeLayout:
    kind: str  # "classifier", "note", "frame" or "other"
    sections: list[list[Line]]
    heights: list[float] = field(default_factory=list)
    width: float = 0.0
    height: float = 0.0
    line_height: float = 0.0


def line_font(base: QFont, line: Line) -> QFont:
    font = QFont(base)
    font.setBold(line.bold)
    font.setItalic(line.italic)
    font.setUnderline(line.underline)
    return font


def text_width(font: QFont, text: str) -> float:
    return QFontMetricsF(font).horizontalAdvance(text)


def _num(value) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0.0


def _sections(project: Project, view: Element) -> tuple[str, list[list[Line]]]:
    if view.type == "UMLNoteView":
        text = view.get("text") or ""
        return "note", [[Line(t) for t in text.splitlines()] or [Line("")]]
    model = uml.model_of(project, view)
    if view.type == "UMLFrameView":
        prefix = "sd" if model is not None and model.type == "UMLSequenceDiagram" else "diagram"
        return "frame", [[Line(f"{prefix} {model.name if model else ''}", bold=True)]]
    if model is not None and model.type in uml.NODE_VIEW:
        header = []
        if model.type == "UMLInterface":
            header.append(Line("«interface»", center=True))
        stereotype = model.get("stereotype")
        if isinstance(stereotype, str) and stereotype:
            header.append(Line(f"«{stereotype}»", center=True))
        header.append(Line(model.name, bold=True, italic=bool(model.get("isAbstract")), center=True))
        attributes = [
            Line(notation.format_attribute(project, a), underline=bool(a.get("isStatic")))
            for a in model.get("attributes") or []
            if isinstance(a, Element)
        ]
        operations = [
            Line(
                notation.format_operation(project, o),
                underline=bool(o.get("isStatic")),
                italic=bool(o.get("isAbstract")),
            )
            for o in model.get("operations") or []
            if isinstance(o, Element)
        ]
        return "classifier", [header, attributes, operations]
    title = [Line(f"«{notation.short_type(model.type if model else view.type)}»", center=True)]
    if model is not None and model.name:
        title.append(Line(model.name, bold=True, center=True))
    return "other", [title]


def compute(project: Project, view: Element, font: QFont, fit: bool = False) -> NodeLayout:
    """Lay out a node. Stored sizes are minimums; ``fit`` shrinks the height to the content."""
    kind, sections = _sections(project, view)
    line_height = QFontMetricsF(font).height()
    width = MIN_WIDTH
    heights = []
    for section in sections:
        heights.append(len(section) * line_height + 2 * PAD_Y if section else EMPTY_SECTION)
        for line in section:
            width = max(width, text_width(line_font(font, line), line.text) + 2 * PAD_X)
    content_height = sum(heights)
    width = max(width, _num(view.get("width")))
    height = content_height if fit else max(content_height, _num(view.get("height")))
    width, height = math.ceil(width), math.ceil(height)
    heights[-1] += height - content_height
    return NodeLayout(kind, sections, heights, width, height, line_height)


def fit_node(project: Project, view: Element, font: QFont) -> None:
    """Store the content-based size of a class/interface view."""
    node = compute(project, view, font, fit=True)
    if node.kind == "classifier":
        view.set("width", node.width)
        view.set("height", node.height)


def node_rect(project: Project, view: Element, font: QFont) -> geometry.Rect:
    node = compute(project, view, font)
    return (_num(view.get("left")), _num(view.get("top")), node.width, node.height)


def refresh_edges(project: Project, views: list[Element], font: QFont) -> None:
    """Recompute the stored points of class-diagram edges attached to ``views``."""
    for view in views:
        for edge in uml.edges_attached(project, view):
            tail, head = project.deref(edge.get("tail")), project.deref(edge.get("head"))
            if isinstance(tail, Element) and isinstance(head, Element):
                points = geometry.edge_polyline(
                    node_rect(project, tail, font), node_rect(project, head, font), tail is head
                )
                edge.set("points", geometry.format_points(points))


def fit_lifeline(project: Project, view: Element, font: QFont) -> None:
    """Widen (or narrow) a lifeline header to its label, keeping it centered."""
    lifeline = uml.model_of(project, view)
    if lifeline is None:
        return
    bold = QFont(font)
    bold.setBold(True)
    width = max(sequence.LIFELINE_WIDTH, math.ceil(text_width(bold, sequence.lifeline_label(project, lifeline)) + 2 * PAD_X + 4))
    center = sequence.center_x(view)
    view.set("width", width)
    view.set("left", round(center - width / 2))
