"""Pure geometry for drawing edges between node rectangles (x, y, width, height)."""

from __future__ import annotations

import math

Point = tuple[float, float]
Rect = tuple[float, float, float, float]

SELF_LOOP_SIZE = 30.0


def center(rect: Rect) -> Point:
    x, y, w, h = rect
    return (x + w / 2, y + h / 2)


def clip(rect: Rect, toward: Point) -> Point:
    """Where the line from the rectangle's center toward ``toward`` leaves the rectangle."""
    cx, cy = center(rect)
    dx, dy = toward[0] - cx, toward[1] - cy
    if dx == 0 and dy == 0:
        return (cx, cy)
    half_w, half_h = rect[2] / 2, rect[3] / 2
    tx = half_w / abs(dx) if dx else math.inf
    ty = half_h / abs(dy) if dy else math.inf
    t = min(tx, ty)
    return (cx + dx * t, cy + dy * t)


def edge_polyline(tail: Rect, head: Rect, self_loop: bool = False) -> list[Point]:
    if self_loop:
        x, y, w, h = tail
        s = SELF_LOOP_SIZE
        return [(x + w, y + h * 0.35), (x + w + s, y + h * 0.35), (x + w + s, y - s), (x + w * 0.65, y - s), (x + w * 0.65, y)]
    return [clip(tail, center(head)), clip(head, center(tail))]


def format_points(points: list[Point]) -> str:
    """The .mdj ``points`` string: ``x1:y1;x2:y2``."""
    return ";".join(f"{round(x)}:{round(y)}" for x, y in points)


def parse_points(text: str) -> list[Point]:
    points = []
    for pair in (text or "").split(";"):
        if ":" in pair:
            x, y = pair.split(":", 1)
            try:
                points.append((float(x), float(y)))
            except ValueError:
                continue
    return points


def point_along(points: list[Point], from_start: bool, distance: float, offset: float) -> Point:
    """A point ``distance`` along the first (or last) segment, pushed ``offset`` sideways."""
    a, b = (points[0], points[1]) if from_start else (points[-1], points[-2])
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    return (a[0] + ux * distance - uy * offset, a[1] + uy * distance + ux * offset)


def midpoint(points: list[Point]) -> Point:
    i = (len(points) - 1) // 2
    a, b = points[i], points[i + 1]
    return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
