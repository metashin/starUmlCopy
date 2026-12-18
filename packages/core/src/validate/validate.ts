/**
 * Validation Engine (FR-EDT-17): UML constraint checks over the whole model.
 * Each rule has an id, a severity and a message; results point at elements so
 * the user can jump to them. Rules follow UML 2.5.1 constraints where the
 * specification has them (the rule id names the constraint).
 */
import { findMetaclass } from "../model/metamodel.ts";
import type { Repository } from "../model/repository.ts";
import { ancestors, parents } from "../uml/classes.ts";

export type Severity = "error" | "warning" | "info";

export interface Issue {
  rule: string;
  severity: Severity;
  element: string;
  message: string;
}

interface Rule {
  id: string;
  severity: Severity;
  /** Metaclass the rule checks. */
  kind: string;
  check(repo: Repository, id: string): string | null;
}

const COMMON_TYPES = new Set(
  "int integer Integer long Long short byte char float double Double Float boolean Boolean bool string String str Real UnlimitedNatural void Void date Date datetime DateTime Object any number Number byte[] List Map Set".split(" "),
);

const outgoing = (repo: Repository, id: string, kind: string) =>
  repo.referrers(id).filter((r) => r.key === "source" && repo.isKindOf(r.id, kind)).map((r) => r.id);
const incoming = (repo: Repository, id: string, kind: string) =>
  repo.referrers(id).filter((r) => r.key === "target" && repo.isKindOf(r.id, kind)).map((r) => r.id);

const isPseudo = (repo: Repository, id: string, kind: string) => repo.data(id).mc === "Pseudostate" && repo.get(id, "kind") === kind;

export const RULES: readonly Rule[] = [
  {
    id: "name.required",
    severity: "warning",
    kind: "Classifier",
    check: (repo, id) => (repo.isKindOf(id, "Association") || repo.isKindOf(id, "Behavior") || repo.name(id).trim() ? null : "이름이 없습니다."),
  },
  {
    id: "name.unique",
    severity: "error",
    kind: "PackageableElement",
    check: (repo, id) => {
      const name = repo.name(id);
      if (!name || repo.isKindOf(id, "Relationship") || repo.isKindOf(id, "Constraint")) return null;
      const { owner, role } = repo.slotOf(id);
      const same = repo.children(owner, role).filter((s) => s !== id && repo.name(s) === name && repo.data(s).mc === repo.data(id).mc);
      return same.length ? `같은 네임스페이스에 이름이 '${name}'인 ${repo.data(id).mc}이(가) 또 있습니다.` : null;
    },
  },
  {
    id: "Classifier.no_cycles_in_generalization",
    severity: "error",
    kind: "Classifier",
    check: (repo, id) => {
      const seen = new Set<string>();
      const queue = parents(repo, id);
      while (queue.length) {
        const next = queue.shift()!;
        if (next === id) return "상속이 순환합니다.";
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(...parents(repo, next));
      }
      return null;
    },
  },
  {
    id: "Class.abstract_operations",
    severity: "error",
    kind: "Class",
    check: (repo, id) => {
      if (repo.get(id, "isAbstract") || repo.isKindOf(id, "Behavior")) return null;
      const abstract = repo.children(id, "ownedOperation").filter((o) => repo.get(o, "isAbstract"));
      return abstract.length ? `추상 오퍼레이션(${abstract.map((o) => repo.name(o)).join(", ")})이 있으므로 클래스도 추상이어야 합니다.` : null;
    },
  },
  {
    id: "MultiplicityElement.upper_ge_lower",
    severity: "error",
    kind: "MultiplicityElement",
    check: (repo, id) => {
      const lower = repo.get<number | undefined>(id, "lower");
      const upper = repo.get<number | undefined>(id, "upper");
      if (lower !== undefined && lower < 0) return "다중성 하한이 음수입니다.";
      return lower !== undefined && upper !== undefined && upper !== -1 && upper < lower ? `다중성 상한(${upper})이 하한(${lower})보다 작습니다.` : null;
    },
  },
  {
    id: "type.unresolved",
    severity: "info",
    kind: "TypedElement",
    check: (repo, id) => {
      const name = repo.get<string | undefined>(id, "typeName");
      if (!name || COMMON_TYPES.has(name.replace(/\[\]$/, "")) || repo.get(id, "type") !== undefined) return null;
      return `타입 '${name}'이(가) 모델에 없습니다 (이름으로만 지정됨).`;
    },
  },
  {
    id: "Message.signature_of_receiver",
    severity: "warning",
    kind: "Message",
    check: (repo, id) => {
      const signature = repo.get<string | undefined>(id, "signature");
      const receiver = repo.get<string | undefined>(id, "receiver");
      if (signature === undefined || receiver === undefined || !repo.has(signature) || !repo.has(receiver)) return null;
      const role = repo.get<string | undefined>(receiver, "represents");
      const type = role !== undefined && repo.has(role) ? repo.get<string | undefined>(role, "type") : undefined;
      if (type === undefined || !repo.has(type)) return null;
      const owner = repo.owner(signature)!;
      return owner === type || ancestors(repo, type).includes(owner) ? null : `오퍼레이션 ${repo.name(signature)}이(가) 수신자 ${repo.name(type)}의 것이 아닙니다.`;
    },
  },
  {
    id: "InitialNode.no_incoming_edges",
    severity: "error",
    kind: "InitialNode",
    check: (repo, id) => (incoming(repo, id, "ActivityEdge").length ? "시작 노드로 들어오는 흐름이 있습니다." : null),
  },
  {
    id: "FinalNode.no_outgoing_edges",
    severity: "error",
    kind: "FinalNode",
    check: (repo, id) => (outgoing(repo, id, "ActivityEdge").length ? "종료 노드에서 나가는 흐름이 있습니다." : null),
  },
  {
    id: "DecisionNode.guards",
    severity: "warning",
    kind: "DecisionNode",
    check: (repo, id) => {
      const out = outgoing(repo, id, "ActivityEdge");
      return out.length > 1 && out.some((e) => !repo.get(e, "guard")) ? "결정 노드의 나가는 흐름에 가드가 없는 것이 있습니다." : null;
    },
  },
  {
    id: "ForkNode.one_incoming_edge",
    severity: "warning",
    kind: "ForkNode",
    check: (repo, id) => (incoming(repo, id, "ActivityEdge").length > 1 ? "분기 노드로 들어오는 흐름은 하나여야 합니다." : null),
  },
  {
    id: "JoinNode.one_outgoing_edge",
    severity: "warning",
    kind: "JoinNode",
    check: (repo, id) => (outgoing(repo, id, "ActivityEdge").length > 1 ? "결합 노드에서 나가는 흐름은 하나여야 합니다." : null),
  },
  {
    id: "ActivityNode.connected",
    severity: "info",
    kind: "Action",
    check: (repo, id) => (incoming(repo, id, "ActivityEdge").length + outgoing(repo, id, "ActivityEdge").length === 0 ? "흐름이 연결되지 않은 액션입니다." : null),
  },
  {
    id: "Pseudostate.initial_vertex",
    severity: "error",
    kind: "Pseudostate",
    check: (repo, id) => {
      if (!isPseudo(repo, id, "initial")) return null;
      const out = outgoing(repo, id, "Transition");
      if (out.length !== 1) return "시작 의사 상태에서 나가는 전이는 정확히 하나여야 합니다.";
      return repo.get(out[0]!, "trigger") || repo.get(out[0]!, "guard") ? "시작 의사 상태에서 나가는 전이에는 트리거나 가드를 둘 수 없습니다." : null;
    },
  },
  {
    id: "Pseudostate.choice_vertex",
    severity: "error",
    kind: "Pseudostate",
    check: (repo, id) => (isPseudo(repo, id, "choice") && outgoing(repo, id, "Transition").length === 0 ? "선택 의사 상태에서 나가는 전이가 없습니다." : null),
  },
  {
    id: "FinalState.no_outgoing_transitions",
    severity: "error",
    kind: "FinalState",
    check: (repo, id) => (outgoing(repo, id, "Transition").length ? "종료 상태에서 나가는 전이가 있습니다." : null),
  },
  {
    id: "Region.initial",
    severity: "warning",
    kind: "Region",
    check: (repo, id) => {
      const vertices = repo.children(id, "subvertex");
      const states = vertices.filter((v) => repo.isKindOf(v, "State"));
      return states.length && !vertices.some((v) => isPseudo(repo, v, "initial")) ? "영역에 시작 의사 상태가 없습니다." : null;
    },
  },
  {
    id: "Include.no_cycles",
    severity: "error",
    kind: "UseCase",
    check: (repo, id) => {
      const seen = new Set<string>();
      const walk = (u: string): boolean => {
        for (const inc of repo.children(u, "include")) {
          const next = repo.get<string | undefined>(inc, "addition");
          if (next === undefined || !repo.has(next)) continue;
          if (next === id) return true;
          if (!seen.has(next)) {
            seen.add(next);
            if (walk(next)) return true;
          }
        }
        return false;
      };
      return walk(id) ? "포함(include) 관계가 순환합니다." : null;
    },
  },
  {
    id: "Actor.associations",
    severity: "warning",
    kind: "Actor",
    check: (repo, id) => {
      const partners = repo
        .referrers(id)
        .filter((r) => r.key === "type" && repo.owner(r.id) !== undefined && repo.isKindOf(repo.owner(r.id)!, "Association"))
        .flatMap((r) => repo.children(repo.owner(r.id)!, "ownedEnd").filter((e) => e !== r.id))
        .map((e) => repo.get<string | undefined>(e, "type"))
        .filter((t): t is string => t !== undefined && repo.has(t));
      return partners.some((p) => repo.isKindOf(p, "Actor")) ? "액터끼리는 연관으로 연결하지 않습니다 (일반화를 쓰세요)." : null;
    },
  },
  {
    id: "Stereotype.in_profile",
    severity: "warning",
    kind: "Stereotype",
    check: (repo, id) => {
      for (let o = repo.owner(id); o !== undefined; o = repo.owner(o)) if (repo.isKindOf(o, "Profile")) return null;
      return "스테레오타입은 프로파일 안에 두어야 합니다.";
    },
  },
  {
    id: "Extension.metaclass_exists",
    severity: "error",
    kind: "MetaclassReference",
    check: (repo, id) => (findMetaclass(repo.name(id)) ? null : `'${repo.name(id)}'은(는) FreeModeler가 아는 UML 메타클래스가 아닙니다.`),
  },
  {
    id: "Element.applied_stereotypes",
    severity: "error",
    kind: "Element",
    check: (repo, id) => {
      const applied = repo.get<string[] | undefined>(id, "appliedStereotype");
      if (!applied?.length) return null;
      for (const s of applied) {
        if (!repo.has(s)) continue;
        const extended = repo
          .referrers(s)
          .filter((r) => r.key === "stereotype" && repo.data(r.id).mc === "Extension")
          .map((r) => repo.get<string | undefined>(r.id, "metaclass"))
          .filter((m): m is string => m !== undefined && repo.has(m))
          .map((m) => repo.name(m));
        if (extended.length && !extended.some((m) => repo.isKindOf(id, m))) return `스테레오타입 ${repo.name(s)}은(는) ${extended.join(", ")}에만 적용할 수 있습니다.`;
      }
      return null;
    },
  },
  {
    id: "Slot.defining_feature",
    severity: "warning",
    kind: "Slot",
    check: (repo, id) => {
      const feature = repo.get<string | undefined>(id, "definingFeature");
      const instance = repo.owner(id)!;
      const classifiers = repo.get<string[] | undefined>(instance, "classifier") ?? [];
      if (feature === undefined || !repo.has(feature) || !classifiers.length) return null;
      const owner = repo.owner(feature)!;
      return classifiers.some((c) => c === owner || ancestors(repo, c).includes(owner)) ? null : `슬롯의 속성 ${repo.name(feature)}이(가) 객체의 분류자에 없습니다.`;
    },
  },
  {
    id: "View.element_exists",
    severity: "error",
    kind: "View",
    check: (repo, id) => {
      const element = repo.get<string | undefined>(id, "element");
      return element !== undefined && !repo.has(element) ? "다이어그램의 도형이 없는 모델 요소를 가리킵니다." : null;
    },
  },
];

export interface ValidateOptions {
  /** Rule ids to skip. */
  disabled?: readonly string[];
}

/** Run every rule over the model. */
export function validate(repo: Repository, options: ValidateOptions = {}): Issue[] {
  const disabled = new Set(options.disabled ?? []);
  const issues: Issue[] = [];
  for (const rule of RULES) {
    if (disabled.has(rule.id)) continue;
    for (const id of repo.ofKind(rule.kind)) {
      if (id === repo.rootId) continue;
      const message = rule.check(repo, id);
      if (message) issues.push({ rule: rule.id, severity: rule.severity, element: id, message });
    }
  }
  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
