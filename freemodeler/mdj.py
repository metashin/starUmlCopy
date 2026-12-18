""".mdj file reading and writing.

A .mdj file is JSON. Objects with a ``_type`` key are elements, objects of the
form ``{"$ref": id}`` are references, and ``_parent`` is a reference to the
owning element (derived from nesting, so it is recomputed on save).

The writer emits keys in the order ``_type``, ``_id``, ``_parent``, then the
element's properties in their original order, indented with tabs, so that a
file saved without changes comes out the same as it went in.
"""

from __future__ import annotations

import json
import os
import tempfile
from typing import Any

from .model.core import Element, ModelError, Project, Ref

_RESERVED = ("_type", "_id", "_parent")


def _from_json(value: Any) -> Any:
    if isinstance(value, dict):
        if "_type" in value:
            element = Element(str(value["_type"]), value.get("_id"))
            for key, item in value.items():
                if key not in _RESERVED:
                    element.set(key, _from_json(item))
            return element
        if len(value) == 1 and "$ref" in value:
            return Ref(value["$ref"])
        return {key: _from_json(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_from_json(item) for item in value]
    return value


def _to_json(value: Any) -> Any:
    if isinstance(value, Element):
        out: dict[str, Any] = {"_type": value.type, "_id": value.id}
        if value.parent is not None:
            out["_parent"] = {"$ref": value.parent.id}
        for key, item in value.props.items():
            out[key] = _to_json(item)
        return out
    if isinstance(value, Ref):
        return {"$ref": value.id}
    if isinstance(value, list):
        return [_to_json(item) for item in value]
    if isinstance(value, dict):
        return {key: _to_json(item) for key, item in value.items()}
    return value


def loads(text: str) -> Project:
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ModelError(f".mdj 파일을 읽을 수 없습니다 (JSON 오류: {exc}).") from exc
    root = _from_json(data)
    if not isinstance(root, Element):
        raise ModelError(".mdj 파일의 최상위 객체에 _type이 없습니다.")
    return Project(root)


def dumps(project: Project) -> str:
    return json.dumps(_to_json(project.root), indent="\t", ensure_ascii=False)


def load(path: str | os.PathLike[str]) -> Project:
    with open(path, encoding="utf-8-sig") as handle:
        return loads(handle.read())


def save(project: Project, path: str | os.PathLike[str]) -> None:
    """Write atomically: a failed save never leaves a half-written file behind."""
    text = dumps(project)
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(prefix=".freemodeler-", suffix=".mdj", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
