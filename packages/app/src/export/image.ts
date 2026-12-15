/** Diagram export to SVG, PNG and PDF (FR-PRJ-07), using the same renderer as the canvas. */
import type { Repository } from "@freemodeler/core";
import { a4For, diagramSvg, pdfFromJpegs, type RenderTheme } from "@freemodeler/render";
import { domMeasure } from "../ui/measure.ts";

export function exportSvg(repo: Repository, diagram: string, theme: RenderTheme): string {
  return diagramSvg(repo, diagram, { theme, measure: domMeasure }).svg;
}

async function rasterize(repo: Repository, diagram: string, theme: RenderTheme, scale: number, background?: string): Promise<HTMLCanvasElement> {
  const { svg, width, height } = diagramSvg(repo, diagram, { theme, measure: domMeasure, scale, ...(background ? { background } : {}) });
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("이미지를 만들 수 없습니다."));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function canvasBytes(canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg", quality?: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error("이미지를 만들 수 없습니다.");
  return new Uint8Array(await blob.arrayBuffer());
}

export async function exportPng(repo: Repository, diagram: string, theme: RenderTheme, scale = 2): Promise<Uint8Array> {
  return canvasBytes(await rasterize(repo, diagram, theme, scale), "image/png");
}

/** One A4 page per diagram; diagrams are drawn at 2x for print sharpness. */
export async function exportPdf(repo: Repository, diagramIds: readonly string[], theme: RenderTheme, title: string): Promise<Uint8Array> {
  const pages = [];
  for (const diagram of diagramIds) {
    const canvas = await rasterize(repo, diagram, theme, 2, "#ffffff");
    const jpeg = await canvasBytes(canvas, "image/jpeg", 0.92);
    pages.push({ jpeg, width: canvas.width, height: canvas.height, ...a4For(canvas.width, canvas.height) });
  }
  return pdfFromJpegs(pages, title);
}
