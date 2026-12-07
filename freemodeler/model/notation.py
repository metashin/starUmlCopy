"""Text notation for attributes and operations, as typed in the property panel.

Attribute:  ``+name: Type[0..*] = default``
Operation:  ``+name(a: int, out b: String): ReturnType``
Visibility symbols: ``+`` public, ``-`` private, ``#`` protected, ``~`` package.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .core import Element, ModelError, Project, Ref

VIS_SYMBOL = {"public": "+", "protected": "#", "private": "-", "package": "~"}
SYMBOL_VIS = {symbol: vis for vis, symbol in VIS_SYMBOL.items()}


def short_type(type_: str) -> str:
    """'UMLClassView' -> 'Class'."""
    name = type_[3:] if type_.startswith("UML") else type_
    return name[:-4] if name.endswith("View") and len(name) > 4 else name


def type_text(project: Project, value) -> str:
    if isinstance(value, Ref):
        target = project.get(value.id)
        return target.name if target is not None else ""
    if isinstance(value, Element):
        return value.name
    return value if isinstance(value, str) else ""


def _vis(element: Element) -> str:
    return VIS_SYMBOL.get(element.get("visibility", "public"), "+")


def format_attribute(project: Project, attr: Element) -> str:
    text = _vis(attr) + attr.name
    type_name = type_text(project, attr.get("type"))
    if type_name:
        text += ": " + type_name
    multiplicity = attr.get("multiplicity")
    if multiplicity:
        text += f"[{multiplicity}]"
    default = attr.get("defaultValue")
    if default not in (None, ""):
        text += f" = {default}"
    return text


def _format_param(project: Project, param: Element) -> str:
    direction = param.get("direction", "in")
    text = f"{direction} " if direction in ("out", "inout") else ""
    text += param.name
    type_name = type_text(project, param.get("type"))
    if type_name:
        text += ": " + type_name
    return text


def format_operation(project: Project, op: Element) -> str:
    params = [p for p in op.get("parameters") or [] if isinstance(p, Element)]
    inputs = [p for p in params if p.get("direction") != "return"]
    result = next((p for p in params if p.get("direction") == "return"), None)
    text = _vis(op) + op.name + "(" + ", ".join(_format_param(project, p) for p in inputs) + ")"
    if result is not None:
        type_name = type_text(project, result.get("type"))
        if type_name:
            text += ": " + type_name
    return text


@dataclass
class ParsedAttribute:
    name: str
    visibility: str = "public"
    type: str = ""
    multiplicity: str = ""
    default: str = ""


@dataclass
class ParsedParam:
    name: str
    type: str = ""
    direction: str = "in"


@dataclass
class ParsedOperation:
    name: str
    visibility: str = "public"
    params: list[ParsedParam] = field(default_factory=list)
    return_type: str = ""


_ATTR = re.compile(
    r"^\s*(?P<vis>[+\-#~])?\s*(?P<name>[^:\[=\s][^:\[=]*?)\s*"
    r"(?::\s*(?P<type>[^\[=]+?))?\s*"
    r"(?:\[(?P<mult>[^\]]*)\])?\s*"
    r"(?:=\s*(?P<default>.*?))?\s*$"
)
_OP = re.compile(
    r"^\s*(?P<vis>[+\-#~])?\s*(?P<name>[^(\s][^(]*?)\s*\((?P<params>.*)\)\s*"
    r"(?::\s*(?P<ret>.+?))?\s*$"
)
_PARAM = re.compile(
    r"^\s*(?:(?P<dir>in|out|inout)\s+)?(?P<name>[^:\s][^:]*?)\s*(?::\s*(?P<type>.+?))?\s*$"
)


def _split_params(text: str) -> list[str]:
    """Split on commas that are not inside <...>, (...) or [...] (e.g. Map<K, V>)."""
    parts, depth, current = [], 0, []
    for char in text:
        if char in "<([":
            depth += 1
        elif char in ">)]":
            depth -= 1
        if char == "," and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(char)
    parts.append("".join(current))
    return [p for p in parts if p.strip()]


def _lines(text: str) -> list[tuple[int, str]]:
    return [(n, line) for n, line in enumerate(text.splitlines(), 1) if line.strip()]


def parse_attributes(text: str) -> list[ParsedAttribute]:
    result, errors = [], []
    for number, line in _lines(text):
        match = _ATTR.match(line)
        if not match:
            errors.append(f"{number}번째 줄: '{line.strip()}'")
            continue
        result.append(
            ParsedAttribute(
                name=match["name"].strip(),
                visibility=SYMBOL_VIS.get(match["vis"] or "+", "public"),
                type=(match["type"] or "").strip(),
                multiplicity=(match["mult"] or "").strip(),
                default=(match["default"] or "").strip(),
            )
        )
    if errors:
        raise ModelError("속성 형식을 이해할 수 없습니다 (예: +name: String[0..1] = \"\")\n" + "\n".join(errors))
    return result


def parse_operations(text: str) -> list[ParsedOperation]:
    result, errors = [], []
    for number, line in _lines(text):
        match = _OP.match(line)
        params: list[ParsedParam] = []
        if match:
            for raw in _split_params(match["params"]):
                pm = _PARAM.match(raw)
                if not pm:
                    match = None
                    break
                params.append(ParsedParam(pm["name"].strip(), (pm["type"] or "").strip(), pm["dir"] or "in"))
        if not match:
            errors.append(f"{number}번째 줄: '{line.strip()}'")
            continue
        result.append(
            ParsedOperation(
                name=match["name"].strip(),
                visibility=SYMBOL_VIS.get(match["vis"] or "+", "public"),
                params=params,
                return_type=(match["ret"] or "").strip(),
            )
        )
    if errors:
        raise ModelError("오퍼레이션 형식을 이해할 수 없습니다 (예: +run(count: int): void)\n" + "\n".join(errors))
    return result
