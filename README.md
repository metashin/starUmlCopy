# FreeModeler

무료 오픈소스 UML 2.5.1 모델링 도구입니다. 14종 UML 다이어그램을 그리고, 하나의 모델로 관리합니다.
기본 저장 형식은 `.fmproj`이며, `.mdj` 파일을 가져오고 내보낼 수 있습니다.

| 구조 | 행위 |
|---|---|
| 클래스, 패키지, 객체, 컴포넌트, 배치, 복합 구조, 프로파일 | 유스케이스, 활동, 상태 머신, 시퀀스, 커뮤니케이션, 타이밍, 상호작용 개요 |

## 라이선스와 개발 원칙

- 이 프로젝트는 **MIT 라이선스**입니다 ([LICENSE](LICENSE)). 사용한 오픈소스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다.
- 모든 코드·아이콘·화면 디자인은 처음부터 새로 만듭니다. **StarUML의 프로그램 코드(과거 공개된 1.x 소스 포함)는 사용하거나 참고하지 않습니다.**
- `.mdj` 호환은 실제 파일에서 보이는 구조(JSON 요소 타입과 속성 이름)를 읽고 쓰는 방식으로만 구현합니다.
- FreeModeler는 StarUML 및 MKLabs와 관련이 없습니다. StarUML은 MKLabs의 상표입니다.

## 설치

[Releases](https://github.com/metashin/starUmlCopy/releases)에서 OS에 맞는 파일을 내려받습니다.

| OS | 파일 | 설치 |
|---|---|---|
| Windows 10/11 | `FreeModeler_<버전>_x64-setup.exe` | 실행 (관리자 권한 불필요, 인터넷 없이 설치 가능) |
| Linux, **인터넷이 안 되는 PC** | `FreeModeler_<버전>_amd64.AppImage` | `chmod +x FreeModeler_*.AppImage` 후 실행. 필요한 라이브러리가 모두 들어 있어 설치할 것이 없음 |
| Ubuntu / Debian (인터넷 연결) | `FreeModeler_<버전>_amd64.deb` | `sudo apt install ./FreeModeler_<버전>_amd64.deb` (WebKitGTK를 함께 내려받음) |
| Fedora / RHEL 계열 (인터넷 연결) | `FreeModeler-<버전>-1.x86_64.rpm` | `sudo dnf install ./FreeModeler-<버전>-1.x86_64.rpm` |

배포 대상은 **Linux와 Windows**입니다(macOS·iOS는 배포하지 않음). 새 버전 업그레이드(기존 설치 위치·설정 유지), 버전 올리는 곳, Windows 빌드 방법은 [docs/12_빌드배포가이드.md](docs/12_빌드배포가이드.md)를 보세요.

## 사용법

[사용자 매뉴얼](docs/11_사용자매뉴얼.md)에 화면 구성, 다이어그램별 도구, 편집 방법, 단축키, 따라 하기가 있습니다. 간단히:

1. 도구 상자에서 도구를 고르고 캔버스를 누르면 요소가 생기고 바로 이름을 입력합니다. (더블클릭하면 도구가 계속 유지)
2. 관계 도구는 시작 요소에서 대상 요소로 끕니다. UML 규칙에 맞지 않으면 만들지 않고 이유를 알려 줍니다.
3. `Delete`는 다이어그램에서만, `Ctrl+Delete`는 모델에서 지웁니다.
4. `Ctrl+K` 명령 팔레트, `Ctrl+F` 찾기, `F7` 모델 검증, `Ctrl+L` 자동 배치.
5. `파일 > PNG/SVG/PDF로 내보내기`, `.mdj로 내보내기`(클래스·시퀀스 다이어그램만).

## 개발

필요한 것: Node.js 22 이상(권장 24 LTS), Rust(rustup), Linux에서는 아래 라이브러리.

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
npm install            # 의존성 설치
npm run dev            # 데스크톱 앱 실행 (Vite 개발 서버 + Tauri 창)
npm run web            # 브라우저로만 화면 확인 (http://localhost:1420)
npm run check          # 타입 검사 + 모듈 의존 방향 검사 + 테스트 + npm 라이선스 검사
npm run build          # 설치본 만들기 (Linux: deb/rpm/AppImage, Windows: nsis/msi)
cargo deny --manifest-path src-tauri/Cargo.toml check licenses   # Rust 크레이트 라이선스 검사
cargo test --manifest-path src-tauri/Cargo.toml                  # Rust 셸 테스트
```

Linux에서 deb/rpm만 만들 때는 `npx tauri build --bundles deb rpm`.

```text
packages/core     모델·명령·직렬화(.fmproj/.mdj)·검증·레이아웃 엔진 (순수 TypeScript, 화면 없음)
  model/            메타모델 선언, UML 메타클래스, 저장소(Repository)
  command/          실행 취소 단위(ChangeSet) 명령 관리
  uml/              클래스·시퀀스·기타 요소 규칙
  diagram/          다이어그램 종류·도구, 뷰 조작, 정렬, 자동 배치
  edit/             클립보드, 검색, 인라인 텍스트 편집
  validate/         검증 규칙
  io/               .fmproj, .mdj
packages/render   다이어그램 → SVG (화면과 PNG/SVG/PDF 내보내기 공용)
packages/app      React 화면
  editor/           편집기 상태·동작(Editor), 명령표, 단축키, 한국어/영어
  ui/               캔버스, 탐색기, 속성 편집기, 도구 상자, 메뉴, 대화상자, 아이콘
  shell/App.tsx     화면 배치와 연결, 자동 저장·복구
  platform/         파일 대화상자·저장(Tauri / 브라우저)
src-tauri         데스크톱 셸 (Rust). 파일 읽기/원자적 저장, 복구 파일, 대화상자
scripts           모듈 의존 방향 검사, 라이선스 검사
docs              요구사항·설계·계획·현황·시험·점검표·매뉴얼
```

설계 문서는 [docs/](docs/README.md)에 있습니다. 기능별 구현 현황은 [docs/08_구현현황표.md](docs/08_구현현황표.md)를 보세요.

## 앞으로 할 일

- [ ] `.uml`(StarUML 1.x) 가져오기/내보내기 — 실제 샘플 파일을 받은 뒤 구현
- [ ] 다른 도구에서 FreeModeler가 저장한 `.mdj`가 제대로 열리는지 확인, 클래스·시퀀스 외 다이어그램의 `.mdj` 내보내기
- [ ] 시퀀스 게이트·found/lost 메시지, 타이밍 값 타임라인, 프로파일 태그 정의, 연관 클래스
- [ ] 시스템 클립보드에 이미지 함께 넣기
- [ ] Windows 설치본 첫 빌드(Installers 워크플로)와 설치·업그레이드 시험, 코드 서명, 설치본에 라이선스 폴더 포함
- [ ] 화면 시험(E2E)을 CI에서 실행

## Python 프로토타입 (이전 구현)

`freemodeler/`와 `tests/`의 Python 코드는 처음 만든 PySide6 프로토타입입니다. 동작 사양 확인용으로만 남겨 두었고 배포하지 않습니다.
새 구현이 기능을 모두 이어받았으므로 커밋해 기록으로 남긴 뒤 지울 예정입니다([docs/07_개발계획.md](docs/07_개발계획.md) 6절).

```bash
python3 -m venv .venv && .venv/bin/pip install PySide6 pytest
.venv/bin/python -m freemodeler     # 프로토타입 실행
.venv/bin/python -m pytest          # 프로토타입 테스트 (65개)
```
