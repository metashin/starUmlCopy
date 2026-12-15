# Third-Party Notices

FreeModeler is licensed under the MIT License (see [LICENSE](LICENSE)).
It uses the third-party software listed below. Each component remains under its own license.

Last reviewed: 2026-12-14. The detailed review (Korean) is in [docs/06_라이선스검토.md](docs/06_라이선스검토.md).

## FreeModeler 1.0 (Tauri 2 + TypeScript)

Versions below are those pinned in `package-lock.json` and `src-tauri/Cargo.lock` on 2026-12-14.
`npm run check:licenses` prints the shipped npm packages; `cargo deny check licenses` checks the Rust crates (385 in the lock file).
The release build must append the full crate list with license texts.

| Component | Purpose | License | Source |
|---|---|---|---|
| Tauri 2.13.1 (wry 0.58.2, tao 0.38.0 and related crates) | Desktop shell | MIT OR Apache-2.0 | https://github.com/tauri-apps/tauri |
| Rust standard library | Shell executable | MIT OR Apache-2.0 | https://www.rust-lang.org |
| tauri-plugin-dialog 2.9.0, tauri-plugin-fs 2.8.0, rfd 0.18.0 | Open/save dialogs | MIT OR Apache-2.0 (rfd: MIT) | https://github.com/tauri-apps/plugins-workspace |
| Tauri GStreamer asset plugin (`libgsttauriasset.so`, Linux packages only) | Lets the web view play bundled media; added by the Tauri bundler | MIT (links to the system GStreamer, LGPL-2.1, which is not shipped) | https://github.com/tauri-apps/tauri |
| React 19.3.1, react-dom 19.3.1, scheduler 0.28.0 | User interface | MIT | https://github.com/facebook/react |
| @tauri-apps/api 2.13.0, @tauri-apps/plugin-dialog 2.9.0 | JavaScript bindings of the shell | Apache-2.0 OR MIT | https://github.com/tauri-apps |
| option-ext 0.2.0 | Dependency of Tauri (via dirs) | MPL-2.0 (unmodified) | https://crates.io/crates/option-ext |

### Mozilla Public License 2.0 components

`option-ext` is distributed under the Mozilla Public License 2.0 and is used without modification.
Its source code is available at https://crates.io/crates/option-ext . The license text is at https://mozilla.org/MPL/2.0/ and must be shipped in `licenses/` of binary releases.

Not shipped (provided by the operating system): Microsoft Edge WebView2 Runtime (Windows), WKWebView (macOS), WebKitGTK and GTK (Linux, LGPL-2.1, declared as package dependencies of the .deb/.rpm only), GStreamer (Linux, LGPL-2.1, installed with WebKitGTK).

The icons, colours and diagram figures are original work of the FreeModeler project (MIT).

## Python prototype (internal use only, not distributed)

The Python code currently in this repository is an internal prototype used as a behaviour reference during the migration.
It is not distributed in any form and will be removed before 1.0.

| Component | Version | License |
|---|---|---|
| Python (CPython) | 3.10.12 | PSF-2.0 |
| PySide6, shiboken6 (Qt for Python) | 6.12.1 | LGPL-3.0-only OR GPL-2.0-only OR GPL-3.0-only |
| pytest, pluggy, iniconfig, exceptiongroup, tomli, setuptools | see docs/06 | MIT |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause |
| Pygments | 2.21.0 | BSD-2-Clause |
| typing_extensions | 4.16.0 | PSF-2.0 |

## Standards and trademarks

- Diagram notation follows the OMG Unified Modeling Language (UML) Specification 2.5.1. UML and OMG are trademarks of the Object Management Group.
- FreeModeler can read and write the `.mdj` and StarUML 1.x `.uml` file formats for interoperability. FreeModeler is not affiliated with or endorsed by MKLabs. StarUML is a trademark of MKLabs Co., Ltd.
