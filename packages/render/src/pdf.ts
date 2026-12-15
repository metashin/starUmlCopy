/**
 * A minimal PDF writer (FR-PRJ-07): one page per image, each JPEG embedded
 * as-is (DCTDecode). Own implementation of the PDF 1.4 file structure; images
 * keep every script (Korean included) without embedding fonts.
 */
export interface PdfPage {
  jpeg: Uint8Array;
  /** Image size in pixels. */
  width: number;
  height: number;
  /** Page size in points (1/72 inch); the image size by default. */
  pageWidth?: number;
  pageHeight?: number;
}

const encoder = new TextEncoder();

export function pdfFromJpegs(pages: readonly PdfPage[], title = "FreeModeler"): Uint8Array {
  if (!pages.length) throw new Error("no pages");
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: () => void) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    body();
    push("\nendobj\n");
  };
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "?");

  push("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  // 1 catalog, 2 pages, 3 info, then per page: page, content, image.
  const pageIds = pages.map((_, i) => 4 + i * 3);
  object(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  object(2, () => push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`));
  object(3, () => push(`<< /Title (${escape(title)}) /Producer (FreeModeler) >>`));
  pages.forEach((page, i) => {
    const pageId = pageIds[i]!;
    const pw = page.pageWidth ?? page.width;
    const ph = page.pageHeight ?? page.height;
    // Fit the image into the page, centred.
    const scale = Math.min(pw / page.width, ph / page.height);
    const w = page.width * scale;
    const h = page.height * scale;
    const x = (pw - w) / 2;
    const y = (ph - h) / 2;
    const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;
    object(pageId, () =>
      push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 ${pageId + 2} 0 R >> >> /Contents ${pageId + 1} 0 R >>`),
    );
    object(pageId + 1, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    object(pageId + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`);
      push(page.jpeg);
      push("\nendstream");
    });
  });
  const count = 4 + pages.length * 3;
  const xref = length;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let id = 1; id < count; id++) table += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** A4 portrait or landscape page size in points, whichever fits the image better. */
export function a4For(width: number, height: number): { pageWidth: number; pageHeight: number } {
  return width > height ? { pageWidth: 841.89, pageHeight: 595.28 } : { pageWidth: 595.28, pageHeight: 841.89 };
}
