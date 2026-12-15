/** Text measuring with the real UI font (canvas 2D), cached. */
import type { FontSpec, Measure } from "@freemodeler/render";

const cache = new Map<string, number>();
let context: CanvasRenderingContext2D | null | undefined;

export const domMeasure: Measure = (text: string, font: FontSpec) => {
  const key = `${font.size}|${font.bold ? 1 : 0}|${font.italic ? 1 : 0}|${font.family ?? ""}|${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return text.length * font.size * 0.6;
  context.font = `${font.italic ? "italic " : ""}${font.bold ? "bold " : ""}${font.size}px ${font.family ?? "sans-serif"}`;
  const width = context.measureText(text).width;
  if (cache.size > 20000) cache.clear();
  cache.set(key, width);
  return width;
};
