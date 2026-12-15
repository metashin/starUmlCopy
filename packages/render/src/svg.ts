const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Escape text for use in SVG element content and attribute values. */
export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch] ?? ch);
}

export interface SvgOptions {
  width: number;
  height: number;
  background?: string;
  title?: string;
}

/** Wrap rendered diagram content into a standalone SVG document (used by export). */
export function svgDocument(body: string, options: SvgOptions): string {
  const { width, height, background, title } = options;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  ];
  if (title) parts.push(`<title>${escapeXml(title)}</title>`);
  if (background) parts.push(`<rect width="100%" height="100%" fill="${escapeXml(background)}"/>`);
  parts.push(body, "</svg>");
  return parts.join("");
}
