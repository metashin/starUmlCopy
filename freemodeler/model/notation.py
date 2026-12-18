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


def stereotype_text(project: Project, element: Element) -> str:
    """The stereotype name: a plain string or a reference to a UMLStereotype."""
    return type_text(project, element.get("stereotype"))


def _stereo_prefix(project: Project, element: Element) -> str:
    name = stereotype_text(project, element)
    return f"«{name}» " if name else ""


def format_attribute(project: Project, attr: Element, stereotype: bool = False) -> str:
    text = (_stereo_prefix(project, attr) if stereotype else "") + _vis(attr)
    text += ("/" if attr.get("isDerived") else "") + attr.name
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
    default = param.get("defaultValue")
    if default not in (None, ""):
        text += f" = {default}"
    return text


def parameters_of(op: Element) -> tuple[list[Element], Element | None]:
    """(input parameters, return parameter) of an operation."""
    params = [p for p in op.get("parameters") or [] if isinstance(p, Element)]
    inputs = [p for p in params if p.get("direction") != "return"]
    result = next((p for p in params if p.get("direction") == "return"), None)
    return inputs, result


def format_parameters(project: Project, op: Element) -> str:
    return ", ".join(_format_param(project, p) for p in parameters_of(op)[0])


def return_type(project: Project, op: Element) -> str:
    result = parameters_of(op)[1]
    return type_text(project, result.get("type")) if result is not None else ""


def format_operation(project: Project, op: Element, visibility: bool = True, stereotype: bool = False) -> str:
    text = (_stereo_prefix(project, op) if stereotype else "") + (_vis(op) if visibility else "") + op.name + "(" + format_parameters(project, op) + ")"
    type_name = return_type(project, op)
    if type_name:
        text += ": " + type_name
    return text


def format_member(project: Project, element: Element, stereotype: bool = False) -> str:
    """One-line label of an attribute, operation, parameter or enumeration literal."""
    if element.type == "UMLAttribute":
        return format_attribute(project, element, stereotype)
    if element.type == "UMLOperation":
        return format_operation(project, element, stereotype=stereotype)
    if element.type == "UMLParameter":
        if element.get("direction") == "return":
            type_name = type_text(project, element.get("type"))
            return f"return: {type_name}" if type_name else "return"
        return _format_param(project, element)
    return (_stereo_prefix(project, element) if stereotype else "") + element.name


@dataclass
class ParsedAttribute:
    name: str
    visibility: str = "public"
    type: str = ""
    multiplicity: str = ""
    default: str = ""
    derived: bool = False


@dataclass
class ParsedParam:
    name: str
    type: str = ""
    direction: str = "in"
    default: str = ""


@dataclass
class ParsedOperation:
    name: str
    visibility: str = "public"
    params: list[ParsedParam] = field(default_factory=list)
    return_type: str = ""


_ATTR = re.compile(
    r"^\s*(?P<vis>[+\-#~])?\s*(?P<derived>/)?\s*(?P<name>[^:\[=\s/][^:\[=]*?)\s*"
    r"(?::\s*(?P<type>[^\[=]+?))?\s*"
    r"(?:\[(?P<mult>[^\]]*)\])?\s*"
    r"(?:=\s*(?P<default>.*?))?\s*$"
)
_OP = re.compile(
    r"^\s*(?P<vis>[+\-#~])?\s*(?P<name>[^(\s][^(]*?)\s*\((?P<params>.*)\)\s*"
    r"(?::\s*(?P<ret>.+?))?\s*$"
)
_PARAM = re.compile(
    r"^\s*(?:(?P<dir>in|out|inout)\s+)?(?P<name>[^:=\s][^:=]*?)\s*(?::\s*(?P<type>[^=]+?))?\s*"
    r"(?:=\s*(?P<default>.*?))?\s*$"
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
                derived=bool(match["derived"]),
            )
        )
    if errors:
        raise ModelError("속성 형식을 이해할 수 없습니다 (예: +name: String[0..1] = \"\")\n" + "\n".join(errors))
    return result


def parse_parameters(text: str) -> list[ParsedParam]:
    """``a: int, out b: String`` -> parameters (raises ModelError on a bad one)."""
    params = []
    for raw in _split_params(text):
        match = _PARAM.match(raw)
        if not match:
            raise ModelError(f"파라미터 형식을 이해할 수 없습니다: '{raw.strip()}' (예: count: int, out result: String)")
        params.append(_param(match))
    return params


def _param(match: re.Match) -> ParsedParam:
    return ParsedParam(
        match["name"].strip(), (match["type"] or "").strip(), match["dir"] or "in", (match["default"] or "").strip()
    )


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
                params.append(_param(pm))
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


def parse_member(type_: str, text: str) -> ParsedAttribute | ParsedOperation | str:
    """One line typed on the diagram for an attribute, operation or literal."""
    if not text.strip():
        raise ModelError("내용이 비어 있습니다.")
    if type_ == "UMLAttribute":
        return parse_attributes(text.strip())[0]
    if type_ == "UMLOperation":
        if "(" not in text:  # "run" is accepted as "run()"
            head, sep, ret = text.partition(":")
            text = f"{head.strip()}(){sep}{ret}"
        return parse_operations(text.strip())[0]
    return text.strip()
