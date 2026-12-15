"""Main window: menus, tool palette, explorer, canvas and property panel."""

from __future__ import annotations

import os
from typing import Any

import shiboken6
from PySide6.QtCore import Qt, QTimer
from PySide6.QtGui import QAction, QActionGroup, QCloseEvent, QKeySequence
from PySide6.QtWidgets import QDockWidget, QFileDialog, QLabel, QMainWindow, QMessageBox, QToolBar

from .. import __version__
from ..editor import Editor
from ..model import sequence, uml
from ..model.core import Element, ModelError
from . import layout
from .diagram import DiagramCanvas, DiagramView
from .explorer import ModelExplorer
from .properties import PropertiesPanel

MDJ_FILTER = "모델 파일 (*.mdj);;모든 파일 (*)"


class MainWindow(QMainWindow):
    def __init__(self, editor: Editor | None = None):
        super().__init__()
        self.editor = editor or Editor()
        self._refresh_pending = False
        self._syncing = False
        self._focus_id: str | None = None  # element to show after the next refresh

        self.canvas = DiagramCanvas(self.editor, self)
        self.view = DiagramView(self.canvas)
        self.setCentralWidget(self.view)

        self.explorer = ModelExplorer()
        self.properties = PropertiesPanel(self.apply_properties, self._focus)
        self._dock("모델 탐색기", self.explorer, Qt.DockWidgetArea.LeftDockWidgetArea)
        self._dock("속성", self.properties, Qt.DockWidgetArea.RightDockWidgetArea)

        self.diagram_label = QLabel()
        self.statusBar().addPermanentWidget(self.diagram_label)

        self._build_actions()
        self._build_menus()
        self.tool_bar = QToolBar("도구")
        self.tool_bar.setObjectName("tools")
        self.addToolBar(Qt.ToolBarArea.LeftToolBarArea, self.tool_bar)
        self._tool_group: QActionGroup | None = None
        self._tool_kind: str | None = None

        self.canvas.selectionChanged.connect(self._on_canvas_selection)
        self.canvas.status.connect(lambda text: self.statusBar().showMessage(text, 6000))
        self.canvas.tool_finished.connect(lambda: self.set_tool("select"))
        self.explorer.selected.connect(self._on_explorer_selected)
        self.explorer.activated.connect(self._on_explorer_activated)
        self.explorer.add_requested.connect(self.add_element)
        self.explorer.delete_requested.connect(self.delete_explorer_selection)
        self.canvas.member_added.connect(self._focus)
        self.canvas.focus_changed.connect(self._on_canvas_selection)
        self.canvas.apply_requested.connect(self.apply_properties)
        self.editor.subscribe(self.schedule_refresh)

        self.resize(1400, 860)
        self.refresh()

    # ------------------------------------------------------------ setup

    def _dock(self, title: str, widget, area: Qt.DockWidgetArea) -> None:
        dock = QDockWidget(title, self)
        dock.setObjectName(title)
        dock.setWidget(widget)
        dock.setMinimumWidth(320 if widget is self.properties else 260)
        self.addDockWidget(area, dock)

    def _action(self, text: str, slot, shortcut=None) -> QAction:
        action = QAction(text, self)
        if shortcut is not None:
            action.setShortcut(QKeySequence(shortcut))
        action.triggered.connect(slot)
        return action

    def _build_actions(self) -> None:
        keys = QKeySequence.StandardKey
        self.act_new = self._action("새 프로젝트", self.new_project, keys.New)
        self.act_open = self._action("열기…", self.open_dialog, keys.Open)
        self.act_save = self._action("저장", self.save, keys.Save)
        self.act_save_as = self._action("다른 이름으로 저장…", self.save_as, keys.SaveAs)
        self.act_png = self._action("PNG로 내보내기…", lambda: self.export("png"))
        self.act_svg = self._action("SVG로 내보내기…", lambda: self.export("svg"))
        self.act_quit = self._action("종료", self.close, keys.Quit)
        self.act_undo = self._action("실행 취소", self.editor.undo, keys.Undo)
        self.act_redo = self._action("다시 실행", self.editor.redo, keys.Redo)
        self.act_delete = self._action("삭제 (다이어그램에서 제거)", lambda: self.delete_selection(from_model=False), keys.Delete)
        self.act_delete_model = self._action("모델에서 삭제", lambda: self.delete_selection(from_model=True), "Ctrl+Delete")
        for action in (self.act_delete, self.act_delete_model):
            action.setShortcutContext(Qt.ShortcutContext.WidgetWithChildrenShortcut)
            self.view.addAction(action)
            self.explorer.addAction(action)
        self.act_select_all = self._action("모두 선택", self._select_all, keys.SelectAll)
        self.act_select_all.setShortcutContext(Qt.ShortcutContext.WidgetWithChildrenShortcut)
        self.view.addAction(self.act_select_all)
        self.act_escape = self._action("선택 도구", lambda: self.set_tool("select"), "Esc")
        self.act_escape.setShortcutContext(Qt.ShortcutContext.WidgetWithChildrenShortcut)
        self.view.addAction(self.act_escape)
        self.act_add_sequence = self._action("시퀀스 다이어그램 추가", lambda: self.add_diagram("sequence"))
        self.act_add_class = self._action("클래스 다이어그램 추가", lambda: self.add_diagram("class"))
        self.act_classes_from_sequences = self._action("시퀀스의 생명선 타입을 클래스로 만들기…", self.classes_from_sequences)
        self.act_rename = self._action("이름/멤버 바로 편집", self.edit_selected_inline, "F2")
        self.act_rename.setShortcutContext(Qt.ShortcutContext.WidgetWithChildrenShortcut)
        self.view.addAction(self.act_rename)
        self.act_zoom_in = self._action("확대", lambda: self.view.zoom(1.25), keys.ZoomIn)
        self.act_zoom_out = self._action("축소", lambda: self.view.zoom(0.8), keys.ZoomOut)
        self.act_zoom_reset = self._action("실제 크기", self.view.reset_zoom, "Ctrl+0")
        self.act_about = self._action("FreeModeler 정보", self._about)

    def _build_menus(self) -> None:
        bar = self.menuBar()
        file_menu = bar.addMenu("파일(&F)")
        for action in (self.act_new, self.act_open, self.act_save, self.act_save_as):
            file_menu.addAction(action)
        file_menu.addSeparator()
        file_menu.addAction(self.act_png)
        file_menu.addAction(self.act_svg)
        file_menu.addSeparator()
        file_menu.addAction(self.act_quit)
        edit_menu = bar.addMenu("편집(&E)")
        for action in (self.act_undo, self.act_redo):
            edit_menu.addAction(action)
        edit_menu.addSeparator()
        edit_menu.addAction(self.act_delete)
        edit_menu.addAction(self.act_delete_model)
        edit_menu.addAction(self.act_select_all)
        edit_menu.addAction(self.act_rename)
        model_menu = bar.addMenu("모델(&M)")
        model_menu.addAction(self.act_add_sequence)
        model_menu.addAction(self.act_add_class)
        model_menu.addSeparator()
        model_menu.addAction(self.act_classes_from_sequences)
        view_menu = bar.addMenu("보기(&V)")
        for action in (self.act_zoom_in, self.act_zoom_out, self.act_zoom_reset):
            view_menu.addAction(action)
        help_menu = bar.addMenu("도움말(&H)")
        help_menu.addAction(self.act_about)

    def _rebuild_tools(self) -> None:
        kind = None if self.editor.current_diagram is None else ("sequence" if self.canvas.is_sequence else "class")
        if kind == self._tool_kind:
            return
        self._tool_kind = kind
        self.tool_bar.clear()
        self._tool_group = QActionGroup(self)
        self._tool_group.setExclusive(True)
        for key, label, tip in self.canvas.tools():
            action = QAction(label, self)
            action.setCheckable(True)
            action.setToolTip(f"{label}: {tip}")
            action.setData(key)
            action.triggered.connect(lambda _checked=False, k=key: self.set_tool(k))
            self._tool_group.addAction(action)
            self.tool_bar.addAction(action)
        self.set_tool("select")

    def set_tool(self, tool: str) -> None:
        self.canvas.set_tool(tool)
        self.view.set_tool(tool)
        if self._tool_group is not None:
            for action in self._tool_group.actions():
                action.setChecked(action.data() == tool)

    # ------------------------------------------------------------ refresh

    def schedule_refresh(self) -> None:
        if not self._refresh_pending:
            self._refresh_pending = True
            QTimer.singleShot(0, self.refresh)

    def refresh(self) -> None:
        self._refresh_pending = False
        if not shiboken6.isValid(self.canvas):
            return
        self._rebuild_tools()
        hidden = self.canvas.rebuild()
        self.explorer.rebuild(self.editor.project, self.editor.current_diagram_id)
        diagram = self.editor.current_diagram
        self.diagram_label.setText(f"다이어그램: {diagram.name}" if diagram is not None else "열린 다이어그램 없음")
        if hidden:
            self.statusBar().showMessage(f"아직 그리지 못하는 뷰 {hidden}개는 화면에서 생략했습니다 (파일에는 그대로 보존됩니다).", 8000)
        self.act_undo.setEnabled(self.editor.can_undo)
        self.act_redo.setEnabled(self.editor.can_redo)
        self.setWindowTitle(f"{'*' if self.editor.dirty else ''}{self.editor.display_name} - FreeModeler")
        focus, self._focus_id = self._focus_id, None
        if focus is not None and self.editor.project.get(focus) is not None:
            self._syncing = True
            self.explorer.select_id(focus)
            self._syncing = False
            self.properties.show_element(self.editor.project, self.editor.project.get(focus))
            return
        self._show_properties(self._current_target())

    def _focus(self, element_id: str) -> None:
        """Show ``element_id`` in the explorer and property panel after the next refresh."""
        self._focus_id = element_id
        self.schedule_refresh()

    def _current_target(self) -> str | None:
        selected = self.canvas.selectedItems()
        if len(selected) == 1:
            return self.canvas.current_target_id()
        target = self.properties.target_id
        return target if target and self.editor.project.get(target) is not None and not selected else None

    def _show_properties(self, element_id: str | None) -> None:
        project = self.editor.project
        selected = self.canvas.selectedItems()
        if element_id is None and len(selected) > 1:
            self.properties.show_message(f"{len(selected)}개 선택됨")
            return
        element = project.get(element_id) if element_id else self.editor.current_diagram
        self.properties.show_element(project, element)

    # ------------------------------------------------------------ selection

    def _on_canvas_selection(self) -> None:
        # The scene emits selectionChanged while it is being destroyed with the window.
        if self._syncing or not shiboken6.isValid(self.canvas) or not shiboken6.isValid(self.explorer):
            return
        element_id = self.canvas.current_target_id()
        self._show_properties(element_id)
        self._syncing = True
        self.explorer.select_id(element_id)
        self._syncing = False

    def _on_explorer_selected(self, element_id: str) -> None:
        if self._syncing:
            return
        self._syncing = True
        self.canvas.select_model(element_id)
        self._syncing = False
        self._show_properties(element_id)

    def _on_explorer_activated(self, element_id: str) -> None:
        element = self.editor.project.get(element_id)
        if element is not None and uml.is_diagram(element):
            self.editor.open_diagram(element)

    def _select_all(self) -> None:
        for item in self.canvas.items_by_view.values():
            item.setSelected(True)

    # ------------------------------------------------------------ editing

    def apply_properties(self, element_id: str, values: dict[str, Any]) -> None:
        font = self.canvas.font()
        try:
            with self.editor.change() as project:
                element = project.get(element_id)
                if element is None:
                    raise ModelError("요소가 이미 삭제되었습니다.")
                old_owner = element.parent
                sequence.update_element(project, element, values)
                self._refit(project, element)
                if element.type in uml.MEMBERS and old_owner is not None and old_owner is not element.parent:
                    self._refit(project, old_owner)  # a member moved to another class
                if element.type == "UMLLifeline":  # new classes/operations show in class boxes
                    for classifier in project.elements(uml.CLASSIFIER_TYPES):
                        for view in uml.views_of(project, classifier):
                            if uml.is_node_view(view):
                                layout.fit_node(project, view, self.canvas.font())
        except ModelError as err:
            QMessageBox.warning(self, "적용할 수 없음", str(err))

    def _refit(self, project, element: Element) -> None:
        """Resize the views an edit can affect: the element's own views, its owner's
        box (for a member) and lifelines typed by an edited classifier."""
        font = self.canvas.font()
        if element.type == "UMLParameter" and element.parent is not None:
            element = element.parent
        shown = element.parent if element.type in uml.MEMBERS and element.parent is not None else element
        views = uml.views_of(project, shown)
        if element.type in uml.CLASSIFIER_TYPES:  # a renamed class renames ": Class" lifelines
            for lifeline in project.elements("UMLLifeline"):
                if sequence.lifeline_classifier(project, lifeline) is shown:
                    views += uml.views_of(project, lifeline)
        if element.type in uml.RELATIONSHIP_TYPES:
            for view in uml.views_of(project, element):
                for end in ("tail", "head"):
                    node = project.deref(view.get(end))
                    if isinstance(node, Element) and uml.is_node_view(node):
                        views.append(node)
        for view in views:
            if view.type == "UMLSeqLifelineView":
                layout.fit_lifeline(project, view, font)
            else:
                layout.fit_node(project, view, font)
        layout.refresh_edges(project, [v for v in views if uml.is_node_view(v)], font)
        touched = {v.parent.id for v in views if v.parent is not None}
        if element.type == "UMLOperation":  # renaming an operation renames the messages that call it
            touched |= {d.id for d in uml.diagrams(project) if sequence.is_sequence(d)}
        for diagram in uml.diagrams(project):
            if sequence.is_sequence(diagram) and diagram.id in touched:
                sequence.relayout(project, diagram)

    def add_element(self, owner_id: str, kind: str) -> None:
        """Add a model element from the explorer's "추가" menu."""
        if kind.startswith("diagram:"):
            self.explorer.select_id(owner_id)
            self.add_diagram(kind.split(":", 1)[1])
            return
        try:
            with self.editor.change() as project:
                owner = project.get(owner_id)
                if owner is None:
                    raise ModelError("요소를 찾을 수 없습니다.")
                element = uml.create_element(project, owner, kind)
                self._refit(project, element)
                new_id = element.id
        except ModelError as err:
            QMessageBox.warning(self, "추가할 수 없음", str(err))
            return
        self._focus(new_id)

    def edit_selected_inline(self) -> None:
        """F2: edit the focused member, or the name of the selected element, on the canvas."""
        from .diagram import NodeItem

        selected = self.canvas.selectedItems()
        if len(selected) != 1:
            return
        item = selected[0]
        if isinstance(item, NodeItem):
            if self.canvas.focused_member in item.refs:
                self.canvas.edit_member(self.canvas.focused_member)
            else:
                self.canvas.edit_node(item, "name", item.model_id, "name")
        elif hasattr(item, "start_edit"):
            item.start_edit()

    def classes_from_sequences(self) -> None:
        """Model menu: give every lifeline whose type is only a name a real class, and
        turn the call messages it receives into that class's operations."""
        project = self.editor.project
        names = sorted(
            {sequence.lifeline_type(project, l) for l in project.elements("UMLLifeline") if sequence.lifeline_type_is_text(project, l)}
        )
        unlinked = sum(
            1
            for m in project.elements("UMLMessage")
            if m.get("messageSort", "synchCall") in sequence.CALL_SORTS and sequence.signature_of(project, m) is None and m.name.strip()
        )
        if not names and not unlinked:
            QMessageBox.information(self, "클래스로 만들기", "클래스로 바꿀 생명선 타입이나 연결할 메시지가 없습니다.")
            return
        text = "다음 작업을 합니다.\n\n"
        if names:
            text += f"• 생명선 타입 {len(names)}개를 클래스로 만듭니다: {', '.join(names)}\n"
        text += (
            f"• 오퍼레이션에 연결되지 않은 호출 메시지 {unlinked}개를 받는 클래스의 오퍼레이션으로 만들어 연결합니다.\n"
            "  (같은 이름의 오퍼레이션이 이미 있으면 그것에 연결합니다. Return/Create/Destroy 메시지는 제외)\n"
            "• 만든 클래스를 새 클래스 다이어그램에 놓습니다.\n\n"
            "실행 취소(Ctrl+Z)로 되돌릴 수 있습니다."
        )
        if QMessageBox.question(self, "시퀀스의 생명선 타입을 클래스로 만들기", text) != QMessageBox.StandardButton.Yes:
            return
        try:
            counts, diagram_id = self.run_classes_from_sequences()
        except ModelError as err:
            QMessageBox.warning(self, "만들 수 없음", str(err))
            return
        if diagram_id:
            self.editor.open_diagram(self.editor.project.get(diagram_id))
        self.statusBar().showMessage(
            f"클래스 {counts['classes']}개, 오퍼레이션 {counts['operations']}개를 만들고 메시지 {counts['messages']}개를 연결했습니다.", 8000
        )

    def run_classes_from_sequences(self) -> tuple[dict[str, int], str | None]:
        font = self.canvas.font()
        with self.editor.change() as project:
            before = {e.id for e in project.elements(uml.CLASSIFIER_TYPES)}
            counts = sequence.classes_from_sequences(project)
            created = [e for e in project.elements(uml.CLASSIFIER_TYPES) if e.id not in before]
            diagram_id = None
            if created:
                owner = uml.namespace_of(created[0]) or project.root
                diagram = uml.add_class_diagram(owner)
                diagram_id = diagram.id
                x, y, row_height = 40, 40, 0
                for classifier in created:
                    view = uml.add_node_view(project, diagram, classifier, x, y)
                    layout.fit_node(project, view, font)
                    row_height = max(row_height, view.get("height") or 0)
                    x += (view.get("width") or 120) + 60
                    if x > 1000:
                        x, y, row_height = 40, y + row_height + 60, 0
                project.reindex()
            for view in [v for d in uml.diagrams(project) for v in d.get("ownedViews") or []]:
                model = uml.model_of(project, view)
                if model is not None and model.type in uml.CLASSIFIER_TYPES and uml.is_node_view(view):
                    layout.fit_node(project, view, font)
                elif view.type == "UMLSeqLifelineView":
                    layout.fit_lifeline(project, view, font)
            for diagram in uml.diagrams(project):
                if sequence.is_sequence(diagram):
                    sequence.relayout(project, diagram)
        return counts, diagram_id

    def delete_selection(self, from_model: bool = False) -> None:
        if self.explorer.hasFocus():
            self.delete_explorer_selection()
        else:
            self.canvas.delete_selected(from_model)

    def delete_explorer_selection(self) -> None:
        """Delete the element selected in the explorer from the model (with its views)."""
        element = self.editor.project.get(self.explorer.current_id())
        if element is None:
            return
        if element is self.editor.project.root:
            self.statusBar().showMessage("프로젝트 자체는 삭제할 수 없습니다.", 5000)
            return
        try:
            with self.editor.change() as project:
                target = project.get(element.id)
                owner = target.parent
                uml.delete_elements(project, [target])
                if owner is not None and owner.type in uml.CLASSIFIER_TYPES:
                    self._refit(project, owner)
                for diagram in uml.diagrams(project):
                    if sequence.is_sequence(diagram):
                        sequence.relayout(project, diagram)
        except ModelError as err:
            self.statusBar().showMessage(str(err), 5000)

    def add_diagram(self, kind: str) -> None:
        selected = self.editor.project.get(self.explorer.current_id())
        namespace_types = ("UMLModel", "UMLPackage", "Project")
        with self.editor.change() as project:
            owner = project.get(selected.id) if selected is not None and selected.type in namespace_types else None
            if owner is None:
                current = project.get(self.editor.current_diagram_id)
                first_model = next((e for e in project.root.walk() if e.type == "UMLModel"), project.root)
                owner = (_namespace_of(current) if current is not None else None) or first_model
            diagram = uml.add_sequence_diagram(owner) if kind == "sequence" else uml.add_class_diagram(owner)
            new_id = diagram.id
        self.editor.open_diagram(self.editor.project.get(new_id))

    # ------------------------------------------------------------ files

    def _confirm_discard(self) -> bool:
        if not self.editor.dirty:
            return True
        answer = QMessageBox.question(
            self,
            "저장하지 않은 변경",
            f"'{self.editor.display_name}'의 변경 내용을 저장할까요?",
            QMessageBox.StandardButton.Save | QMessageBox.StandardButton.Discard | QMessageBox.StandardButton.Cancel,
        )
        if answer == QMessageBox.StandardButton.Save:
            return self.save()
        return answer == QMessageBox.StandardButton.Discard

    def new_project(self) -> None:
        if self._confirm_discard():
            self.editor.new()

    def open_dialog(self) -> None:
        if not self._confirm_discard():
            return
        path, _ = QFileDialog.getOpenFileName(self, "열기", self._start_dir(), MDJ_FILTER)
        if path:
            self.open_path(path)

    def open_path(self, path: str) -> bool:
        try:
            self.editor.open(path)
        except (OSError, ModelError) as err:
            QMessageBox.critical(self, "열 수 없음", f"{path}\n\n{err}")
            return False
        return True

    def save(self) -> bool:
        if not self.editor.path:
            return self.save_as()
        return self._save_to(self.editor.path)

    def save_as(self) -> bool:
        path, _ = QFileDialog.getSaveFileName(self, "다른 이름으로 저장", self._start_dir(), MDJ_FILTER)
        if not path:
            return False
        if not os.path.splitext(path)[1]:
            path += ".mdj"
        return self._save_to(path)

    def _save_to(self, path: str) -> bool:
        try:
            self.editor.save(path)
        except OSError as err:
            QMessageBox.critical(self, "저장할 수 없음", f"{path}\n\n{err}")
            return False
        self.statusBar().showMessage(f"저장했습니다: {path}", 4000)
        return True

    def export(self, kind: str) -> None:
        diagram = self.editor.current_diagram
        base = diagram.name if diagram is not None else "diagram"
        filters = {"png": "PNG 이미지 (*.png)", "svg": "SVG 이미지 (*.svg)"}
        path, _ = QFileDialog.getSaveFileName(self, "내보내기", os.path.join(self._start_dir(), f"{base}.{kind}"), filters[kind])
        if not path:
            return
        if not path.lower().endswith("." + kind):
            path += "." + kind
        try:
            self.canvas.export_png(path) if kind == "png" else self.canvas.export_svg(path)
        except (OSError, ModelError) as err:
            QMessageBox.warning(self, "내보낼 수 없음", str(err))
            return
        self.statusBar().showMessage(f"내보냈습니다: {path}", 4000)

    def _start_dir(self) -> str:
        return os.path.dirname(self.editor.path) if self.editor.path else os.path.expanduser("~")

    def _about(self) -> None:
        QMessageBox.about(
            self,
            "FreeModeler 정보",
            f"FreeModeler {__version__}\n\n"
            "무료 오픈소스 UML 모델러 (MIT 라이선스).\n"
            ".mdj 파일을 읽고 쓸 수 있습니다.",
        )

    def closeEvent(self, event: QCloseEvent) -> None:
        if self._confirm_discard():
            event.accept()
        else:
            event.ignore()


def _namespace_of(element: Element) -> Element | None:
    """The nearest model/package above a diagram."""
    owner = element.parent
    while owner is not None and owner.type not in ("UMLModel", "UMLPackage", "Project"):
        owner = owner.parent
    return owner
