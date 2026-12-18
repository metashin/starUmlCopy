/**
 * Text measuring. The canvas passes a measure based on the real font; export
 * and tests use the approximation below (good enough for sizing figures).
 */
export interface FontSpec {
  size: number;
  bold?: boolean;
  italic?: boolean;
  family?: string;
}

export type Measure = (text: string, font: FontSpec) => number;

const WIDE = /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/;
const NARROW = /[ijlftrI.,:;'|!()[\]{} ]/;

/** Width estimate from character classes (CJK and Hangul are square). */
export const approxMeasure: Measure = (text, font) => {
  let units = 0;
  for (const ch of text) {
    if (WIDE.test(ch)) units += 1;
    else if (NARROW.test(ch)) units += 0.3;
    else if (/[mwMW@]/.test(ch)) units += 0.85;
    else if (/[A-Z]/.test(ch)) units += 0.66;
    else units += 0.55;
  }
  return units * font.size * (font.bold ? 1.06 : 1);
};

/** Break text into lines no wider than maxWidth (words first, then characters). */
export function wrapText(text: string, maxWidth: number, font: FontSpec, measure: Measure): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph) {
      out.push("");
      continue;
    }
    let line = "";
    const tokens = paragraph.split(/(\s+)/).filter((t) => t !== "");
    for (const token of tokens) {
      const candidate = line + token;
      if (!line || measure(candidate, font) <= maxWidth) {
        line = candidate;
        continue;
      }
      out.push(line.trimEnd());
      line = token.trimStart();
      // A single token longer than the line: cut it by characters.
      while (measure(line, font) > maxWidth && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut), font) > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
