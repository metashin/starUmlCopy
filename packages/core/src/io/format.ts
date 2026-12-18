/**
 * Header of the native project file (.fmproj), see docs/04_UML데이터모델정의서.md section 6.
 * The body (elements, diagrams) is defined in P1 together with the metamodel.
 */

export const PROJECT_FORMAT = {
  name: "freemodeler-project",
  version: 1,
  metamodel: "uml-2.5.1/fm-1",
  extension: ".fmproj",
} as const;

export interface ProjectHeader {
  format: typeof PROJECT_FORMAT.name;
  version: number;
  metamodel: string;
}

export function isProjectHeader(value: unknown): value is ProjectHeader {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.format === PROJECT_FORMAT.name && Number.isInteger(v.version) && typeof v.metamodel === "string";
}
