/**
 * One-line text notation of attributes and operations, as typed on a class box
 * or in the property editor.
 *
 *   attribute:  +/name: Type[0..*] = default
 *   operation:  +name(a: int = 3, out b: String): ReturnType
 *   visibility: + public, - private, # protected, ~ package
 */
import { ModelError } from "../errors.ts";
import { formatMultiplicity, parseMultiplicity } from "../model/multiplicity.ts";
import type { Repository } from "../model/repository.ts";

export const VISIBILITY_SYMBOL: Record<string, string> = { public: "+", protected: "#", private: "-", package: "~" };
const SYMBOL_VISIBILITY: Record<string, string> = { "+": "public", "#": "protected", "-": "private", "~": "package" };

export interface ParsedAttribute {
  name: string;
  visibility: string;
  type: string;
  multiplicity: string;
  defaultValue: string;
  derived: boolean;
}

export interface ParsedParameter {
  name: string;
  type: string;
  direction: "in" | "out" | "inout";
  defaultValue: string;
}

export interface ParsedOperation {
  name: string;
  visibility: string;
  parameters: ParsedParameter[];
  returnType: string;
}

const ATTRIBUTE =
  /^\s*(?<vis>[+\-#~])?\s*(?<derived>\/)?\s*(?<name>[^:[=\s/][^:[=]*?)\s*(?::\s*(?<type>[^[=]+?))?\s*(?:\[(?<mult>[^\]]*)\])?\s*(?:=\s*(?<def>.*?))?\s*$/;
const OPERATION = /^\s*(?<vis>[+\-#~])?\s*(?<name>[^(\s][^(]*?)\s*\((?<params>.*)\)\s*(?::\s*(?<ret>.+?))?\s*$/;
const PARAMETER = /^\s*(?:(?<dir>in|out|inout)\s+)?(?<name>[^:=\s][^:=]*?)\s*(?::\s*(?<type>[^=]+?))?\s*(?:=\s*(?<def>.*?))?\s*$/;

/** Split on commas outside <...>, (...) and [...] (so Map<K, V> stays one parameter). */
function splitParameters(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if ("<([".includes(ch)) depth++;
    else if (">)]".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts.filter((p) => p.trim());
}

export function parseAttribute(text: string): ParsedAttribute {
  const m = ATTRIBUTE.exec(text);
  if (!text.trim() || !m?.groups) throw new ModelError(`속성 형식을 이해할 수 없습니다: '${text.trim()}' (예: -id: Long[0..1] = 0)`);
  const g = m.groups;
  return {
    name: g.name!.trim(),
    visibility: SYMBOL_VISIBILITY[g.vis ?? "+"]!,
    type: (g.type ?? "").trim(),
    multiplicity: (g.mult ?? "").trim(),
    defaultValue: (g.def ?? "").trim(),
    derived: g.derived !== undefined,
  };
}

function parseParameter(text: string): ParsedParameter {
  const m = PARAMETER.exec(text);
  if (!m?.groups) throw new ModelError(`파라미터 형식을 이해할 수 없습니다: '${text.trim()}' (예: count: int, out result: String)`);
  const g = m.groups;
  return {
    name: g.name!.trim(),
    type: (g.type ?? "").trim(),
    direction: (g.dir ?? "in") as ParsedParameter["direction"],
    defaultValue: (g.def ?? "").trim(),
  };
}

/** "run" and "run: int" are accepted as "run()" and "run(): int". */
export function parseOperation(text: string): ParsedOperation {
  let source = text.trim();
  if (!source) throw new ModelError("내용이 비어 있습니다.");
  if (!source.includes("(")) {
    const colon = source.indexOf(":");
    source = colon < 0 ? `${source}()` : `${source.slice(0, colon).trim()}()${source.slice(colon)}`;
  }
  const m = OPERATION.exec(source);
  if (!m?.groups) throw new ModelError(`오퍼레이션 형식을 이해할 수 없습니다: '${text.trim()}' (예: +run(count: int): void)`);
  const g = m.groups;
  return {
    name: g.name!.trim(),
    visibility: SYMBOL_VISIBILITY[g.vis ?? "+"]!,
    parameters: splitParameters(g.params ?? "").map(parseParameter),
    returnType: (g.ret ?? "").trim(),
  };
}

// ---------------------------------------------------------------- formatting

/** Name of the element's type: the referenced Type, or the type text. */
export function typeText(repo: Repository, id: string): string {
  const type = repo.get<string | undefined>(id, "type");
  if (type !== undefined && repo.has(type)) return repo.name(type);
  return repo.get<string | undefined>(id, "typeName") ?? "";
}

function multiplicityText(repo: Repository, id: string): string {
  const { lower, upper } = repo.data(id).props as { lower?: number; upper?: number };
  return formatMultiplicity(lower, upper) ?? "";
}

function visibilitySymbol(repo: Repository, id: string): string {
  return VISIBILITY_SYMBOL[repo.get<string | undefined>(id, "visibility") ?? "public"] ?? "+";
}

export function formatAttribute(repo: Repository, id: string): string {
  let text = visibilitySymbol(repo, id) + (repo.get(id, "isDerived") ? "/" : "") + repo.name(id);
  const type = typeText(repo, id);
  if (type) text += `: ${type}`;
  const mult = multiplicityText(repo, id);
  if (mult) text += `[${mult}]`;
  const def = repo.get<string | undefined>(id, "defaultValue");
  if (def) text += ` = ${def}`;
  return text;
}

export function formatParameter(repo: Repository, id: string): string {
  const direction = repo.get<string>(id, "direction");
  if (direction === "return") {
    const type = typeText(repo, id);
    return type ? `return: ${type}` : "return";
  }
  let text = (direction === "out" || direction === "inout" ? `${direction} ` : "") + repo.name(id);
  const type = typeText(repo, id);
  if (type) text += `: ${type}`;
  const def = repo.get<string | undefined>(id, "defaultValue");
  if (def) text += ` = ${def}`;
  return text;
}

export function formatOperation(repo: Repository, id: string, withVisibility = true): string {
  const params = repo.children(id, "ownedParameter");
  const inputs = params.filter((p) => repo.get(p, "direction") !== "return");
  const result = params.find((p) => repo.get(p, "direction") === "return");
  let text = (withVisibility ? visibilitySymbol(repo, id) : "") + repo.name(id);
  text += `(${inputs.map((p) => formatParameter(repo, p)).join(", ")})`;
  const ret = result === undefined ? "" : typeText(repo, result);
  if (ret) text += `: ${ret}`;
  return text;
}

/** One-line label of a member: attribute, operation, parameter or literal. */
export function formatMember(repo: Repository, id: string): string {
  const mc = repo.data(id).mc;
  if (mc === "Property") return formatAttribute(repo, id);
  if (mc === "Operation") return formatOperation(repo, id);
  if (mc === "Parameter") return formatParameter(repo, id);
  return repo.name(id);
}

export { parseMultiplicity };
