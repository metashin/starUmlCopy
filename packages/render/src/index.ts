/**
 * @freemodeler/render — diagram view model → SVG.
 * The same output is used on screen and for SVG/PNG/PDF export, so exported
 * images always match the canvas. May use @freemodeler/core, never React/Tauri.
 */

export { escapeXml, svgDocument, type SvgOptions } from "./svg.ts";
export { el, g, toSvg, polylinePath, type SvgNode, type Attrs } from "./scene.ts";
export { approxMeasure, wrapText, type FontSpec, type Measure } from "./measure.ts";
export { LIGHT, DARK, themeByName, type RenderTheme } from "./theme.ts";
export * as geometry from "./geometry.ts";
export type { Box, Point, Outline } from "./geometry.ts";
export { renderDiagram, diagramSvg, type DiagramLayout, type ShapeGeom, type EdgeGeom, type RenderOptions, type ExportOptions, type Rendered } from "./render.ts";
export { KNOWN_NOTATIONS, type Region } from "./shapes.ts";
export { pdfFromJpegs, a4For, type PdfPage } from "./pdf.ts";
