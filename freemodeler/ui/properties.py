"""Property editor for the selected element."""

from __future__ import annotations

from typing import Any, Callable

from PySide6.QtGui import QFont, QKeySequence, QShortcut
from PySide6.QtWidgets import (
    QAbstractItemView,
    QCheckBox,
    QComboBox,
    QFormLayout,
    QGridLayout,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QPlainTextEdit,
    QPushButton,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from ..model import notation, sequence, uml
from ..model.core import Element, Project

ApplyCallback = Callable[[str, dict[str, Any]], None]
FocusCallback = Callable[[str], None]

AGGREGATION_LABELS = {"none": "없음", "shared": "집합 (◇)", "composite": "합성 (◆)"}
NAVIGABILITY_LABELS = {"unspecified": "지정 안 함", "navigable": "탐색 가능 (→)", "nonnavigable": "탐색 불가 (×)"}
CONCURRENCY_LABELS = {"sequential": "sequential", "guarded": "guarded", "concurrent": "concurrent"}
DIRECTION_LABELS = {"in": "in", "inout": "inout", "out": "out", "return": "return"}
RELATION_TITLES = {
    "UMLAssociation": "연관",
    "UMLGeneralization": "일반화",
    "UMLDependency": "의존",
    "UMLInterfaceRealization": "인터페이스 실체화",
}
VISIBILITY_LABELS = {"public": "+ public", "protected": "# protected", "private": "- private", "package": "~ package"}
COMMON_TYPES = ["int", "long", "float", "double", "boolean", "char", "byte", "String", "void"]
MEMBER_TITLES = {"UMLAttribute": "속성", "UMLOperation": "오퍼레이션", "UMLEnumerationLiteral": "리터럴", "UMLParameter": "파라미터"}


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


def _type_choices(project: Project, *extra: str) -> list[str]:
    names = uml.classifier_names(project)
    return [*names, *[t for t in COMMON_TYPES if t not in names], *[e for e in extra if e]]


def operation_choices(project: Project, message: Element) -> tuple[dict[str, str], str | None]:
    """Options for a message's operation box ({value: label}) and a hint when there are none."""
    classifier = sequence.receiver_classifier(project, message)
    options = {"": "(없음)"}
    for op, owner in sequence.available_operations(project, message):
        label = notation.format_operation(project, op, visibility=False)
        if owner is not classifier:
            label += f"   ← {owner.name}"
        options[op.id] = label
    current = sequence.signature_of(project, message)
    if current is not None and current.id not in options:
        owner = current.parent.name if current.parent is not None else "?"
        options[current.id] = f"{notation.format_operation(project, current, visibility=False)}   ({owner})"
    if classifier is None:
        return options, "받는 생명선에 타입(클래스)을 지정하면 그 클래스의 오퍼레이션을 고를 수 있습니다."
    options[sequence.NEW_OPERATION] = f"＋ 메시지 이름으로 {classifier.name}에 오퍼레이션 추가"
    return options, None


def inheritance_summary(project: Project, classifier: Element) -> tuple[str, str]:
    """('상위: A / 구현: I / 요구: R', inherited member lines) for the classifier panel."""
    parts = []
    supers = uml.parents(project, classifier)
    if supers:
        parts.append("상위: " + ", ".join(s.name for s in supers))
    interfaces = uml.realized_interfaces(project, classifier)
    if interfaces:
        parts.append("구현: " + ", ".join(i.name for i in interfaces))
    required = uml.required_interfaces(project, classifier)
    if required:
        parts.append("요구: " + ", ".join(i.name for i in required))
    lines = []
    for key in ("attributes", "operations"):
        for member, owner in uml.all_members(project, classifier, key):
            if owner is not classifier:
                lines.append(f"{notation.format_member(project, member)}   ← {owner.name}")
    return " / ".join(parts), "\n".join(lines)


class PropertiesPanel(QScrollArea):
    def __init__(self, on_apply: ApplyCallback, on_focus: FocusCallback | None = None):
        super().__init__()
        self._on_apply = on_apply
        self._on_focus = on_focus
        self._target_id: str | None = None
        self._readers: dict[str, Callable[[], Any]] = {}

        host = QWidget()
        outer = QVBoxLayout(host)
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
        self.setWidget(host)
        self.setWidgetResizable(True)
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

    def _choice(self, key: str, label: str, options: dict[str, str], current: str) -> QComboBox:
        combo = _combo(options, current)
        self._add(key, label, combo, combo.currentData)
        return combo

    def _editable(self, key: str, label: str, choices: list[str], current: str, placeholder: str = "") -> None:
        combo = QComboBox()
        combo.setEditable(True)
        combo.addItems(choices)
        combo.setCurrentText(current)
        combo.lineEdit().setPlaceholderText(placeholder)
        combo.lineEdit().returnPressed.connect(self.apply)
        self._add(key, label, combo, combo.currentText)

    def _check(self, key: str, text: str, value: bool) -> None:
        check = QCheckBox(text)
        check.setChecked(value)
        self._add(key, "", check, check.isChecked)

    def _button_row(self, label: str, buttons: list[tuple[str, Callable[[], None]]]) -> None:
        host = QWidget()
        row = QHBoxLayout(host)
        row.setContentsMargins(0, 0, 0, 0)
        for text, slot in buttons:
            button = QPushButton(text)
            button.clicked.connect(slot)
            row.addWidget(button)
        row.addStretch(1)
        self._form.addRow(label, host)

    def _act(self, element_id: str, values: dict[str, Any]) -> None:
        """Apply a one-off action (button) right away."""
        self._on_apply(element_id, values)

    def _flags(self, flags: list[tuple[str, str]], element: Element) -> None:
        """Checkboxes in two columns."""
        host = QWidget()
        grid = QGridLayout(host)
        grid.setContentsMargins(0, 0, 0, 0)
        for index, (key, text) in enumerate(flags):
            check = QCheckBox(text)
            check.setChecked(bool(element.get(key)))
            grid.addWidget(check, index // 2, index % 2)
            self._readers[key] = check.isChecked
        self._form.addRow("", host)

    def _owner_choice(self, project: Project, element: Element) -> None:
        owners = {e.id: f"{e.name}  ({notation.short_type(e.type)})" for e in project.elements(uml.CLASSIFIER_TYPES) if e.name}
        if element.parent is not None and element.parent.id not in owners:
            owners[element.parent.id] = element.parent.name or "(이름 없음)"
        self._choice("owner", "소유 분류자", owners, element.parent.id if element.parent is not None else "")

    def _order_buttons(self, element: Element) -> None:
        self._button_row(
            "순서",
            [
                ("▲ 위로", lambda: self._act(element.id, {"moveBy": -1})),
                ("▼ 아래로", lambda: self._act(element.id, {"moveBy": 1})),
            ],
        )

    def _info(self, label: str, text: str) -> None:
        info = QLabel(text)
        info.setWordWrap(True)
        info.setStyleSheet("color: #555;")
        self._form.addRow(label, info)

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

        if type_ in MEMBER_TITLES:
            owner = element.parent.name if element.parent is not None else ""
            self._title.setText(f"{MEMBER_TITLES[type_]}: {owner}.{element.name}")
        if type_ in RELATION_TITLES:
            self._title.setText(f"{RELATION_TITLES[type_]}" + (f": {element.name}" if element.name else ""))
        self._line("name", "이름", element.name)
        if type_ in uml.CLASSIFIER_TYPES or type_ in MEMBER_TITLES or type_ in RELATION_TITLES:
            self._editable("stereotype", "스테레오타입", ["", "entity", "control", "boundary", "utility", "use", "create", "call", "send", "instantiate"],
                           notation.stereotype_text(project, element), "예: entity")
        if type_ == "UMLLifeline":
            self._lifeline(project, element)
        elif type_ == "UMLMessage":
            self._message(project, element)
        elif type_ == "UMLCombinedFragment":
            operators = {op: op for op in sequence.OPERATORS}
            self._choice("interactionOperator", "연산자", operators, element.get("interactionOperator", "alt"))
            guards = "\n".join(str(o.get("guard") or "") for o in element.get("operands") or [] if isinstance(o, Element))
            self._text("guards", "조건 (한 줄 = 피연산자 하나)", guards, "예:\nx > 0\nelse")
        elif type_ in uml.CLASSIFIER_TYPES:
            self._classifier(project, element)
        elif type_ == "UMLAttribute":
            self._attribute(project, element)
        elif type_ == "UMLOperation":
            self._operation(project, element)
        elif type_ == "UMLParameter":
            self._parameter(project, element)
        elif type_ == "UMLEnumerationLiteral":
            self._order_buttons(element)
        elif type_ == "UMLAssociation":
            self._association(project, element)
        elif type_ in RELATION_TITLES:
            self._relationship(project, element)
        self._text("documentation", "설명", element.get("documentation") or "", lines=3)

    def _lifeline(self, project: Project, element: Element) -> None:
        type_name = sequence.lifeline_type(project, element)
        self._editable("lifelineType", "타입", _type_choices(project), type_name, "예: OrderService")
        classifier = sequence.lifeline_classifier(project, element)
        if classifier is None:
            name = type_name or element.name
            if type_name:
                self._info("", f"'{type_name}'은(는) 아직 이름뿐이고 모델에 클래스가 없습니다.")
            else:
                self._info("", "타입을 클래스로 지정하면 이 생명선이 받는 메시지에 그 클래스의 오퍼레이션을 연결할 수 있습니다.")
            if name:
                self._button_row(
                    "",
                    [
                        ("클래스로 만들기", lambda: self._act(element.id, {"makeClassifier": "UMLClass"})),
                        ("인터페이스로 만들기", lambda: self._act(element.id, {"makeClassifier": "UMLInterface"})),
                    ],
                )
            return
        lines = [notation.format_member(project, m) for m, _ in uml.all_members(project, classifier, "attributes")]
        lines += [notation.format_operation(project, o) for o, _ in uml.all_members(project, classifier, "operations")]
        box = _text_box("\n".join(lines) or "(멤버 없음)", lines=min(max(len(lines), 2), 8))
        box.setReadOnly(True)
        box.setStyleSheet("color: #555;")
        self._form.addRow(f"{notation.short_type(classifier.type)} 멤버", box)
        buttons = []
        if self._on_focus is not None:
            buttons.append((f"{classifier.name} 열기", lambda: self._on_focus(classifier.id)))
        interaction = element.parent
        if interaction is not None:
            buttons.append(("받은 메시지를 오퍼레이션으로", lambda: self._act(element.id, {"linkMessages": True})))
        self._button_row("", buttons)

    def _message(self, project: Project, element: Element) -> None:
        self._choice("messageSort", "종류", sequence.MESSAGE_SORTS, element.get("messageSort", "synchCall"))
        options, hint = operation_choices(project, element)
        current = sequence.signature_of(project, element)
        combo = self._choice("signature", "오퍼레이션", options, current.id if current is not None else "")
        if hint:
            combo.setEnabled(len(options) > 1)
            self._info("", hint)
        self._line("arguments", "인자", element.get("arguments") or "", "예: id, count")
        self._line("assignmentTarget", "결과 대입", element.get("assignmentTarget") or "", "예: order")

    def _classifier(self, project: Project, element: Element) -> None:
        self._choice("visibility", "가시성", VISIBILITY_LABELS, element.get("visibility", "public"))
        flags = [("isAbstract", "추상 (abstract)"), ("isLeaf", "final (leaf)")]
        if element.type == "UMLClass":
            flags.append(("isActive", "능동 (active)"))
        self._flags(flags, element)
        if element.type == "UMLEnumeration":
            literals = "\n".join(lit.name for lit in element.get("literals") or [] if isinstance(lit, Element))
            self._text("literals", "리터럴", literals, "RED\nGREEN\nBLUE", lines=4)
        attributes = "\n".join(
            notation.format_attribute(project, a) for a in element.get("attributes") or [] if isinstance(a, Element)
        )
        operations = "\n".join(
            notation.format_operation(project, o) for o in element.get("operations") or [] if isinstance(o, Element)
        )
        self._text("attributes", "속성", attributes, "+name: String[0..1] = \"\"", lines=5)
        self._text("operations", "오퍼레이션", operations, "+run(count: int): void", lines=5)
        relations, inherited = inheritance_summary(project, element)
        if relations:
            self._info("상속", relations)
        if inherited:
            box = _text_box(inherited, lines=min(inherited.count("\n") + 1, 6))
            box.setReadOnly(True)
            box.setStyleSheet("color: #555;")
            self._form.addRow("상속 받은 멤버", box)

    def _attribute(self, project: Project, element: Element) -> None:
        if element.parent is not None and element.parent.type in uml.CLASSIFIER_TYPES:
            self._owner_choice(project, element)
        self._choice("visibility", "가시성", VISIBILITY_LABELS, element.get("visibility", "public"))
        current = notation.type_text(project, element.get("type"))
        self._editable("type", "타입", _type_choices(project), current, "예: String")
        self._line("multiplicity", "다중성", str(element.get("multiplicity") or ""), "예: 0..*")
        self._line("defaultValue", "기본값", str(element.get("defaultValue") or ""))
        self._flags(
            [
                ("isStatic", "정적 (static)"),
                ("isReadOnly", "읽기 전용 (readOnly)"),
                ("isDerived", "파생 (/derived)"),
                ("isLeaf", "final (leaf)"),
                ("isOrdered", "순서 있음 (ordered)"),
                ("isUnique", "중복 없음 (unique)"),
                ("isID", "식별자 (ID)"),
            ],
            element,
        )
        if element.parent is not None and element.parent.type in uml.CLASSIFIER_TYPES:
            self._order_buttons(element)

    def _operation(self, project: Project, element: Element) -> None:
        self._owner_choice(project, element)
        self._choice("visibility", "가시성", VISIBILITY_LABELS, element.get("visibility", "public"))
        table = ParameterTable(project, element)
        self._add("parameterRows", "파라미터", table, table.rows)
        self._editable("returnType", "반환 타입", ["", *_type_choices(project)], notation.return_type(project, element))
        self._choice("concurrency", "동시성", CONCURRENCY_LABELS, element.get("concurrency", "sequential"))
        self._flags(
            [
                ("isStatic", "정적 (static)"),
                ("isAbstract", "추상 (abstract)"),
                ("isQuery", "조회 전용 (query)"),
                ("isLeaf", "final (leaf)"),
            ],
            element,
        )
        self._text("specification", "명세", element.get("specification") or "", "구현 메모, 의사 코드 등", lines=3)
        self._order_buttons(element)

    def _parameter(self, project: Project, element: Element) -> None:
        self._editable("type", "타입", ["", *_type_choices(project)], notation.type_text(project, element.get("type")))
        self._choice("direction", "방향", DIRECTION_LABELS, element.get("direction", "in"))
        self._line("multiplicity", "다중성", str(element.get("multiplicity") or ""), "예: 0..*")
        self._line("defaultValue", "기본값", str(element.get("defaultValue") or ""))
        self._order_buttons(element)

    def _relationship(self, project: Project, element: Element) -> None:
        source, target = project.deref(element.get("source")), project.deref(element.get("target"))
        if isinstance(source, Element) and isinstance(target, Element):
            self._info("연결", f"{source.name} → {target.name}")

    def _association(self, project: Project, element: Element) -> None:
        for key, title in (("end1", "시작 끝"), ("end2", "대상 끝")):
            end = element.get(key)
            if not isinstance(end, Element):
                continue
            ref = project.deref(end.get("reference"))
            heading = QLabel(f"{title}: {ref.name}" if isinstance(ref, Element) else title)
            font = QFont(heading.font())
            font.setBold(True)
            heading.setFont(font)
            self._form.addRow(heading)
            name_edit = QLineEdit(end.name)
            name_edit.setPlaceholderText("역할 이름")
            visibility = _combo(VISIBILITY_LABELS, end.get("visibility", "public"))
            multiplicity = QLineEdit(str(end.get("multiplicity") or ""))
            multiplicity.setPlaceholderText("예: 0..*")
            aggregation = _combo(AGGREGATION_LABELS, end.get("aggregation", "none"))
            navigable = _combo(NAVIGABILITY_LABELS, uml.navigability(end))
            self._form.addRow("역할", name_edit)
            self._form.addRow("가시성", visibility)
            self._form.addRow("다중성", multiplicity)
            self._form.addRow("집합", aggregation)
            self._form.addRow("탐색", navigable)
            self._readers[key] = lambda n=name_edit, v=visibility, m=multiplicity, a=aggregation, g=navigable: {
                "name": n.text(),
                "visibility": v.currentData(),
                "multiplicity": m.text(),
                "aggregation": a.currentData(),
                "navigable": g.currentData(),
            }

    # ------------------------------------------------------------ applying

    def apply(self) -> None:
        if self._target_id is None or not self._readers:
            return
        self._on_apply(self._target_id, {key: read() for key, read in self._readers.items()})


class ParameterTable(QWidget):
    """Parameters of an operation, one row each: name, type, direction, default, multiplicity."""

    COLUMNS = ("이름", "타입", "방향", "기본값", "다중성")

    def __init__(self, project: Project, op: Element):
        super().__init__()
        self._types = _type_choices(project)
        self.table = QTableWidget(0, len(self.COLUMNS))
        self.table.setHorizontalHeaderLabels(list(self.COLUMNS))
        self.table.verticalHeader().setVisible(False)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(QHeaderView.ResizeMode.Interactive)
        header.setStretchLastSection(True)
        for column, width in enumerate((80, 80, 64, 60)):
            self.table.setColumnWidth(column, width)
        inputs, _ = notation.parameters_of(op)
        for param in inputs:
            self.add_row(
                param.name,
                notation.type_text(project, param.get("type")),
                param.get("direction", "in"),
                str(param.get("defaultValue") or ""),
                str(param.get("multiplicity") or ""),
            )
        self.table.setFixedHeight(int(self.table.verticalHeader().defaultSectionSize() * 4.5 + 28))
        buttons = QHBoxLayout()
        for text, slot in (("＋", lambda: self.add_row(self._next_name())), ("－", self.remove_row), ("▲", lambda: self.move(-1)), ("▼", lambda: self.move(1))):
            button = QPushButton(text)
            button.setFixedWidth(32)
            button.clicked.connect(slot)
            buttons.addWidget(button)
        buttons.addStretch(1)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(self.table)
        layout.addLayout(buttons)

    def _next_name(self) -> str:
        used = {self.table.item(r, 0).text() for r in range(self.table.rowCount()) if self.table.item(r, 0)}
        number = 1
        while f"param{number}" in used:
            number += 1
        return f"param{number}"

    def add_row(self, name: str = "", type_: str = "", direction: str = "in", default: str = "", multiplicity: str = "") -> None:
        row = self.table.rowCount()
        self.table.insertRow(row)
        self.table.setItem(row, 0, QTableWidgetItem(name))
        types = QComboBox()
        types.setEditable(True)
        types.addItems(["", *self._types])
        types.setCurrentText(type_)
        self.table.setCellWidget(row, 1, types)
        directions = _combo({k: v for k, v in DIRECTION_LABELS.items() if k != "return"}, direction)
        self.table.setCellWidget(row, 2, directions)
        self.table.setItem(row, 3, QTableWidgetItem(default))
        self.table.setItem(row, 4, QTableWidgetItem(multiplicity))
        self.table.selectRow(row)

    def remove_row(self) -> None:
        row = self.table.currentRow()
        if row >= 0:
            self.table.removeRow(row)

    def move(self, delta: int) -> None:
        rows = self.rows()
        row = self.table.currentRow()
        target = row + delta
        if row < 0 or not 0 <= target < len(rows):
            return
        rows[row], rows[target] = rows[target], rows[row]
        self.table.setRowCount(0)
        for values in rows:
            self.add_row(values["name"], values["type"], values["direction"], values["defaultValue"], values["multiplicity"])
        self.table.selectRow(target)

    def rows(self) -> list[dict[str, str]]:
        result = []
        for row in range(self.table.rowCount()):
            def text(column: int) -> str:
                item = self.table.item(row, column)
                return item.text().strip() if item is not None else ""

            result.append(
                {
                    "name": text(0),
                    "type": self.table.cellWidget(row, 1).currentText().strip(),
                    "direction": self.table.cellWidget(row, 2).currentData(),
                    "defaultValue": text(3),
                    "multiplicity": text(4),
                }
            )
        return result
