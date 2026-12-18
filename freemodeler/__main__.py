"""Start FreeModeler: ``python -m freemodeler [file.mdj]``."""

from __future__ import annotations

import sys


def main(argv: list[str] | None = None) -> int:
    from PySide6.QtWidgets import QApplication

    from .ui.main_window import MainWindow

    args = sys.argv if argv is None else argv
    app = QApplication(args)
    app.setApplicationName("FreeModeler")
    app.setOrganizationName("FreeModeler")
    window = MainWindow()
    if len(args) > 1:
        window.open_path(args[1])
    window.show()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
