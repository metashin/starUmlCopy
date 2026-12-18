/** Colours and fonts of diagrams. Kept in step with packages/app/src/theme/tokens.css. */
export interface RenderTheme {
  name: "light" | "dark";
  canvas: string;
  fill: string;
  line: string;
  text: string;
  muted: string;
  accent: string;
  noteFill: string;
  frameFill: string;
  solid: string;
  fontFamily: string;
  fontSize: number;
}

const FONT = 'system-ui, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif';

export const LIGHT: RenderTheme = {
  name: "light",
  canvas: "#fcfcfd",
  fill: "#ffffff",
  line: "#2e3742",
  text: "#1d232b",
  muted: "#667080",
  accent: "#0f7b8a",
  noteFill: "#fff8dc",
  frameFill: "#ffffff",
  solid: "#2e3742",
  fontFamily: FONT,
  fontSize: 12,
};

export const DARK: RenderTheme = {
  name: "dark",
  canvas: "#1b1e23",
  fill: "#262a31",
  line: "#c9ced6",
  text: "#e7e9ed",
  muted: "#9aa3af",
  accent: "#3fb6c4",
  noteFill: "#3a3626",
  frameFill: "#22262c",
  solid: "#c9ced6",
  fontFamily: FONT,
  fontSize: 12,
};

export const themeByName = (name: "light" | "dark"): RenderTheme => (name === "dark" ? DARK : LIGHT);
