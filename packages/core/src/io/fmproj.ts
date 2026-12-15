/**
 * Native project file .fmproj (docs/04_UML데이터모델정의서.md, section 6).
 *
 * Model elements are written as a flat list in document order; ownership is
 * given by owner/role and the list order. Diagrams and their views are written
 * separately under "diagrams". References are plain id strings.
 */
import { ModelError } from "../errors.ts";
import { findMetaclass } from "../model/metamodel.ts";
import { type ElementData, Repository } from "../model/repository.ts";
import { PROJECT_FORMAT } from "./format.ts";

interface FileRecord {
  id: string;
  mc: string;
  owner?: string;
  role?: string;
  ext?: Record<string, unknown>;
  [prop: string]: unknown;
}

interface FileDiagram extends FileRecord {
  /** Id of the namespace the diagram belongs to. */
  context: string;
  views: FileRecord[];
}

interface ProjectFile {
  format: string;
  version: number;
  metamodel: string;
  info: { name: string; tool: string; saved?: string };
  elements: FileRecord[];
  diagrams: FileDiagram[];
  ext?: Record<string, unknown>;
}

export interface ReadResult {
  repository: Repository;
  /** True when the file was written by a newer FreeModeler: open it, but do not save over it. */
  readOnly: boolean;
  warnings: string[];
}

/** Changes the layout of older files to the current version (index = version it upgrades from). */
const MIGRATIONS: Record<number, (doc: ProjectFile) => ProjectFile> = {};

export function writeProject(repo: Repository, options: { tool?: string; now?: Date } = {}): string {
  const records = repo.snapshot();
  const elements: FileRecord[] = [];
  const diagrams: FileDiagram[] = [];
  const diagramOf = new Map<string, FileDiagram>();
  for (const data of records) {
    const record = toRecord(data);
    if (data.mc === "Diagram") {
      const { owner, role, ...rest } = record;
      const diagram: FileDiagram = { ...rest, context: owner!, ...(role !== "ownedDiagram" ? { role } : {}), views: [] };
      diagrams.push(diagram);
      diagramOf.set(data.id, diagram);
    } else if (findMetaclass(data.mc)?.notation) {
      let diagramId = data.owner!;
      while (!diagramOf.has(diagramId)) diagramId = repo.owner(diagramId)!;
      const diagram = diagramOf.get(diagramId)!;
      const { owner, role, ...rest } = record;
      diagram.views.push({ ...rest, ...(owner !== diagramId || role !== "views" ? { owner, role } : {}) });
    } else {
      elements.push(record);
    }
  }
  const doc: ProjectFile = {
    format: PROJECT_FORMAT.name,
    version: PROJECT_FORMAT.version,
    metamodel: PROJECT_FORMAT.metamodel,
    info: {
      name: repo.name(repo.rootId),
      tool: options.tool ?? "FreeModeler",
      ...(options.now ? { saved: options.now.toISOString() } : {}),
    },
    elements,
    diagrams,
  };
  return JSON.stringify(doc, null, 2) + "\n";
}

function toRecord(data: ElementData): FileRecord {
  return {
    id: data.id,
    mc: data.mc,
    ...(data.owner !== undefined ? { owner: data.owner, role: data.role! } : {}),
    ...data.props,
    ...(data.ext && Object.keys(data.ext).length ? { ext: data.ext } : {}),
  };
}

export function readProject(text: string): ReadResult {
  let doc: ProjectFile;
  try {
    doc = JSON.parse(text) as ProjectFile;
  } catch (error) {
    throw new ModelError(`프로젝트 파일을 읽을 수 없습니다 (JSON 오류: ${(error as Error).message}).`);
  }
  if (doc?.format !== PROJECT_FORMAT.name) throw new ModelError("FreeModeler 프로젝트 파일(.fmproj)이 아닙니다.");
  if (!Number.isInteger(doc.version) || doc.version < 1) throw new ModelError("프로젝트 파일의 버전 정보가 잘못되었습니다.");
  const warnings: string[] = [];
  const readOnly = doc.version > PROJECT_FORMAT.version;
  if (readOnly) {
    warnings.push(`더 새로운 FreeModeler(형식 버전 ${doc.version})로 저장한 파일입니다. 읽기 전용으로 엽니다.`);
  }
  for (let v = doc.version; v < PROJECT_FORMAT.version; v++) {
    const migrate = MIGRATIONS[v];
    if (!migrate) throw new ModelError(`형식 버전 ${v} 파일을 변환할 방법이 없습니다.`);
    doc = migrate(doc);
  }
  if (!Array.isArray(doc.elements) || !Array.isArray(doc.diagrams)) throw new ModelError("프로젝트 파일 구조가 잘못되었습니다.");

  const records: ElementData[] = doc.elements.map(fromRecord);
  // Diagrams are placed after the model elements; ownership is restored from context/role.
  for (const diagram of doc.diagrams) {
    const { context, views, role, ...rest } = diagram;
    records.push(fromRecord({ ...rest, owner: context, role: role ?? "ownedDiagram" }));
    for (const view of views ?? []) {
      records.push(fromRecord({ ...view, owner: view.owner ?? diagram.id, role: view.role ?? "views" }));
    }
  }
  return { repository: Repository.fromElements(records), readOnly, warnings };
}

function fromRecord(record: FileRecord): ElementData {
  const { id, mc, owner, role, ext, ...props } = record;
  if (typeof id !== "string" || typeof mc !== "string") throw new ModelError("요소에 id 또는 종류(mc)가 없습니다.");
  return {
    id,
    mc,
    ...(owner !== undefined ? { owner, role: role! } : {}),
    props,
    children: {},
    ...(ext ? { ext } : {}),
  };
}
