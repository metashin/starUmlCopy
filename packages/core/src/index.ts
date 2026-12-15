/**
 * @freemodeler/core — UML model, command, serialization, validation and layout engines.
 *
 * This package must stay free of DOM, React and Tauri APIs so that it can run
 * headless in tests, in a CLI converter and in the desktop app alike
 * (docs/03_아키텍처설계서.md, section 2.1). scripts/check-deps.mjs enforces this.
 */

export { ModelError } from "./errors.ts";
export { newId, isId } from "./model/id.ts";
export * from "./model/metamodel.ts";
export * as uml from "./model/uml.ts";
export * as umlDiagrams from "./model/uml-diagrams.ts";
export { Repository, sameValue, type ElementData, type Op, type Slot } from "./model/repository.ts";
export { CommandManager, type ChangeEvent, type ChangeSet } from "./command/manager.ts";
export { PROJECT_FORMAT, isProjectHeader, type ProjectHeader } from "./io/format.ts";
export { readProject, writeProject, type ReadResult } from "./io/fmproj.ts";
export { exportMdj, importMdj } from "./io/mdj.ts";
export { formatMultiplicity, parseMultiplicity } from "./model/multiplicity.ts";
export * as notation from "./uml/notation.ts";
export * as classes from "./uml/classes.ts";
export * as sequence from "./uml/sequence.ts";
export * as diagrams from "./diagram/diagrams.ts";
export * as kinds from "./diagram/kinds.ts";
export { DIAGRAM_KINDS, DIAGRAM_KIND_IDS, TOOLS, diagramKind, isDiagramKind, type DiagramKind, type Tool } from "./diagram/kinds.ts";
export * as arrange from "./diagram/arrange.ts";
export * as layout from "./diagram/layout.ts";
export * as elements from "./uml/elements.ts";
export * as clipboard from "./edit/clipboard.ts";
export * as search from "./edit/search.ts";
export * as text from "./edit/text.ts";
export { validate, RULES, type Issue, type Severity } from "./validate/validate.ts";
