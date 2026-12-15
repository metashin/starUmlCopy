/**
 * Sequence modeling rules: interactions, lifelines, messages, combined fragments,
 * the link between messages and operations, and turning lifeline types into classes.
 * All changing functions must run inside CommandManager.run().
 *
 * Message order is the order of Interaction.message (FM: UML derives it from
 * occurrence specifications; see docs/04 section 10).
 */
import { ModelError } from "../errors.ts";
import type { Repository } from "../model/repository.ts";
import { addMember, createClassifier, findType, inheritedMembers, setTypeByName, uniqueName } from "./classes.ts";

export const CALL_SORTS = ["synchCall", "asynchCall", "asynchSignal"] as const;
export type MessageSort = "synchCall" | "asynchCall" | "asynchSignal" | "createMessage" | "deleteMessage" | "reply";

export interface SequenceDiagramParts {
  collaboration: string;
  interaction: string;
  diagram: string;
}

/** Collaboration → Interaction → sequence Diagram, in a package. */
export function createSequenceDiagram(repo: Repository, owner: string, name?: string): SequenceDiagramParts {
  const collaboration = repo.create("Collaboration", owner, "packagedElement", {
    name: uniqueName(repo, owner, "packagedElement", "Collaboration"),
  });
  const interaction = repo.create("Interaction", collaboration, "ownedBehavior", { name: "Interaction1" });
  const diagram = repo.create("Diagram", interaction, "ownedDiagram", {
    name: name ?? "SequenceDiagram1",
    kind: "sequence",
  });
  return { collaboration, interaction, diagram };
}

/** The interaction a sequence diagram shows (its owner). */
export function interactionOfDiagram(repo: Repository, diagram: string): string {
  const owner = repo.owner(diagram);
  if (owner === undefined || !repo.isKindOf(owner, "Interaction")) throw new ModelError("시퀀스 다이어그램이 상호작용에 속해 있지 않습니다.");
  return owner;
}

/** The nearest package (or project) above an element, where new classes go. */
export function namespaceOf(repo: Repository, id: string): string {
  let current: string | undefined = id;
  while (current !== undefined && !repo.isKindOf(current, "Package") && !repo.isKindOf(current, "Project")) current = repo.owner(current);
  return current ?? repo.rootId;
}

// ---------------------------------------------------------------- lifelines

function collaborationOf(repo: Repository, interaction: string): string | undefined {
  const owner = repo.owner(interaction);
  return owner !== undefined && repo.isKindOf(owner, "StructuredClassifier") ? owner : undefined;
}

/** The property a lifeline represents, created in the collaboration when missing. */
function roleOf(repo: Repository, lifeline: string, create: boolean): string | undefined {
  const role = repo.get<string | undefined>(lifeline, "represents");
  if (role !== undefined && repo.has(role)) return role;
  if (!create) return undefined;
  const collaboration = collaborationOf(repo, repo.owner(lifeline)!);
  if (collaboration === undefined) throw new ModelError("생명선의 역할을 둘 협력(Collaboration)이 없습니다.");
  const id = repo.create("Property", collaboration, "ownedAttribute", { name: repo.name(lifeline) });
  repo.set(lifeline, "represents", id);
  return id;
}

export function createLifeline(repo: Repository, interaction: string, name?: string, type?: string): string {
  const lifeline = repo.create("Lifeline", interaction, "lifeline", {
    name: name ?? uniqueName(repo, interaction, "lifeline", "Lifeline"),
  });
  const role = roleOf(repo, lifeline, collaborationOf(repo, interaction) !== undefined);
  if (role !== undefined && type) setTypeByName(repo, role, type);
  return lifeline;
}

/** Type of the lifeline: the classifier id (if any) and the name shown after the colon. */
export function lifelineType(repo: Repository, lifeline: string): { id?: string; name: string } {
  const role = roleOf(repo, lifeline, false);
  if (role === undefined) return { name: "" };
  const type = repo.get<string | undefined>(role, "type");
  if (type !== undefined && repo.has(type)) return { id: type, name: repo.name(type) };
  return { name: repo.get<string | undefined>(role, "typeName") ?? "" };
}

/** True when the type is only a name (no classifier in the model). */
export function lifelineTypeIsText(repo: Repository, lifeline: string): boolean {
  const type = lifelineType(repo, lifeline);
  return type.id === undefined && type.name !== "";
}

export function lifelineClassifier(repo: Repository, lifeline: string): string | undefined {
  const { id } = lifelineType(repo, lifeline);
  return id !== undefined && repo.isKindOf(id, "Classifier") ? id : undefined;
}

export function lifelineLabel(repo: Repository, lifeline: string): string {
  const type = lifelineType(repo, lifeline).name;
  return type ? `${repo.name(lifeline)}: ${type}` : repo.name(lifeline);
}

/** "name: Type", "name" or ": Type". */
export function setLifelineText(repo: Repository, lifeline: string, text: string): void {
  const colon = text.indexOf(":");
  const name = (colon < 0 ? text : text.slice(0, colon)).trim();
  const type = colon < 0 ? undefined : text.slice(colon + 1).trim();
  repo.set(lifeline, "name", name);
  const role = roleOf(repo, lifeline, type !== undefined && type !== "");
  if (role !== undefined) {
    repo.set(role, "name", name);
    if (type !== undefined) setTypeByName(repo, role, type);
  }
}

/** Give the lifeline a real classifier: the one with its type name, or a new one. */
export function makeLifelineClassifier(repo: Repository, lifeline: string, kind: "Class" | "Interface" = "Class"): string {
  const existing = lifelineClassifier(repo, lifeline);
  if (existing !== undefined) return existing;
  const name = lifelineType(repo, lifeline).name || repo.name(lifeline);
  if (!name) throw new ModelError("생명선에 이름이나 타입이 없어 클래스를 만들 수 없습니다.");
  const classifier = findType(repo, name) ?? createClassifier(repo, kind, namespaceOf(repo, lifeline), name);
  const role = roleOf(repo, lifeline, true)!;
  repo.set(role, "type", classifier);
  repo.set(role, "typeName", undefined);
  return classifier;
}

// ---------------------------------------------------------------- messages

export function createMessage(
  repo: Repository,
  interaction: string,
  sender: string,
  receiver: string,
  sort: MessageSort = "synchCall",
  options: { name?: string; index?: number; connector?: string } = {},
): string {
  for (const lifeline of [sender, receiver]) {
    if (!repo.isKindOf(lifeline, "Lifeline") || repo.owner(lifeline) !== interaction) {
      throw new ModelError("메시지는 같은 상호작용의 생명선 사이에만 보낼 수 있습니다.");
    }
  }
  if ((sort === "createMessage" || sort === "deleteMessage") && sender === receiver) {
    throw new ModelError("생성·소멸 메시지는 다른 생명선으로 보내야 합니다.");
  }
  const name = options.name ?? (sort === "reply" || sort === "createMessage" || sort === "deleteMessage" ? "" : uniqueName(repo, interaction, "message", "message"));
  const connector = options.connector !== undefined ? { connector: options.connector } : {};
  return repo.create("Message", interaction, "message", { name, sender, receiver, messageSort: sort, ...connector }, options.index);
}

/** Put a message at another position in the sequence. */
export function moveMessage(repo: Repository, message: string, index: number): void {
  repo.move(message, repo.owner(message)!, "message", index);
}

/** 1-based sequence numbers of the messages of an interaction. */
export function messageNumbers(repo: Repository, interaction: string): Map<string, number> {
  return new Map(repo.children(interaction, "message").map((m, i) => [m, i + 1]));
}

export function receiverClassifier(repo: Repository, message: string): string | undefined {
  const receiver = repo.get<string | undefined>(message, "receiver");
  return receiver !== undefined && repo.has(receiver) ? lifelineClassifier(repo, receiver) : undefined;
}

/** Operations the message may call: the receiver's own and inherited ones. */
export function availableOperations(repo: Repository, message: string): Array<{ operation: string; from: string }> {
  const classifier = receiverClassifier(repo, message);
  if (classifier === undefined) return [];
  return [
    ...repo.children(classifier, "ownedOperation").map((operation) => ({ operation, from: classifier })),
    ...inheritedMembers(repo, classifier)
      .filter(({ member }) => repo.data(member).mc === "Operation")
      .map(({ member, from }) => ({ operation: member, from })),
  ];
}

function isCall(repo: Repository, message: string): boolean {
  return (CALL_SORTS as readonly string[]).includes(repo.get<string>(message, "messageSort"));
}

/** Link the message to an operation (its name follows the operation), or unlink with undefined. */
export function setSignature(repo: Repository, message: string, operation: string | undefined): void {
  if (operation !== undefined) {
    if (!availableOperations(repo, message).some((o) => o.operation === operation)) {
      throw new ModelError("받는 생명선의 클래스에 없는 오퍼레이션입니다.");
    }
    repo.set(message, "name", repo.name(operation));
  }
  repo.set(message, "signature", operation);
}

/** Create an operation named after the message in the receiver's class and link it. */
export function createOperationForMessage(repo: Repository, message: string): string {
  const classifier = receiverClassifier(repo, message);
  if (classifier === undefined) throw new ModelError("받는 생명선의 타입이 클래스여야 오퍼레이션을 만들 수 있습니다.");
  const name = repo.name(message).trim();
  if (!name) throw new ModelError("메시지 이름이 없어 오퍼레이션을 만들 수 없습니다.");
  const operation = addMember(repo, classifier, "Operation", name);
  repo.set(message, "signature", operation);
  return operation;
}

/**
 * Keep the message linked to the receiver's operation of the same name:
 * link when a matching operation exists, unlink when the name no longer matches.
 */
export function linkMessageOperation(repo: Repository, message: string): string | undefined {
  const name = repo.name(message);
  const current = repo.get<string | undefined>(message, "signature");
  if (current !== undefined && repo.has(current) && repo.name(current) === name) return current;
  const match = name && isCall(repo, message) ? availableOperations(repo, message).find((o) => repo.name(o.operation) === name) : undefined;
  repo.set(message, "signature", match?.operation);
  return match?.operation;
}

export interface MessageText {
  assignmentTarget: string;
  name: string;
  argumentText: string;
}

/** "result = name(args)", "name(args)" or "name". */
export function parseMessageText(text: string): MessageText {
  const m = /^\s*(?:(?<target>[^=()]+?)\s*=\s*)?(?<name>[^()]*?)\s*(?:\((?<args>.*)\))?\s*$/.exec(text);
  if (!m?.groups) throw new ModelError(`메시지 형식을 이해할 수 없습니다: '${text}' (예: token = login(id, pw))`);
  return { assignmentTarget: m.groups.target?.trim() ?? "", name: m.groups.name ?? "", argumentText: m.groups.args?.trim() ?? "" };
}

export function setMessageText(repo: Repository, message: string, text: string): void {
  const parsed = parseMessageText(text);
  repo.set(message, "name", parsed.name);
  repo.set(message, "argumentText", parsed.argumentText || undefined);
  repo.set(message, "assignmentTarget", parsed.assignmentTarget || undefined);
  linkMessageOperation(repo, message);
}

/** "token = login(id, pw)"; linked messages show their parentheses even without arguments. */
export function messageText(repo: Repository, message: string): string {
  const target = repo.get<string | undefined>(message, "assignmentTarget");
  const args = repo.get<string | undefined>(message, "argumentText");
  const linked = repo.get<string | undefined>(message, "signature") !== undefined;
  let text = repo.name(message);
  if (args || linked) text += `(${args ?? ""})`;
  return target ? `${target} = ${text}` : text;
}

/** Rename an operation and every message that calls it. */
export function renameOperation(repo: Repository, operation: string, name: string): void {
  repo.set(operation, "name", name);
  for (const { id, key } of repo.referrers(operation)) {
    if (key === "signature" && repo.data(id).mc === "Message") repo.set(id, "name", name);
  }
}

export interface ClassesFromSequences {
  classes: number;
  lifelines: number;
  operations: number;
  messages: number;
}

/**
 * Turn lifeline types that are only names into classes, and calls received by
 * those classes into linked operations. Replies, create and destroy messages
 * and untyped lifelines are left alone.
 */
export function classesFromSequences(repo: Repository, interactions?: readonly string[]): ClassesFromSequences {
  const counts = { classes: 0, lifelines: 0, operations: 0, messages: 0 };
  for (const interaction of interactions ?? [...repo.ofKind("Interaction")]) {
    for (const lifeline of repo.children(interaction, "lifeline")) {
      if (!lifelineTypeIsText(repo, lifeline)) continue;
      const before = repo.size;
      makeLifelineClassifier(repo, lifeline);
      if (repo.size > before) counts.classes++;
      counts.lifelines++;
    }
    for (const message of repo.children(interaction, "message")) {
      const signature = repo.get<string | undefined>(message, "signature");
      if (!isCall(repo, message) || !repo.name(message).trim() || (signature !== undefined && repo.has(signature))) continue;
      if (receiverClassifier(repo, message) === undefined) continue;
      if (linkMessageOperation(repo, message) === undefined) {
        createOperationForMessage(repo, message);
        counts.operations++;
      }
      counts.messages++;
    }
  }
  return counts;
}

// ---------------------------------------------------------------- combined fragments

export function createFragment(repo: Repository, interaction: string, operator = "alt", operands = 2, index?: number): string {
  const fragment = repo.create("CombinedFragment", interaction, "fragment", { name: "", interactionOperator: operator }, index);
  for (let i = 0; i < Math.max(1, operands); i++) repo.create("InteractionOperand", fragment, "operand", { name: "", guard: "" });
  return fragment;
}

/** One guard per operand; operands are added or removed to match, keeping ids by position. */
export function setOperandGuards(repo: Repository, fragment: string, guards: readonly string[]): void {
  const wanted = guards.length ? guards : [""];
  const operands = repo.children(fragment, "operand");
  wanted.forEach((guard, i) => {
    const id = operands[i] ?? repo.create("InteractionOperand", fragment, "operand", { name: "" });
    repo.set(id, "guard", guard);
  });
  repo.delete(...operands.slice(wanted.length));
}
