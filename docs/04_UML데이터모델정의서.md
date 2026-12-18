# 04. UML 데이터 모델 정의서 (5단계)

## 1. 현재 상태와 문제

현재 MVP의 내부 모델(`freemodeler/model/core.py`)은 `.mdj` 파일의 JSON 구조를 그대로 메모리에 올린 범용 트리입니다.

- 타입 이름(`UMLClass`, `UMLClassView`…), 속성 이름(`ownedElements`, `_parent`…), 뷰의 세부 구조(이름 칸·속성 칸 하위 뷰)가 모두 `.mdj`와 같습니다.
- 장점은 `.mdj`를 무손실로 읽고 쓸 수 있다는 점입니다.
- 문제는 요청서의 다음 요구를 충족하지 못한다는 점입니다.
  - 2장 "데이터 모델은 독립적으로 설계" / 3.3 "자체 프로젝트 파일 포맷 지원"
  - 6장 "UML 모델 데이터와 화면 표시용 데이터 분리": 지금은 뷰 데이터 구조도 `.mdj` 설계를 따릅니다.
- 메타모델 정의가 없어서 요소마다 허용되는 속성·소유 관계를 코드 곳곳에서 따로 검사합니다.

그래서 아래와 같이 **UML 2.5.1 메타모델을 기준으로 내부 모델을 새로 정의하고**, `.mdj`와 `.uml`은 변환 어댑터로만 다룹니다 (결정 D2, 2026-12-14 확정).

## 2. 설계 원칙

1. 메타클래스 이름과 속성 이름은 **OMG UML 2.5.1 명세의 이름**을 씁니다 (`Class`, `Property`, `ownedAttribute`, `memberEnd`…). 표준 이름이므로 특정 제품에 종속되지 않습니다.
2. 1.0에서 쓰는 메타클래스만 정의합니다(약 90개). 명세의 나머지 메타클래스는 필요할 때 추가합니다.
3. 모델(semantic)과 표기(notation)를 다른 저장소에 둡니다. 표기 데이터는 모델 요소를 id로만 참조합니다.
4. 파생 정보(상속 받은 멤버, 메시지 번호, 레이블 위치 기본값)는 저장하지 않고 계산합니다.

## 3. 메타모델 정의 방식

메타클래스는 TypeScript 선언으로 등록합니다(`packages/core/model/metamodel/`). 명세의 상속 구조를 따르고, 속성마다 종류와 다중성을 가집니다.

```ts
// 예시 (설계 초안)
export const NamedElement = meta("NamedElement", {
  abstract: true, supers: [Element],
  attrs: { name: str(), visibility: enumOf(VisibilityKind, "public") },
});
export const Classifier = meta("Classifier", {
  abstract: true, supers: [Namespace, Type],
  attrs: { isAbstract: bool(false) },
  refs: { generalization: contains("Generalization", { many: true }) },
});
export const Class = meta("Class", {
  supers: [EncapsulatedClassifier, BehavioredClassifier],
  attrs: { isActive: bool(false) },
  refs: {
    ownedAttribute: contains("Property", { many: true, ordered: true }),
    ownedOperation: contains("Operation", { many: true, ordered: true }),
    interfaceRealization: contains("InterfaceRealization", { many: true }),
  },
});
```

| 속성 종류 | 의미 | 저장 방법 |
|---|---|---|
| `attr` | 값(문자열·수·불리언·열거) | 요소의 속성 값 |
| `contains` | 소유(합성). 소유된 요소는 소유자와 함께 삭제 | 자식 요소의 `owner` + `role` + 순서 |
| `ref` | 참조(소유 아님) | 대상 id. 대상이 삭제되면 Model Engine이 참조를 정리 |

Model Engine은 이 정의로 다음을 자동 처리합니다.

- 생성·변경 시 타입·다중성 검사
- 소유자 삭제 시 하위 요소 연쇄 삭제, 참조 정리
- 속성 편집기 자동 생성(사람이 정한 표시 순서·레이블은 별도 표로 관리)

## 4. 1.0 메타클래스 범위

| 영역 (명세 장) | 메타클래스 |
|---|---|
| 공통 (7) | Element, NamedElement, Namespace, PackageableElement, Comment, Constraint, Dependency, Abstraction, Realization, Usage |
| 값·다중성 (8) | LiteralString/Integer/Boolean/Real/Null/UnlimitedNatural, OpaqueExpression, MultiplicityElement(lower, upper, isOrdered, isUnique) |
| 분류자 (9~10) | Classifier, Class, Interface, DataType, PrimitiveType, Enumeration, EnumerationLiteral, Signal, Property, Operation, Parameter, Generalization, InterfaceRealization, Association, AssociationClass, InstanceSpecification, Slot |
| 구조 (11) | Component, Port, Connector, ConnectorEnd, Collaboration, ComponentRealization |
| 패키지·프로파일 (12) | Model, Package, PackageImport, PackageMerge, Profile, Stereotype, Extension, ProfileApplication |
| 행위 공통 (13) | Behavior, OpaqueBehavior, Trigger, CallEvent, SignalEvent, TimeEvent, ChangeEvent |
| 상태 머신 (14) | StateMachine, Region, State, FinalState, Pseudostate(kind), Transition |
| 활동 (15~16) | Activity, ActivityPartition, ControlFlow, ObjectFlow, InitialNode, ActivityFinalNode, FlowFinalNode, DecisionNode, MergeNode, ForkNode, JoinNode, OpaqueAction, CallBehaviorAction, CallOperationAction, SendSignalAction, AcceptEventAction, CentralBufferNode, DataStoreNode, InputPin, OutputPin |
| 상호작용 (17) | Interaction, Lifeline, Message, MessageOccurrenceSpecification, ExecutionSpecification, CombinedFragment, InteractionOperand, InteractionUse, Gate, StateInvariant, DurationConstraint, TimeConstraint |
| 유스케이스 (18) | Actor, UseCase, Include, Extend, ExtensionPoint |
| 배치 (19) | Node, Device, ExecutionEnvironment, Artifact, Deployment, CommunicationPath, Manifestation |

명세를 따르면서 MVP와 달라지는 주요 부분은 다음과 같습니다.

| 항목 | MVP (`.mdj` 구조) | 새 모델 (UML 2.5.1) |
|---|---|---|
| 연관 끝 | 전용 타입 `UMLAssociationEnd` | `Property` 2개가 `Association.memberEnd`. 탐색 가능 여부는 끝 Property를 클래스가 소유하는지(`ownedAttribute`) 또는 연관이 소유하는지(`ownedEnd`)와 `navigableOwnedEnd`로 표현 |
| 다중성 | 문자열 `"0..*"` | `lower`(정수), `upper`(정수, `*`는 -1) |
| 메시지 순서 | 생명선과 메시지 목록 순서 | `MessageOccurrenceSpecification`의 순서(`Interaction.fragment`)로 표현, 번호는 계산 |
| 스테레오타입 | 문자열 또는 참조 | `ProfileApplication`과 스테레오타입 적용 기록(태그 값 포함) |

## 5. 표기(뷰) 모델

다이어그램 데이터는 모델과 분리된 독자적인 단순 구조를 씁니다.

| 타입 | 주요 속성 | 설명 |
|---|---|---|
| `Diagram` | id, kind(`class`, `sequence`, `usecase`…), name, context(모델 요소 id), style 기본값 | 다이어그램 하나 |
| `Shape` | id, element, notation(예: `class.box`, `interface.ball`), x, y, w, h, options(칸 숨김 등), style | 노드 도형 |
| `Edge` | id, element, source(Shape id), target(Shape id), points(꺾임점), routing(`straight`/`orthogonal`/`curved`), style | 연결선 |
| `Label` | id, parent(Shape/Edge id), role(`name`, `sourceRole`…), dx, dy | **위치를 옮긴 레이블만** 저장. 나머지는 표기 모듈이 계산 |

- 같은 모델 요소를 가리키는 `Shape`가 여러 다이어그램에 있을 수 있습니다(FR-EDT-16).
- 다이어그램에서만 지우기는 `Shape`/`Edge`만 지우고, 모델에서 지우기는 요소를 지운 뒤 그 요소를 가리키는 모든 뷰를 지웁니다.
- `style`은 `fill`, `line`, `text`, `font`, `lineWidth`만 둡니다. 지정하지 않은 값은 다이어그램 기본값 → 테마 순서로 정합니다.

## 6. 자체 파일 형식 `.fmproj`

UTF-8 JSON 문서 하나입니다. 모델 요소를 **평평한 목록**으로 저장하고 소유 관계는 `owner`·`role`로 나타냅니다.
중첩 트리 방식보다 버전 관리 diff를 읽기 쉽고, 부분 읽기와 검증이 단순합니다.

```json
{
  "format": "freemodeler-project",
  "version": 1,
  "metamodel": "uml-2.5.1/fm-1",
  "info": { "name": "CCTV", "created": "2026-12-14T10:00:00Z", "tool": "FreeModeler 1.0" },
  "elements": [
    { "id": "m1", "mc": "Model", "name": "Model" },
    { "id": "c1", "mc": "Class", "owner": "m1", "role": "packagedElement", "name": "Camera" },
    { "id": "p1", "mc": "Property", "owner": "c1", "role": "ownedAttribute",
      "name": "id", "visibility": "private", "type": "t1", "lower": 1, "upper": 1 }
  ],
  "diagrams": [
    { "id": "d1", "kind": "class", "name": "Main", "context": "m1",
      "views": [ { "id": "v1", "t": "Shape", "element": "c1", "notation": "class.box",
                   "x": 40, "y": 40, "w": 160, "h": 90 } ] }
  ],
  "ext": {}
}
```

- 목록 순서가 곧 같은 `owner`·`role` 안의 순서입니다.
- `ext`: 플러그인 데이터와 외부 형식에서 가져온 해석하지 못한 데이터를 보관합니다.
- 버전이 오르면 `io/migrations/`의 변환 함수를 차례로 적용합니다. 더 높은 버전 파일은 읽기 전용으로 열고 경고합니다.
- 저장은 임시 파일에 쓴 뒤 이름을 바꾸는 방식으로 합니다(NFR-02). 자동 저장은 `.fmproj.autosave`에 씁니다.

## 7. `.mdj` 어댑터 (가져오기/내보내기)

기존 `.mdj` 사용자를 위한 상호운용 기능입니다. 파일에서 보이는 공개 JSON 구조만 읽고 씁니다.

| `.mdj` | 내부 모델 |
|---|---|
| `Project`, `UMLModel`, `UMLPackage` | 프로젝트 정보, `Model`, `Package` |
| `UMLClass`, `UMLInterface`, `UMLEnumeration`, `UMLDataType`, `UMLSignal` | 같은 이름의 UML 메타클래스 |
| `UMLAttribute` / `UMLOperation` / `UMLParameter` | `Property` / `Operation` / `Parameter` |
| `UMLAssociation` + `end1`/`end2` | `Association` + `memberEnd` Property 2개 |
| `UMLGeneralization`, `UMLInterfaceRealization`, `UMLDependency` | 같은 이름의 UML 메타클래스 |
| `UMLCollaboration`, `UMLInteraction`, `UMLLifeline`, `UMLMessage`, `UMLCombinedFragment`, `UMLInteractionOperand` | `Collaboration`, `Interaction`, `Lifeline`, `Message`(+발생 명세), `CombinedFragment`, `InteractionOperand` |
| `UML*Diagram` 과 하위 뷰 | `Diagram` + `Shape`/`Edge`/`Label` |

- 어댑터가 모르는 요소와 속성은 `ext.mdj`에 원본 JSON을 보관합니다. 다시 `.mdj`로 내보낼 때 그대로 되돌려 넣어 MVP의 무손실 저장을 유지합니다.
- 요소 id는 가져온 값을 그대로 씁니다. 새로 만드는 요소는 UUID를 씁니다.
- Python 프로토타입의 `tests/test_mdj.py`(무손실 왕복) 시나리오를 TypeScript 어댑터의 회귀 테스트로 옮깁니다.

## 8. `.uml` 어댑터 (StarUML 1.x 파일 가져오기/내보내기)

`.mdj` 이전의 StarUML 1.x는 프로젝트를 `.uml` 확장자의 XML 파일로 저장했습니다. 이 파일을 가진 사용자를 위한 상호운용 기능입니다 (2026-12-14 결정: 가져오기/내보내기, 기본 저장 형식은 `.fmproj`).

### 8.1 지식재산권 원칙

- StarUML 1.x는 과거에 소스가 공개되었던 프로그램입니다. **그 소스코드는 열람하지도, 참고하지도 않습니다.** GPL 계열 코드가 섞이면 MIT로 배포할 수 없습니다.
- 형식은 **사용자가 제공한 실제 `.uml` 파일에 보이는 XML 구조**만 보고 구현합니다. `.mdj`와 같은 원칙입니다.
- 샘플 파일은 개인 정보와 업무 내용을 지운 것만 시험 자료로 저장소에 넣습니다.

### 8.2 구현 방식

| 항목 | 방식 |
|---|---|
| 읽기 | 표준 XML 파서로 요소 트리를 읽고, 요소 종류별 변환 표로 내부 메타클래스로 바꿉니다. 클래스·인터페이스·관계·멤버, 시퀀스 요소, 다이어그램 도형 위치를 우선 지원합니다. |
| 모르는 요소 | `ext.uml`에 원본 XML 조각을 보관합니다. 다시 `.uml`로 내보낼 때 되돌려 넣습니다. 화면에는 "가져오지 못한 요소 N개"로 알립니다. |
| 쓰기 | 가져온 파일과 같은 구조로 씁니다. 새로 만든 요소는 가져온 파일에서 확인된 구조만 써서 만듭니다. 확인되지 않은 요소는 내보내지 않고 목록으로 알립니다. |
| 시험 | 샘플 파일 왕복(가져오기 → 내보내기 → 가져오기) 결과 비교 |

### 8.3 필요한 자료

- **실제 StarUML 1.x `.uml` 샘플 파일이 필요합니다.** 클래스 다이어그램과 시퀀스 다이어그램이 들어 있는 파일이 각각 하나 이상 있으면 변환 표를 만들 수 있습니다.
- 샘플을 받기 전에는 `.uml` 어댑터 구현을 시작하지 않습니다. 형식을 추측해서 만들면 실제 파일과 맞지 않을 위험이 큽니다.

## 9. 모델 제약 (Validation Engine 규칙 예시)

| 규칙 ID | 내용 (UML 2.5.1 근거) | 수준 |
|---|---|---|
| VAL-CLS-01 | 일반화에 순환이 없어야 함 (Classifier::no_cycles_in_generalization) | 오류 |
| VAL-CLS-02 | 다중성 lower ≤ upper, lower ≥ 0 (MultiplicityElement::upper_ge_lower) | 오류 |
| VAL-CLS-03 | 인터페이스 실체화의 대상은 Interface | 오류 |
| VAL-CLS-04 | 같은 네임스페이스 안에서 이름 중복 (NamedElement 구별 가능성) | 경고 |
| VAL-ASC-01 | 연관의 끝은 2개 이상, 합성 끝은 다중성 상한 1 이하 | 오류 |
| VAL-SEQ-01 | 메시지의 송수신 생명선이 같은 상호작용에 속함 | 오류 |
| VAL-SEQ-02 | 연결된 오퍼레이션이 수신 생명선 타입(또는 상위)에 있음 | 경고 |
| VAL-STM-01 | 초기 의사 상태의 나가는 전이는 하나이고 트리거가 없음 | 오류 |
| VAL-ACT-01 | 분기 노드는 들어오는 흐름 하나 | 오류 |
| VAL-UC-01 | include/extend는 유스케이스끼리만 | 오류 |

## 10. 구현 현황과 UML 명세와의 차이 (2026-12-14, P1~P7)

구현 위치: `packages/core/src/model/uml.ts`(클래스·시퀀스 메타클래스), `model/uml-diagrams.ts`(나머지 12종 다이어그램의 메타클래스), `model/repository.ts`(저장소), `io/fmproj.ts`, `io/mdj.ts`, `uml/classes.ts`·`uml/sequence.ts`·`uml/elements.ts`(모델 규칙), `diagram/kinds.ts`(다이어그램 종류·도구·표기), `diagram/diagrams.ts`(다이어그램 조작 규칙), `validate/validate.ts`(검증 규칙).

UML 2.5.1과 다르게 단순화하거나 추가한 부분은 코드에 `FM:`으로 표시했습니다.

| 항목 | UML 2.5.1 | FreeModeler |
|---|---|---|
| 루트 | 없음 | `Project` (확장) |
| 다이어그램 소유 | 없음 | `Namespace.ownedDiagram` (확장) |
| 관계 소유 | 패키지가 소유 | 분류자도 `ownedRelationship`으로 소유 가능 (기존 파일 배치 유지) |
| 이름뿐인 타입 | 없음 | `TypedElement.typeName` (같은 이름의 Type이 없을 때) |
| 기본값·가드·인자 | ValueSpecification / Constraint | 문자열 (`defaultValue`, `guard`, `argumentText`) |
| 연관 끝 소유 | 클래스 소유 또는 `ownedEnd` | 항상 `ownedEnd` 두 개. 탐색 가능성은 `navigability`(unspecified/navigable/nonnavigable) |
| Generalization.specific | 소유자에서 파생 | 저장함 |
| Dependency client/supplier | 1..* | 하나씩 |
| 메시지 송수신 | MessageOccurrenceSpecification | `sender`/`receiver` 생명선 참조. 발생 명세는 P4(실행 명세·게이트·ref와 함께)에서 도입 |
| 메시지 순서 | 발생 명세의 생명선별 순서 | `Interaction.message` 목록 순서. 다이어그램에서 메시지를 끌면 높이 순으로 목록을 다시 정렬 |
| 생명선 타입 | `represents`(Property)의 type | 같음. 역할 Property는 Interaction을 소유한 Collaboration에 둠 |
| 해석하지 못한 외부 요소 | 없음 | `Opaque` (원본 보존) |
| 커넥터 끝의 역할 | `ConnectorEnd.role` | `ConnectorEnd.endRole` — `role`은 파일 형식이 소유 역할 이름으로 쓰는 예약어라 이름을 바꿈 |
| 링크 | InstanceSpecification(분류자가 Association) | 전용 `Link`(source/target 인스턴스, 선택 사항 `association`) (확장) |
| 객체 노드 | `ObjectNode`는 추상 | 구체 메타클래스로 사용 (CentralBuffer·DataStore·ActivityParameterNode는 하위 종류) |
| 동작 본문 | `entry`/`doActivity`/`exit`, 전이 `effect`·`trigger`가 Behavior·Trigger 요소 | 문자열. 전이는 `trigger [guard] / effect` 한 줄로 편집 |
| 메타클래스 참조 | `ElementImport`로 UML 메타클래스 가져오기 | `MetaclassReference`(이름만 가진 요소) (확장). `Extension.metaclass`가 이를 가리킴 |
| 스테레오타입 적용 | 스테레오타입 인스턴스 | `Element.appliedStereotype`(참조 목록) + `Element.taggedValue`(이름→값 JSON). 적용 시 `Extension` 메타클래스 이름으로 대상 종류를 검사 |
| 타이밍 다이어그램 | 생명선의 StateInvariant·발생 명세 | `StateInvariant.time`(가로 위치)과 `invariant`(상태 이름) (확장 속성) |
| 상태 머신 문맥 | 분류자의 행위 | 같음. 다이어그램을 만들면 `StateMachine`과 기본 영역(`Region1`)을 함께 만듦 |
| 다이어그램 서식 | 없음 | `Diagram.style`, `Shape.style`/`Edge.style` (`fill`, `line`, `text`, `fontFamily`, `fontSize`, `bold`, `italic`, `lineWidth`) |

**`.mdj`로 내보낼 수 없는 것:** `.mdj` 어댑터는 실제 파일에서 확인한 구조(클래스·시퀀스 다이어그램과 그 요소)만 씁니다.
나머지 12종 다이어그램과 FreeModeler 확장 요소(위 표)는 파일 구조를 추측해 쓰지 않고 내보내기에서 빼며, 빠진 종류와 개수를 경고로 알려 줍니다.
이런 모델은 `.fmproj`로 저장해야 모두 보존됩니다. 실제 샘플을 받으면 종류별로 넓힙니다.

**집합(◇/◆) 위치 변환:** UML 2.5.1(11.5.4)은 집합 종류를 **부분 쪽 끝**에 두고, 마름모는 그 반대편(전체 쪽)에 그립니다.
`.mdj`는 마름모가 그려지는 **전체 쪽 끝**에 집합 종류를 둡니다. 어댑터가 두 끝 사이에서 값을 옮깁니다.
이 해석은 프로토타입이 만든 파일 기준입니다. 다른 도구로 만든 실제 파일로 확인해야 합니다.

**타입 이름 찾기:** UML 2.5.1에서 Interaction 등 Behavior는 Class의 하위 종류입니다. 사용자가 입력한 타입 이름(속성 타입, 생명선 타입)은 Behavior·Collaboration·Association을 제외한 분류자에서만 찾습니다.

**새로 만든 도형의 `.mdj` 하위 뷰:** 파일에서 보이는 구조대로 이름 칸·멤버 칸, 생명선 줄기(`UMLLinePartView`), 메시지·연관 라벨을 함께 씁니다. 하위 뷰 id는 `<뷰 id>-<이름>`으로 정해져 있어 다시 저장해도 같은 파일이 나옵니다. 메시지 선의 끝은 생명선 줄기에 연결하고, 읽을 때는 생명선 도형으로 되돌립니다.

## 11. 기술적 제약

- 연관 끝을 `Property`로 바꾸면 클래스의 `ownedAttribute`와 연관 끝이 같은 종류가 됩니다. 속성 편집기와 클래스 상자 표시에서 둘을 구분하는 규칙을 표기 모듈에 둡니다.
- `.mdj` → 내부 모델 → `.mdj` 왕복에서 순서·id·모르는 속성을 모두 보존해야 하므로, 어댑터는 원본 위치 정보를 `ext.mdj`에 함께 둡니다.
- 큰 모델에서 참조 정리를 빠르게 하려고, Model Engine은 "이 요소를 참조하는 요소" 역인덱스를 유지합니다.
