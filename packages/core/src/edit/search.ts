/** Finding elements by name, kind and stereotype (FR-PRJ-05). */
import type { Repository } from "../model/repository.ts";
import { stereotypeNames } from "../uml/elements.ts";

export interface SearchQuery {
  text: string;
  /** Metaclass names; an element matches when it is a kind of one of them. */
  kinds?: readonly string[];
  stereotype?: string;
  caseSensitive?: boolean;
  regex?: boolean;
  /** Also search documentation-like texts (comments, notes, constraints). */
  includeText?: boolean;
  limit?: number;
}

export interface SearchHit {
  id: string;
  name: string;
  mc: string;
  path: string;
}

/** "Model::Package::Class" */
export function qualifiedName(repo: Repository, id: string): string {
  const parts: string[] = [];
  for (let current: string | undefined = id; current !== undefined && current !== repo.rootId; current = repo.owner(current)) {
    const name = repo.name(current);
    if (name) parts.unshift(name);
  }
  return parts.join("::");
}

export function search(repo: Repository, query: SearchQuery): SearchHit[] {
  let test: (s: string) => boolean;
  if (query.regex) {
    let re: RegExp;
    try {
      re = new RegExp(query.text, query.caseSensitive ? "" : "i");
    } catch {
      return [];
    }
    test = (s) => re.test(s);
  } else {
    const needle = query.caseSensitive ? query.text : query.text.toLowerCase();
    test = (s) => (query.caseSensitive ? s : s.toLowerCase()).includes(needle);
  }
  const hits: SearchHit[] = [];
  const limit = query.limit ?? 500;
  const ids = query.kinds?.length ? new Set(query.kinds.flatMap((k) => [...repo.ofKind(k)])) : null;
  for (const record of repo.snapshot()) {
    if (ids && !ids.has(record.id)) continue;
    const mc = repo.metaclassOf(record.id);
    if (mc.notation || record.mc === "Project" || record.mc === "Opaque") continue;
    if (query.stereotype && !stereotypeNames(repo, record.id).some((s) => s.toLowerCase() === query.stereotype!.toLowerCase())) continue;
    const name = repo.name(record.id);
    const texts = [name];
    if (query.includeText) {
      for (const key of ["body", "specification", "guard", "trigger", "effect", "invariant", "value"]) {
        const v = record.props[key];
        if (typeof v === "string") texts.push(v);
      }
    }
    if (query.text && !texts.some(test)) continue;
    if (!query.text && !query.stereotype && !ids) continue;
    hits.push({ id: record.id, name, mc: record.mc, path: qualifiedName(repo, record.id) });
    if (hits.length >= limit) break;
  }
  return hits.sort((a, b) => a.path.localeCompare(b.path));
}
