"""Generic element tree mirroring the structure of a .mdj document.

Every element keeps all of its properties, including the ones FreeModeler does
not understand yet. That is what makes opening and re-saving a file lossless:
unknown element types and properties are carried through untouched.
"""

from __future__ import annotations

import base64
import os
import time
from dataclasses import dataclass
from typing import Any, Iterable, Iterator


class ModelError(ValueError):
    """An operation on the model is not allowed (shown to the user as-is)."""


@dataclass(frozen=True)
class Ref:
    """A reference to another element by id: ``{"$ref": id}`` in a .mdj file."""

    id: str


def new_id() -> str:
    """Return a new unique element id (time-ordered prefix + random tail)."""
    millis = int(time.time() * 1000) & 0xFFFF_FFFF_FFFF
    raw = millis.to_bytes(6, "big") + os.urandom(8)
    return base64.b64encode(raw).decode("ascii")


def _owned_in(value: Any) -> Iterator["Element"]:
    """Yield the elements owned (nested) inside a property value."""
    if isinstance(value, Element):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from _owned_in(item)
    elif isinstance(value, dict):
        for item in value.values():
            yield from _owned_in(item)


class Element:
    """One object of the document: a type, an id and an ordered property map."""

    __slots__ = ("type", "id", "props", "parent")

    def __init__(self, type_: str, id_: str | None = None, props: dict[str, Any] | None = None):
        self.type = type_
        self.id = id_ or new_id()
        self.props: dict[str, Any] = {}
        self.parent: Element | None = None
        for key, value in (props or {}).items():
            self.set(key, value)

    def __repr__(self) -> str:
        return f"<{self.type} {self.name!r} {self.id}>"

    @property
    def name(self) -> str:
        value = self.props.get("name")
        return value if isinstance(value, str) else ""

    def get(self, key: str, default: Any = None) -> Any:
        return self.props.get(key, default)

    def set(self, key: str, value: Any) -> None:
        """Set a property; elements nested in the value become owned by this one."""
        for child in _owned_in(value):
            child.parent = self
        self.props[key] = value

    def append(self, key: str, child: "Element") -> "Element":
        """Append an owned element to the list property ``key``."""
        items = self.props.get(key)
        if not isinstance(items, list):
            items = []
            self.props[key] = items
        items.append(child)
        child.parent = self
        return child

    def remove_child(self, child: "Element") -> bool:
        """Detach a directly owned element. Returns False if it is not owned here."""
        for key, value in list(self.props.items()):
            if value is child:
                del self.props[key]
                child.parent = None
                return True
            if isinstance(value, list):
                for index, item in enumerate(value):
                    if item is child:
                        del value[index]
                        child.parent = None
                        return True
        return False

    def children(self) -> Iterator["Element"]:
        for value in self.props.values():
            yield from _owned_in(value)

    def walk(self) -> Iterator["Element"]:
        """This element and every element nested below it, depth first."""
        yield self
        for child in self.children():
            yield from child.walk()


class Project:
    """A loaded document: the root element plus an id index."""

    def __init__(self, root: Element):
        self.root = root
        self.index: dict[str, Element] = {}
        self.reindex()

    def reindex(self) -> None:
        """Rebuild the id index and parent pointers after structural changes."""
        self.index = {}
        self.root.parent = None
        stack = [self.root]
        while stack:
            element = stack.pop()
            self.index[element.id] = element
            for child in element.children():
                child.parent = element
                stack.append(child)

    def get(self, id_: str | None) -> Element | None:
        return self.index.get(id_) if id_ else None

    def deref(self, value: Any) -> Any:
        """Resolve a Ref to its element (None if dangling); other values pass through."""
        if isinstance(value, Ref):
            return self.index.get(value.id)
        return value

    def elements(self, types: str | Iterable[str] | None = None) -> Iterator[Element]:
        wanted = {types} if isinstance(types, str) else set(types) if types else None
        for element in self.root.walk():
            if wanted is None or element.type in wanted:
                yield element
