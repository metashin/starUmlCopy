"""Model explorer: the element tree of the project."""

from __future__ import annotations

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import QAbstractItemView, QTreeWidget, QTreeWidgetItem

from ..model import notation, uml
from ..model.core import Element, Project

_HIDDEN = ("UMLAssociationEnd", "UMLParameter", "UMLInteractionOperand")


def _visible(element: Element) -> bool:
    return not element.type.endswith("View") and element.type not in _HIDDEN


class ModelExplorer(QTreeWidget):
    selected = Signal(str)
    activated = Signal(str)

    def __init__(self):
        super().__init__()
        self.setHeaderLabels(["이름", "종류"])
        self.setColumnWidth(0, 200)
        self.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self._items: dict[str, QTreeWidgetItem] = {}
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

    def rebuild(self, project: Project, current_diagram_id: str | None) -> None:
        first = not self._items
        expanded = {element_id for element_id, item in self._items.items() if item.isExpanded()}
        selected = self.current_id()
        self._building = True
        self.clear()
        self._items = {}
        root = self._add(None, project.root, current_diagram_id)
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

    def _add(self, parent: QTreeWidgetItem | None, element: Element, current_diagram_id: str | None) -> QTreeWidgetItem:
        label = element.name or f"({notation.short_type(element.type)})"
        item = QTreeWidgetItem([label, notation.short_type(element.type)])
        item.setData(0, Qt.ItemDataRole.UserRole, element.id)
        item.setToolTip(0, element.type)
        if element.id == current_diagram_id:
            font = item.font(0)
            font.setBold(True)
            item.setFont(0, font)
        if uml.is_diagram(element):
            item.setToolTip(0, f"{element.type} — 두 번 눌러 열기")
        self._items[element.id] = item
        for child in element.children():
            if _visible(child):
                item.addChild(self._add(item, child, current_diagram_id))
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
