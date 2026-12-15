/**
 * Command Manager (docs/03 section 3.2).
 *
 * Every model change runs inside `run(label, fn)`. The primitive operations
 * the repository performs are recorded as one ChangeSet; undo applies their
 * inverses. Cost is proportional to the size of the change, not of the model.
 * If `fn` throws, everything it did is rolled back and the error is rethrown.
 */
import type { Op, Repository } from "../model/repository.ts";

export interface ChangeSet {
  readonly label: string;
  readonly ops: readonly Op[];
}

export interface ChangeEvent {
  readonly kind: "do" | "undo" | "redo";
  readonly label: string;
  /** Ids of elements created, deleted or modified (owners whose child lists changed included). */
  readonly changed: ReadonlySet<string>;
}

export type ChangeListener = (event: ChangeEvent) => void;

export class CommandManager {
  private readonly undoStack: ChangeSet[] = [];
  private readonly redoStack: ChangeSet[] = [];
  private readonly listeners = new Set<ChangeListener>();
  private depth = 0;
  private savedAt: ChangeSet | undefined = undefined;

  constructor(
    readonly repo: Repository,
    private readonly limit = 500,
  ) {}

  /** Run a change as one undo step. Nested calls join the outer step. */
  run<T>(label: string, fn: (repo: Repository) => T): T {
    if (this.depth > 0) return fn(this.repo);
    const ops: Op[] = [];
    this.repo.attachRecorder(ops);
    this.depth++;
    let result: T;
    try {
      result = fn(this.repo);
    } catch (error) {
      this.repo.attachRecorder(null);
      this.repo.revert(ops);
      throw error;
    } finally {
      this.depth--;
      this.repo.attachRecorder(null);
    }
    if (ops.length > 0) {
      const change = { label, ops };
      this.undoStack.push(change);
      if (this.undoStack.length > this.limit) this.undoStack.shift();
      this.redoStack.length = 0;
      this.emit("do", change);
    }
    return result;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | undefined {
    return this.undoStack.at(-1)?.label;
  }

  get redoLabel(): string | undefined {
    return this.redoStack.at(-1)?.label;
  }

  undo(): boolean {
    const change = this.undoStack.pop();
    if (!change) return false;
    this.repo.revert(change.ops);
    this.redoStack.push(change);
    this.emit("undo", change);
    return true;
  }

  redo(): boolean {
    const change = this.redoStack.pop();
    if (!change) return false;
    this.repo.replay(change.ops);
    this.undoStack.push(change);
    this.emit("redo", change);
    return true;
  }

  /** Remember the current state as saved (for the "modified" indicator). */
  markSaved(): void {
    this.savedAt = this.undoStack.at(-1);
  }

  get modified(): boolean {
    return this.undoStack.at(-1) !== this.savedAt;
  }

  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(kind: ChangeEvent["kind"], change: ChangeSet): void {
    const changed = new Set<string>();
    for (const op of change.ops) {
      if (op.op === "set" || op.op === "ext") changed.add(op.id);
      else if (op.op === "move") changed.add(op.id).add(op.from.owner).add(op.to.owner);
      else {
        changed.add(op.at.owner);
        for (const record of op.subtree) changed.add(record.id);
      }
    }
    for (const listener of this.listeners) listener({ kind, label: change.label, changed });
  }
}
