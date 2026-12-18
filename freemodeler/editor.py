"""Editor state independent of any GUI: the open project, its file, undo/redo."""

from __future__ import annotations

import os
from contextlib import contextmanager
from typing import Callable, Iterator

from . import mdj
from .model import uml
from .model.core import Element, Project

Listener = Callable[[], None]


class Editor:
    MAX_UNDO = 200

    def __init__(self, project: Project | None = None):
        self.project = project or uml.new_project()
        self.path: str | None = None
        self.dirty = False
        self.current_diagram_id: str | None = None
        self._undo: list[str] = []
        self._redo: list[str] = []
        self._listeners: list[Listener] = []
        self._ensure_diagram()

    # ------------------------------------------------------------ listeners

    def subscribe(self, listener: Listener) -> None:
        self._listeners.append(listener)

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    # ------------------------------------------------------------ diagrams

    @property
    def current_diagram(self) -> Element | None:
        return self.project.get(self.current_diagram_id)

    def open_diagram(self, diagram: Element) -> None:
        self.current_diagram_id = diagram.id
        self._notify()

    def _ensure_diagram(self) -> None:
        if self.current_diagram is not None:
            return
        found = uml.diagrams(self.project)
        default = next((d for d in found if d.get("defaultDiagram")), found[0] if found else None)
        self.current_diagram_id = default.id if default else None

    # ------------------------------------------------------------ changes

    @contextmanager
    def change(self) -> Iterator[Project]:
        """Group model edits into one undoable step.

        If the body raises, the project is restored to its state before the change.
        A change that ends up modifying nothing does not create an undo step.
        """
        before = mdj.dumps(self.project)
        try:
            yield self.project
        except BaseException:
            self.project = mdj.loads(before)
            self._ensure_diagram()
            self._notify()
            raise
        self.project.reindex()
        if mdj.dumps(self.project) == before:
            return
        self._undo.append(before)
        del self._undo[: -self.MAX_UNDO]
        self._redo.clear()
        self.dirty = True
        self._ensure_diagram()
        self._notify()

    @property
    def can_undo(self) -> bool:
        return bool(self._undo)

    @property
    def can_redo(self) -> bool:
        return bool(self._redo)

    def undo(self) -> None:
        if self._undo:
            self._redo.append(mdj.dumps(self.project))
            self._restore(self._undo.pop())

    def redo(self) -> None:
        if self._redo:
            self._undo.append(mdj.dumps(self.project))
            self._restore(self._redo.pop())

    def _restore(self, snapshot: str) -> None:
        self.project = mdj.loads(snapshot)
        self.dirty = True
        self._ensure_diagram()
        self._notify()

    # ------------------------------------------------------------ files

    def _reset(self, project: Project, path: str | None) -> None:
        self.project = project
        self.path = path
        self.dirty = False
        self._undo.clear()
        self._redo.clear()
        self.current_diagram_id = None
        self._ensure_diagram()
        self._notify()

    def new(self) -> None:
        self._reset(uml.new_project(), None)

    def open(self, path: str) -> None:
        self._reset(mdj.load(path), os.path.abspath(path))

    def save(self, path: str | None = None) -> None:
        target = path or self.path
        if not target:
            raise ValueError("저장할 파일 경로가 없습니다.")
        mdj.save(self.project, target)
        self.path = os.path.abspath(target)
        self.dirty = False
        self._notify()

    @property
    def display_name(self) -> str:
        return os.path.basename(self.path) if self.path else "제목 없음"
