# FrameWeaver 첫 버전 설계

작성일: 2026-12-30 · 상태: 초안

윈도우 바탕화면에 영상·이미지·웹 배경을 띄우는 앱이다. 메모리를 적게 쓰는 것이 가장 중요한 목표다. 개발은 맥에서, 실행은 윈도우에서 한다.

## 범위

| 넣는 것 | 넣지 않는 것 |
|---|---|
| 영상 (Windows가 디코딩할 수 있는 형식, 기본은 MP4/H.264) | Wallpaper Engine 씬 |
| 이미지 | 창작마당 연동, 온라인 스토어 |
| 웹 (로컬 HTML 폴더, URL) | 위젯, 작업 표시줄 꾸미기 |
| 모니터별 배경 | 오디오 시각화, Lively·Wallpaper Engine 웹 API 호환 |
| 가려지면 자동으로 멈추고 메모리 반환 | 영상 자체 포맷, 직접 DXVA 디코딩 |

## 프로세스 구조

항상 켜져 있는 것은 `guardian` 하나다. 나머지는 필요할 때만 켜고, 끝나면 프로세스째 종료해 메모리를 돌려준다.

| 프로세스 | 역할 | 살아 있는 동안 |
|---|---|---|
| `guardian` | 트레이, 설정 파일, 가림 감지, 다른 프로세스 실행·종료 | 항상 |
| `player-video` | Media Foundation + D3D11 영상 재생 | 영상 배경이 보일 때 |
| `player-web` | WebView2로 웹 배경 표시 | 웹 배경이 보일 때 + 유예 시간 |
| `settings` | 배경 선택과 설정 화면 | 설정 창이 열려 있을 때 |

- 이미지는 플레이어 없이 Windows 배경 API(`IDesktopWallpaper`)에 넘긴다.
- `guardian`은 D3D11, Media Foundation, WebView2를 불러오지 않는다.
- 플레이어가 비정상 종료해도 `guardian`이 다시 띄운다. 짧은 시간에 반복되면 멈추고 사용자에게 알린다.
- `guardian`이 죽으면 플레이어도 함께 끝나도록 Job Object로 묶는다.

## 배경 상태

| 상태 | 조건 | 영상 | 웹 |
|---|---|---|---|
| 재생 | 바탕화면이 보임 | 재생 | 재생, 프레임 제한 |
| 멈춤 | 모든 배경 모니터가 가려짐, 화면 잠금 | 디코딩 중지 | 숨김 + `TrySuspend` + 메모리 목표 `LOW` |
| 종료 | 멈춤이 이어짐 | 약 10초 뒤 프로세스 종료, 위치 저장 | 약 60초 뒤 프로세스 종료 |

웹은 종료하면 페이지 상태를 잃고 다시 켤 때 새로 불러온다. 그래서 유예 시간을 더 길게 잡고, 배경별로 "종료하지 않음"을 고를 수 있게 한다. 10초와 60초는 시작값이며 실제 측정 후 조정한다.

## 웹 배경의 메모리

웹은 브라우저 엔진을 쓰므로 영상 수준까지 줄일 수 없다. rustpaper는 웹 배경이 "수백 MB"를 쓴다고 밝혔다. 보이는 동안의 사용량은 페이지가 좌우하므로, 안 보일 때 확실히 돌려받는 데 집중한다.

1. 모든 웹 배경이 WebView2 환경(브라우저 프로세스) 하나를 공유한다.
2. 숨길 때 `SetIsVisible(false)` → `TrySuspend` → `MemoryUsageTargetLevel = LOW` 순서로 부른다.
3. 유예 시간이 지나면 `player-web`을 종료해 브라우저 프로세스까지 없앤다.
4. `requestAnimationFrame`을 감싸 기본 30fps로 제한한다.
5. 브라우저 자체의 가림 판단(`CalculateNativeWinOcclusion`)은 끈다. 바탕화면은 늘 다른 창 뒤에 있어 잘못 판단한다.
6. JS 힙 제한 같은 추가 브라우저 옵션은 측정으로 효과가 확인될 때만 넣는다. 페이지가 깨질 수 있다.

영상 파일 하나만 재생하는 웹 배경은 영상 배경으로 바꾸도록 안내한다.

### 웹 배경 보안

웹 배경은 믿을 수 없는 코드로 다룬다. 로컬 폴더는 가상 호스트로만 열고, 팝업·권한 요청·개발자 도구·호스트 객체를 막는다. 로컬 배경이 다른 사이트로 이동하는 것도 막는다. 설정 화면과 웹 배경은 WebView2 프로필을 나눈다.

## 바탕화면 삽입

`Progman`에 문서화되지 않은 메시지 `0x052C`를 보내 아이콘 뒤 레이어를 만든다. 두 구조를 실행 중에 판별한다.

- **Windows 11 24H2 이후:** `Progman`에 `WS_EX_NOREDIRECTIONBITMAP`이 있다. `Progman`의 자식으로 `WS_EX_LAYERED` 창을 만들고 `SHELLDLL_DefView` 바로 아래에 둔다. ScreenPlus에 따르면 flip 방식 스왑체인만 화면에 보인다.
- **그 이전:** 아이콘 창 뒤에 생긴 최상위 `WorkerW`의 자식으로 넣는다.

Explorer 재시작(`TaskbarCreated`), 모니터 변경, `WorkerW` 재생성 때 다시 붙인다. 플레이어의 창 스레드는 항상 메시지에 응답해야 한다. 바탕화면의 자식 창이 멈추면 Explorer도 멈출 수 있다.

## 기술 선택

- **언어:** Rust, `windows`와 `webview2-com` 크레이트.
- **설정 화면:** WebView2 위의 HTML(`ui/`, 빌드 과정 없음). 웹 배경 때문에 이미 필요한 구성 요소이고 디자인이 자유롭다. 창을 닫으면 프로세스가 끝나 상주 메모리에 영향이 없다.
- **글꼴:** Pretendard 가변 글꼴을 `ui/fonts/`에 넣어 함께 배포한다.
- **프로세스 간 통신:** 이름 있는 파이프 + JSON.

## 메모리 측정 기준

작업 관리자 값 하나만 보지 않는다. `SetProcessWorkingSetSize`로 표시 숫자만 낮출 수 있기 때문이다. 자식 프로세스(WebView2 포함)를 모두 더해 다음 세 가지를 기록한다.

1. 전용 작업 집합 (작업 관리자의 메모리)
2. 커밋 크기
3. GPU 메모리

| 상황 | 목표 (전용 작업 집합) |
|---|---|
| 배경이 가려져 종료된 상태 | 5MB 이하 |
| 1080p 영상 재생 | 30MB 이하 |
| 웹 배경 표시 | 빈 페이지를 먼저 재고 정함 |

목표는 측정 전에 잡은 값이다. 작업 집합을 강제로 비우는 호출 없이 달성하는 것을 기준으로 한다.

## 구현 순서

1. 바탕화면 삽입: 단색 창을 아이콘 뒤에 띄우고 Explorer 재시작에도 유지
2. 영상 플레이어: 단일 모니터 반복 재생
3. `guardian`: 가림 감지, 플레이어 종료·재개
4. 웹 플레이어: 로컬 폴더와 URL, 멈춤과 종료
5. 이미지, 여러 모니터
6. 설정 화면

각 단계는 윈도우 PC에서 확인하고, 2단계부터 메모리를 함께 기록한다.

## 참고 코드

| 부분 | 참고 파일 | 라이선스 |
|---|---|---|
| 바탕화면 삽입 | [rustpaper](https://github.com/kagian2/rustpaper) `src/platform/desktop.rs`, [ScreenPlus](https://github.com/CoolNinja2009/ScreenPlus) `src/desktop/desktop_host.c` | MIT |
| 영상 재생 | rustpaper `src/render/reel.rs`, [flash-r](https://github.com/jahid-ekbal/flash-r) `crates/flash-r-video` | MIT, Apache-2.0 |
| 프로세스 종료와 가림 감지 | flash-r `crates/flash-r-engine`, [Wallpaper Kanon](https://github.com/Kanon4/wallpaper-kanon-pc) `src/guardian` | Apache-2.0, MIT |
| 웹 배경 | rustpaper `src/render/web.rs`·`web.js`, ScreenPlus `src/renderer/html/html_renderer.c` | MIT |

MIT·Apache-2.0 코드를 가져오면 저작권 고지를 `THIRD_PARTY_NOTICES.md`에 남긴다. GPL인 Lively, Sucrose, frame-rust와 라이선스가 없는 lite-wallpaper의 코드는 가져오지 않는다.

## 개발과 배포

- 설정 화면은 맥에서 `node tools/preview.mjs`를 실행하고 http://localhost:5180 에서 본다. `ui/`의 파일을 저장하면 새로고침된다.
- 화면은 `ui/bridge.js`로만 윈도우 기능을 부른다. 앱 밖에서는 `ui/mock.js`의 예시 데이터로 동작하고, 앱에는 `mock.js`를 넣지 않는다.
- 다른 상황은 주소로 본다: `?scene=empty`(배경 없음), `?scene=single`(모니터 하나), `?scene=error`(연결 실패).
- 맥에서는 코드를 쓰고 `cargo clippy --target x86_64-pc-windows-msvc --workspace --all-targets`로 검사한다. 맥에서 `.exe`를 만들지 않는다.
- `.exe`는 GitHub Actions의 Windows 환경에서 만든다([build.yml](../.github/workflows/build.yml)). `main`에 올리거나 PR을 열면 빌드만 하고, `v*` 태그를 올리면 릴리스까지 만든다.
- 태그는 `Cargo.toml`의 버전과 같아야 한다. 예: 버전 `0.1.0` → 태그 `v0.1.0`.
- 지금은 모든 릴리스를 시험판(pre-release)으로 표시한다.
- 코드 서명을 하지 않으므로 처음 실행할 때 SmartScreen 경고가 나올 수 있다.
