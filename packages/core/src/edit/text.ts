/**
 * Inline editing (FR-EDT-15): the text shown for editing an element in place,
 * and applying the edited text back to the model.
 */
import { ModelError } from "../errors.ts";
import type { Repository } from "../model/repository.ts";
import { editMemberText, findType, setTypeByName } from "../uml/classes.ts";
import { instanceLabel, setInstanceText, setTransitionText, transitionText } from "../uml/elements.ts";
import { formatAttribute, formatOperation, parseAttribute } from "../uml/notation.ts";
import { lifelineLabel, messageText, renameOperation, setLifelineText, setMessageText } from "../uml/sequence.ts";

export interface EditableText {
  text: string;
  multiline: boolean;
}

/** What to edit for a view (a note's text) or an element. */
export function editableText(repo: Repository, target: { view?: string; element?: string }): EditableText {
  const { view, element } = target;
  if (element === undefined || !repo.has(element)) {
    if (view === undefined) throw new ModelError("편집할 대상이 없습니다.");
    return { text: repo.get<string | undefined>(view, "text") ?? "", multiline: true };
  }
  const mc = repo.data(element).mc;
  const get = (key: string) => repo.get<string | undefined>(element, key) ?? "";
  switch (mc) {
    case "Property":
    case "Port":
      return { text: partLike(repo, element) ? partText(repo, element) : formatAttribute(repo, element), multiline: false };
    case "Operation":
      return { text: formatOperation(repo, element), multiline: false };
    case "Lifeline":
      return { text: lifelineLabel(repo, element), multiline: false };
    case "Message":
      return { text: messageText(repo, element), multiline: false };
    case "Transition":
      return { text: transitionText(repo, element), multiline: false };
    case "ControlFlow":
    case "ObjectFlow":
      return { text: get("guard"), multiline: false };
    case "InstanceSpecification":
      return { text: instanceLabel(repo, element), multiline: false };
    case "Slot":
      return { text: get("value"), multiline: false };
    case "Constraint":
    case "TimeConstraint":
    case "DurationConstraint":
      return { text: get("specification"), multiline: true };
    case "StateInvariant":
      return { text: get("invariant"), multiline: false };
    case "InteractionOperand":
      return { text: get("guard"), multiline: false };
    case "Comment":
      return { text: get("body"), multiline: true };
    case "OpaqueAction":
      return { text: repo.name(element) || get("body"), multiline: true };
    default:
      return { text: repo.name(element), multiline: false };
  }
}

/** A property drawn as a part or port (owned as an attribute but shown as "name: Type"). */
function partLike(repo: Repository, element: string): boolean {
  return repo.data(element).mc === "Port";
}

function partText(repo: Repository, element: string): string {
  const type = repo.get<string | undefined>(element, "type");
  const typeName = type !== undefined && repo.has(type) ? repo.name(type) : (repo.get<string | undefined>(element, "typeName") ?? "");
  return typeName ? `${repo.name(element)}: ${typeName}` : repo.name(element);
}

/** Apply edited text. Must run inside CommandManager.run(). */
export function applyText(repo: Repository, target: { view?: string; element?: string }, text: string): void {
  const { view, element } = target;
  if (element === undefined || !repo.has(element)) {
    if (view === undefined) throw new ModelError("편집할 대상이 없습니다.");
    repo.set(view, "text", text || undefined);
    return;
  }
  const mc = repo.data(element).mc;
  const set = (key: string) => repo.set(element, key, text.trim() || undefined);
  switch (mc) {
    case "Property": {
      const owner = repo.owner(element);
      if (owner !== undefined && repo.isKindOf(owner, "Association")) {
        const a = parseAttribute(text);
        repo.set(element, "name", a.name || undefined);
        return;
      }
      editMemberText(repo, element, text);
      return;
    }
    case "Port": {
      const colon = text.indexOf(":");
      repo.set(element, "name", (colon < 0 ? text : text.slice(0, colon)).trim());
      if (colon >= 0) setTypeByName(repo, element, text.slice(colon + 1).trim());
      return;
    }
    case "Operation": {
      const before = repo.name(element);
      editMemberText(repo, element, text);
      const after = repo.name(element);
      if (after !== before) renameOperation(repo, element, after);
      return;
    }
    case "EnumerationLiteral":
      editMemberText(repo, element, text);
      return;
    case "Lifeline":
      setLifelineText(repo, element, text);
      return;
    case "Message":
      setMessageText(repo, element, text);
      return;
    case "Transition":
      setTransitionText(repo, element, text);
      return;
    case "ControlFlow":
    case "ObjectFlow":
      set("guard");
      return;
    case "InstanceSpecification":
      setInstanceText(repo, element, text, (name) => findType(repo, name));
      return;
    case "Slot":
      set("value");
      return;
    case "Constraint":
    case "TimeConstraint":
    case "DurationConstraint":
      set("specification");
      return;
    case "StateInvariant":
      set("invariant");
      return;
    case "InteractionOperand":
      repo.set(element, "guard", text.trim());
      return;
    case "Comment":
      set("body");
      return;
    default:
      if (!repo.metaclassOf(element).features.has("name")) throw new ModelError("이름을 편집할 수 없는 요소입니다.");
      repo.set(element, "name", text.trim());
  }
}
