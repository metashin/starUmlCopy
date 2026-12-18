/** Korean and English UI text (FR-UI-07). Model messages from the engine stay Korean. */
import type { Language } from "./editor.ts";

const STRINGS = {
  file: ["파일", "File"],
  edit: ["편집", "Edit"],
  view: ["보기", "View"],
  model: ["모델", "Model"],
  arrange: ["정렬", "Arrange"],
  help: ["도움말", "Help"],
  toolbox: ["도구 상자", "Toolbox"],
  select: ["선택", "Select"],
  elements: ["요소", "Elements"],
  relationships: ["관계", "Relationships"],
  explorer: ["모델 탐색기", "Model Explorer"],
  properties: ["속성", "Properties"],
  format: ["서식", "Format"],
  validation: ["검증 결과", "Validation"],
  noSelection: ["선택한 요소가 없습니다.", "Nothing selected."],
  noDiagram: ["열린 다이어그램이 없습니다. 탐색기에서 다이어그램을 열거나 새로 만드세요.", "No diagram is open. Open one from the explorer or add a new one."],
  search: ["찾기", "Find"],
  commandPalette: ["명령 팔레트", "Command Palette"],
  shortcuts: ["단축키", "Keyboard Shortcuts"],
  about: ["FreeModeler 정보", "About FreeModeler"],
  recovery: ["복구", "Recovery"],
  close: ["닫기", "Close"],
  cancel: ["취소", "Cancel"],
  ok: ["확인", "OK"],
  add: ["추가", "Add"],
  remove: ["삭제", "Remove"],
  name: ["이름", "Name"],
  kind: ["종류", "Kind"],
  none: ["(없음)", "(none)"],
  newDiagram: ["새 다이어그램", "New Diagram"],
  addElement: ["요소 추가", "Add Element"],
  unsaved: ["저장하지 않은 변경이 있습니다. 계속할까요?", "There are unsaved changes. Continue?"],
  attributes: ["속성", "Attributes"],
  operations: ["오퍼레이션", "Operations"],
  literals: ["리터럴", "Literals"],
  parameters: ["파라미터", "Parameters"],
  stereotypes: ["스테레오타입", "Stereotypes"],
  taggedValues: ["태그 값", "Tagged Values"],
  diagram: ["다이어그램", "Diagram"],
  minimap: ["전체 보기", "Overview"],
  zoom: ["배율", "Zoom"],
  grid: ["그리드", "Grid"],
  snap: ["스냅", "Snap"],
  ready: ["준비", "Ready"],
  modified: ["수정됨", "Modified"],
  readOnly: ["읽기 전용", "Read-only"],
} as const;

export type StringKey = keyof typeof STRINGS;

let language: Language = "ko";

export function setLanguage(lang: Language): void {
  language = lang;
}

export function getLanguage(): Language {
  return language;
}

export function t(key: StringKey): string {
  return STRINGS[key][language === "ko" ? 0 : 1];
}

/** Pick the label of the current language from a [ko, en] pair. */
export function pick(ko: string, en: string): string {
  return language === "ko" ? ko : en;
}
