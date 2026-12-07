"""Property editor for the selected element."""

from __future__ import annotations

from typing import Any, Callable

from PySide6.QtGui import QFont, QKeySequence, QShortcut
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFormLayout,
    QLabel,
    QLineEdit,
    QPlainTextEdit,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from ..model import notation, sequence, uml
from ..model.core import Element, Project

ApplyCallback = Callable[[str, dict[str, Any]], None]

AGGREGATION_LABELS = {"none": "없음", "shared": "집합 (◇)", "composite": "합성 (◆)"}


def _text_box(text: str, placeholder: str = "", lines: int = 4) -> QPlainTextEdit:
    box = QPlainTextEdit(text)
    box.setPlaceholderText(placeholder)
    box.setTabChangesFocus(True)
    box.setFixedHeight(int(box.fontMetrics().lineSpacing() * lines + 12))
    return box


def _combo(options: dict[str, str], current: str) -> QComboBox:
    combo = QComboBox()
    for value, label in options.items():
        combo.addItem(label, value)
    index = combo.findData(current)
    combo.setCurrentIndex(index if index >= 0 else 0)
    return combo


class PropertiesPanel(QWidget):
    def __init__(self, on_apply: ApplyCallback):
        super().__init__()
        self._on_apply = on_apply
        self._target_id: str | None = None
        self._readers: dict[str, Callable[[], Any]] = {}

        outer = QVBoxLayout(self)
        self._title = QLabel()
        font = QFont(self._title.font())
        font.setBold(True)
        self._title.setFont(font)
        self._title.setWordWrap(True)
        outer.addWidget(self._title)
        self._form_host = QWidget()
        self._form = QFormLayout(self._form_host)
        self._form.setContentsMargins(0, 0, 0, 0)
        outer.addWidget(self._form_host)
        self._apply = QPushButton("적용 (Ctrl+Enter)")
        self._apply.clicked.connect(self.apply)
        outer.addWidget(self._apply)
        outer.addStretch(1)
        QShortcut(QKeySequence("Ctrl+Return"), self, activated=self.apply)
        QShortcut(QKeySequence("Ctrl+Enter"), self, activated=self.apply)

    @property
    def target_id(self) -> str | None:
        return self._target_id

    # ------------------------------------------------------------ building

    def _add(self, key: str, label: str, widget: QWidget, reader: Callable[[], Any]) -> None:
        self._form.addRow(label, widget)
        self._readers[key] = reader

    def _line(self, key: str, label: str, value: str, placeholder: str = "") -> None:
        edit = QLineEdit(value)
        edit.setPlaceholderText(placeholder)
        edit.returnPressed.connect(self.apply)
        self._add(key, label, edit, edit.text)

    def _text(self, key: str, label: str, value: str, placeholder: str = "", lines: int = 4) -> None:
        box = _text_box(value, placeholder, lines)
        self._add(key, label, box, box.toPlainText)

    def _choice(self, key: str, label: str, options: dict[str, str], current: str) -> None:
        combo = _combo(options, current)
        self._add(key, label, combo, combo.currentData)

    def show_message(self, text: str) -> None:
        self.show_element(None, None, text)

    def show_element(self, project: Project | None, element: Element | None, empty_text: str = "선택된 요소 없음") -> None:
        while self._form.rowCount():
            self._form.removeRow(0)
        self._readers = {}
        self._target_id = element.id if element is not None else None
        if project is None or element is None:
            self._title.setText(empty_text)
            self._apply.hide()
            return
        self._apply.show()
        self._title.setText(f"{notation.short_type(element.type)}" + (f": {element.name}" if element.name else ""))
        type_ = element.type

        if type_ == "UMLNoteView":
            self._text("text", "내용", element.get("text") or "", lines=6)
            return
        if type_.endswith("View"):
            self._title.setText(f"{notation.short_type(type_)} (편집할 속성 없음)")
            self._apply.hide()
            return

        self._line("name", "이름", element.name)
        if type_ == "UMLLifeline":
            self._line("lifelineType", "타입", sequence.lifeline_type(project, element), "예: OrderService")
        elif type_ == "UMLMessage":
            self._choice("messageSort", "종류", sequence.MESSAGE_SORTS, element.get("messageSort", "synchCall"))
            self._line("arguments", "인자", element.get("arguments") or "", "예: id, count")
            self._line("assignmentTarget", "결과 대입", element.get("assignmentTarget") or "", "예: order")
        elif type_ == "UMLCombinedFragment":
            operators = {op: op for op in sequence.OPERATORS}
            self._choice("interactionOperator", "연산자", operators, element.get("interactionOperator", "alt"))
            guards = "\n".join(str(o.get("guard") or "") for o in element.get("operands") or [] if isinstance(o, Element))
            self._text("guards", "조건 (한 줄 = 피연산자 하나)", guards, "예:\nx > 0\nelse")
        elif type_ in uml.NODE_VIEW:
            if type_ == "UMLClass":
                check = QCheckBox("추상 클래스")
                check.setChecked(bool(element.get("isAbstract")))
                self._add("isAbstract", "", check, check.isChecked)
            attributes = "\n".join(
                notation.format_attribute(project, a) for a in element.get("attributes") or [] if isinstance(a, Element)
            )
            operations = "\n".join(
                notation.format_operation(project, o) for o in element.get("operations") or [] if isinstance(o, Element)
            )
            self._text("attributes", "속성", attributes, "+name: String[0..1] = \"\"", lines=5)
            self._text("operations", "오퍼레이션", operations, "+run(count: int): void", lines=5)
        elif type_ == "UMLAssociation":
            for key, title in (("end1", "시작 끝"), ("end2", "대상 끝")):
                end = element.get(key)
                if not isinstance(end, Element):
                    continue
                name_edit = QLineEdit(end.name)
                multiplicity = QLineEdit(str(end.get("multiplicity") or ""))
                multiplicity.setPlaceholderText("예: 0..*")
                aggregation = _combo(AGGREGATION_LABELS, end.get("aggregation", "none"))
                self._form.addRow(f"{title} 역할", name_edit)
                self._form.addRow(f"{title} 다중성", multiplicity)
                self._form.addRow(f"{title} 집합", aggregation)
                self._readers[key] = (
                    lambda n=name_edit, m=multiplicity, a=aggregation: {
                        "name": n.text(),
                        "multiplicity": m.text(),
                        "aggregation": a.currentData(),
                    }
                )
        self._text("documentation", "설명", element.get("documentation") or "", lines=3)

    # ------------------------------------------------------------ applying

    def apply(self) -> None:
        if self._target_id is None or not self._readers:
            return
        self._on_apply(self._target_id, {key: read() for key, read in self._readers.items()})
