"""Model explorer: the element tree of the project.

Right-click adds elements through an "Add" menu; classifiers can be
dragged onto a diagram.
"""

from __future__ import annotations

from PySide6.QtCore import QMimeData, Qt, Signal
from PySide6.QtWidgets import QAbstractItemView, QMenu, QTreeWidget, QTreeWidgetItem

from ..model import notation, sequence, uml
from ..model.core import Element, Project

_HIDDEN = ("UMLAssociationEnd", "UMLInteractionOperand")
MIME_ELEMENT = "application/x-freemodeler-element-id"

# What the "추가" menu offers for each kind of selected element.
_NAMESPACE_ADD = [
    ("UMLPackage", "패키지"),
    ("UMLClass", "클래스"),
    ("UMLInterface", "인터페이스"),
    ("UMLEnumeration", "열거형"),
    ("UMLDataType", "데이터 타입"),
    ("UMLSignal", "시그널"),
    (None, None),
    ("diagram:class", "클래스 다이어그램"),
    ("diagram:sequence", "시퀀스 다이어그램"),
]
_CLASSIFIER_ADD = [("UMLAttribute", "속성"), ("UMLOperation", "오퍼레이션")]
_ENUMERATION_ADD = [("UMLEnumerationLiteral", "리터럴"), *_CLASSIFIER_ADD]


def _visible(element: Element) -> bool:
    return not element.type.endswith("View") and element.type not in _HIDDEN


def add_choices(element: Element) -> list[tuple[str | None, str | None]]:
    if element.type == "UMLOperation":
        return [("UMLParameter", "파라미터")]
    if element.type in uml.NAMESPACE_TYPES:
        return _NAMESPACE_ADD
    if element.type == "Project":
        return [("UMLPackage", "패키지")]
    if element.type == "UMLEnumeration":
        return _ENUMERATION_ADD
    if element.type in uml.CLASSIFIER_TYPES:
        return _CLASSIFIER_ADD
    return []


_REL_NAMES = {
    "UMLAssociation": "연관",
    "UMLGeneralization": "일반화",
    "UMLDependency": "의존",
    "UMLInterfaceRealization": "실체화",
}


def _relationship_label(project: Project, rel: Element) -> str:
    """'(일반화) → Animal' style label for a relationship in the tree."""
    if rel.type == "UMLAssociation":
        ends = [rel.get("end1"), rel.get("end2")]
        names = [project.deref(e.get("reference")) if isinstance(e, Element) else None for e in ends]
        target = names[1].name if isinstance(names[1], Element) else "?"
        kind = {"shared": "집합", "composite": "합성"}.get(ends[0].get("aggregation") if isinstance(ends[0], Element) else "", "연관")
    else:
        target_element = project.deref(rel.get("target"))
        target = target_element.name if isinstance(target_element, Element) else "?"
        kind = _REL_NAMES.get(rel.type, "")
    return f"{rel.name} ({kind} → {target})" if rel.name else f"({kind} → {target})"


class ModelExplorer(QTreeWidget):
    selected = Signal(str)
    activated = Signal(str)
    add_requested = Signal(str, str)  # owner id, element type (or "diagram:<kind>")
    delete_requested = Signal()

    def __init__(self):
        super().__init__()
        self.setHeaderLabels(["이름", "종류"])
        self.setColumnWidth(0, 220)
        self.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.setDragEnabled(True)
        self.setDragDropMode(QAbstractItemView.DragDropMode.DragOnly)
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.DefaultContextMenu)
        self._items: dict[str, QTreeWidgetItem] = {}
        self._project: Project | None = None
        self._building = False
        self.itemSelectionChanged.connect(self._emit_selected)
        self.itemDoubleClicked.connect(lambda item, _col: self.activated.emit(item.data(0, Qt.ItemDataRole.UserRole)))

    def current_id(self) -> str | None:
        item = self.currentItem()
        return item.data(0, Qt.ItemDataRole.UserRole) if item is not None and item.isSelected() else None

    def _emit_selected(self) -> None:
        if not self._building:
            element_id = self.current_id()
            if element_id:
                self.selected.emit(element_id)

    # ------------------------------------------------------------ drag

    def mimeTypes(self) -> list[str]:
        return [MIME_ELEMENT]

    def mimeData(self, items) -> QMimeData:
        data = QMimeData()
        if items:
            data.setData(MIME_ELEMENT, str(items[0].data(0, Qt.ItemDataRole.UserRole)).encode("utf-8"))
        return data

    # ------------------------------------------------------------ menu

    def contextMenuEvent(self, event) -> None:
        item = self.itemAt(event.pos())
        if item is None or self._project is None:
            return
        self.setCurrentItem(item)
        element = self._project.get(item.data(0, Qt.ItemDataRole.UserRole))
        if element is None:
            return
        menu = QMenu(self)
        choices = add_choices(element)
        if choices:
            add_menu = menu.addMenu("추가")
            for type_, label in choices:
                if type_ is None:
                    add_menu.addSeparator()
                else:
                    add_menu.addAction(label, lambda t=type_, i=element.id: self.add_requested.emit(i, t))
        if element is not self._project.root:
            menu.addSeparator()
            menu.addAction("모델에서 삭제\tDelete", self.delete_requested.emit)
        if not menu.isEmpty():
            menu.exec(event.globalPos())

    # ------------------------------------------------------------ building

    def rebuild(self, project: Project, current_diagram_id: str | None) -> None:
        first = not self._items
        expanded = {element_id for element_id, item in self._items.items() if item.isExpanded()}
        selected = self.current_id()
        self._project = project
        self._building = True
        self.clear()
        self._items = {}
        root = self._add(project, project.root, current_diagram_id)
        self.addTopLevelItem(root)
        if first:
            self.expandAll()
        else:
            for element_id in expanded:
                if element_id in self._items:
                    self._items[element_id].setExpanded(True)
        if selected in self._items:
            self.setCurrentItem(self._items[selected])
        self._building = False

    def _add(self, project: Project, element: Element, current_diagram_id: str | None) -> QTreeWidgetItem:
        owner = element.parent
        if element.type in uml.MEMBERS and owner is not None and owner.type in uml.CLASSIFIER_TYPES:
            label = notation.format_member(project, element)
        elif element.type == "UMLParameter":
            label = notation.format_member(project, element)
        elif element.type in uml.RELATIONSHIP_TYPES:
            label = _relationship_label(project, element)
        elif element.type == "UMLLifeline":
            label = sequence.lifeline_label(project, element)
        elif element.type == "UMLAttribute":  # a lifeline's role in a collaboration
            type_name = notation.type_text(project, element.get("type"))
            label = f"{element.name}: {type_name}" if type_name else element.name
        else:
            label = element.name
        label = label or f"({notation.short_type(element.type)})"
        item = QTreeWidgetItem([label, notation.short_type(element.type)])
        item.setData(0, Qt.ItemDataRole.UserRole, element.id)
        item.setToolTip(0, element.type)
        drag = Qt.ItemFlag.ItemIsDragEnabled
        if element.type in uml.CLASSIFIER_TYPES:
            item.setFlags(item.flags() | drag)
            item.setToolTip(0, f"{element.type} — 다이어그램으로 끌어 놓을 수 있습니다")
        else:
            item.setFlags(item.flags() & ~drag)
        if element.id == current_diagram_id:
            font = item.font(0)
            font.setBold(True)
            item.setFont(0, font)
        if uml.is_diagram(element):
            item.setToolTip(0, f"{element.type} — 두 번 눌러 열기")
        self._items[element.id] = item
        for child in element.children():
            if _visible(child):
                item.addChild(self._add(project, child, current_diagram_id))
        return item

    def select_id(self, element_id: str | None) -> None:
        self._building = True
        item = self._items.get(element_id) if element_id else None
        if item is not None:
            self.setCurrentItem(item)
            self.scrollToItem(item)
        else:
            self.clearSelection()
        self._building = False
