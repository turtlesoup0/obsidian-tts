---
해시태그: "#검색제외 #knowledge #obsidian #views"
최초작성: 2026-05-11
대상: Claude 세션 / 사람 협업자 — *읽으면 즉시 전체 구조 파악 가능* 하도록 설계
---

# Obsidian Views — 전체 기능 개요

이 디렉터리는 **Dataview 기반 학습 도구 모음** 입니다. 세 종류의 노트 (통합노트 / TTS 노트 / 토픽 카드) 가 사용하는 모든 view.js 와 modules 가 여기 있습니다. 약 9,300 줄 / 30개 파일.

> 더 깊은 *Obsidian/Dataview 내부 동작* 은 [`/3_Resource/obsidian/KNOWLEDGE-OBSIDIAN-DATAVIEW.md`](../KNOWLEDGE-OBSIDIAN-DATAVIEW.md) 참고. 이 문서는 *우리 시스템의 전체 지도* 를 그리는 데 집중.

---

## 0. 한눈에 보기

```
┌─────────────────────────────────────────────────────────────────────┐
│ 사용자 노트 3종 (1_Project/.../Dataview 노트/)                       │
│   ① 기술사_출제예상 (통합)   — 858행 표 + 검색·자동이동·partial-update │
│   ② TTS 출제예상 읽기 v5    — TTS 재생 + 캐시 + 일괄생성              │
│   ③ 개별 토픽 노트           — kwimg-card 로 정의/리드문/키워드/이미지  │
└─────────────────────────────────────────────────────────────────────┘
                                ↓ dv.view(...)
┌─────────────────────────────────────────────────────────────────────┐
│ 3_Resource/obsidian/views/                                          │
│                                                                     │
│  common/                          ─ 공유 유틸 (5 파일)                │
│  ├ category-filter.js   ★         ─ 카테고리 위젯 + 쿼리 빌더          │
│  ├ device-id.js                   ─ 디바이스 고유 ID                  │
│  ├ fetch-helpers.js               ─ AbortController fetch              │
│  ├ constants.js                   ─ 상수                              │
│  └ ui-helpers.js                  ─ UI 유틸                           │
│                                                                     │
│  tts-core/        ─ 로깅 + fetchWithTimeout (모든 모듈의 첫 의존성)    │
│  tts-config/      ─ 운영 모드(local/server/hybrid) + Edge 엔드포인트   │
│  tts-text/        ─ 발음 사전 + 특수기호 → 자연어 변환                  │
│  tts-cache/       ─ Offline / Server / Hash 캐시                       │
│  tts-position/    ─ TTS 재생 위치 서버 동기화                          │
│  tts-engine/      ─ ttsPlayer (1638줄) + audio-state-machine          │
│  tts-ui/          ─ UI 패널 + 사용량/캐시 통계 + 일괄생성              │
│                                                                     │
│  sse-sync/        ─ Edge SSE 수신 (실시간 위치 동기화)                 │
│  scroll-manager/  ─ 통합노트 스크롤 위치 서버 동기화                    │
│                                                                     │
│  integrated-ui/   ─ 통합노트 UI (검색바 / 자동이동 / 재생컨트롤)        │
│  └ modules/                                                         │
│    ├ partial-update.js  ★        ─ 자동 리렌더 차단 + 행 단위 갱신     │
│    ├ auto-move-manager.js         ─ SSE 위치 자동이동 매니저            │
│    ├ position-helpers.js          ─ 스크롤 + 강조                      │
│    ├ integrated-styles.js         ─ 반응형 CSS                        │
│    ├ state-lock.js                ─ 비동기 상태 락                     │
│    ├ api-throttle.js              ─ API throttle                      │
│    └ debug-panel.js               ─ 디버그 패널                        │
│                                                                     │
│  kwimg-card/      ─ 토픽 노트 카드 (3 table 정의/리드문/키워드/이미지) │
│  └ modules/                                                         │
│    └ partial-update.js  ★        ─ 카드 셀 in-place 교체              │
└─────────────────────────────────────────────────────────────────────┘
                                ↑                                   ↑
                                │                                   │
                       ┌────────┴───────┐                  ┌────────┴───────┐
                       │ Edge 서버      │                  │ 옵시디언 API   │
                       │ (Cloudflare    │                  │ (vault /       │
                       │  Tunnel)       │                  │  metadataCache │
                       │ tts.tech-      │                  │  / workspace)  │
                       │ insight.org    │                  └────────────────┘
                       └────────────────┘
```

★ = 핵심 모듈 (자주 손댐).

---

## 1. 노트 ↔ 모듈 매핑 (어떤 dv.view 가 어디서 호출되나)

### ① 통합노트 (`기술사_출제예상 (통합, 서버동기화, 최적화).md`)

```dataviewjs
// 콜드 스타트 가드 (iOS 메타캐시 인덱싱 완료 대기)
// 공유 모듈 로딩
await dv.view("3_Resource/obsidian/views/tts-core");        // 로깅
await dv.view("3_Resource/obsidian/views/sse-sync");        // SSE 실시간 위치

const CONFIG = { EXAM_RANGE, EDGE_SERVER_URL, BREAKPOINTS, ... };

await dv.view("3_Resource/obsidian/views/scroll-manager", { config: CONFIG });

// CategoryFilter 로 쿼리 빌드 → pages
const pages = (_queryStr === null) ? dv.array([]) : dv.pages(_queryStr).sort(...);

// 위젯 생성 (본문 직접) + 빈 결과 안내
window.CategoryFilter.createWidget(...);
if (pages.length === 0) dv.paragraph('> ℹ️ 0건 결과 — ...');

// 표 + UI
dv.table(["파일명", "키워드", "이미지"], tableRows);
await dv.view("3_Resource/obsidian/views/integrated-ui", { pages, dv, buildRowCells, ... });
```

### ② TTS 노트 (`TTS 출제예상 읽기 v5 (Keychain).md`)

```dataviewjs
// 콜드 스타트 가드
await Promise.all([
    dv.view("...tts-cache"),
    dv.view("...tts-core"),
]);
await Promise.all([
    dv.view("...tts-config"),
    dv.view("...tts-text"),
]);
await dv.view("...tts-position");

// CategoryFilter 로 쿼리
const pages = (_queryStr === null) ? [] : dv.pages(_queryStr).sort(...).array();

await dv.view("...tts-engine", { pages });   // ttsPlayer 초기화
await dv.view("...tts-ui", { pages, dv });   // UI + 일괄생성
```

### ③ 토픽 노트 (모든 #출제예상 / #기본토픽 / ... 노트)

```dataviewjs
dv.view("3_Resource/obsidian/views/kwimg-card", dv.current())
```

호출 한 줄. `kwimg-card/view.js` 가:
- `modules/partial-update.js` 자체 로드
- 정의 / 리드문·해시태그 / 키워드·이미지 3개 표 그림
- partial-update install → 노트 수정 시 셀 in-place 교체

---

## 2. 모듈별 책임 (한 문장 요약)

### 2.1 공유 (`common/`)

| 파일 | 책임 | 주요 글로벌 |
|---|---|---|
| **category-filter.js** | 5종 카테고리 + 전체검색 위젯 / `buildQueryString` | `window.CategoryFilter` |
| device-id.js | 디바이스 고유 ID 생성·반환 (localStorage 영속) | `window.getTTSDeviceId` |
| fetch-helpers.js | AbortController + timeout 적용 fetch | `window.fetchWithTimeout` |
| constants.js | 공유 상수 (Edge URL 등) | `window.TTS_CONSTANTS` |
| ui-helpers.js | createTTSButton, isMobileDevice | `window.createTTSButton` |

### 2.2 TTS 스택 (의존성 순)

```
tts-core ─→ tts-config ─→ tts-text ─→ tts-cache ─→ tts-position
                                          ↓
                                       tts-engine ─→ tts-ui
```

| 파일 | 책임 |
|---|---|
| **tts-core** | `window.ttsLog`, `window.fetchWithTimeout`, `window.TTS` 네임스페이스 |
| **tts-config** | 운영 모드 (`local`/`server`/`hybrid`), 활성 엔드포인트 결정, 발음 프로파일 버전 |
| **tts-text** | 발음 사전 + `cleanTextForTTS` 파이프라인 (위첨자/단위/약어 → 자연어) |
| **tts-cache** | Offline (IndexedDB) / Server (Edge) / hash 캐시. LRU 정책 |
| **tts-position** | 재생 위치 서버 동기화 (`playbackPositionManager`) |
| **tts-engine** | 1638줄 — `ttsPlayer` 본체. audio element + state machine + watchdog + recovery. SPEC-COLDSTART-FIX: `_ttsPlayerReady` Promise |
| **tts-engine/modules/audio-state-machine** | PLAYING/PAUSED/INTERRUPTED 상태 + InterruptDetector + RecoveryStrategy + Watchdog |
| **tts-engine/modules/audio-cache-resolver** | 3단계 캐시 해결 (memory → IndexedDB → server) |
| **tts-ui** | UI 패널 v6 (반응형) — 모드 뱃지 / 재생정보 / SSE 상태 / 컨트롤 / 사용량 |
| **tts-ui/modules/tts-styles** | TTS UI CSS 변수 + 컴포넌트 스타일 |
| **tts-ui/modules/tts-usage** | 캐시 통계 / 사용량 백엔드 조회 / 행별 상태 표시 |
| **tts-ui/modules/tts-bulk** | 전체 노트 TTS 일괄 생성 (인라인 진행 패널 + Notice 알림) |

### 2.3 통합노트 (`integrated-ui/`)

| 파일 | 책임 |
|---|---|
| **view.js** (1060줄) | 검색바 + 자동이동 토글 + 재생컨트롤 + 진단 토글 + partial-update 부트스트랩 |
| **modules/partial-update.js** ★ (583줄) | 자동 리렌더 차단 (`dv.component.render` no-op) + metadataCache 구독 + mtime 폴링 + `<tr>` 셀 in-place 교체 |
| modules/auto-move-manager.js | SSE 위치 자동이동. noteId 별 인스턴스 |
| modules/position-helpers.js | scrollToRow + 행 강조 + 서버 위치 조회 |
| modules/integrated-styles.js | 반응형 CSS (mobile/tablet/desktop) |
| modules/state-lock.js | TTS 자동이동의 race condition 방지 |
| modules/api-throttle.js | 잦은 API 호출 throttle |
| modules/debug-panel.js | 디버그 패널 (현재 미사용) |

### 2.4 토픽 카드 (`kwimg-card/`)

| 파일 | 책임 |
|---|---|
| **view.js** | 정의 / 리드문·해시태그 / 키워드·이미지 3개 dv.table + active file 교차 검증 + partial-update install |
| **modules/partial-update.js** | 셀 in-place 교체 (`dv.span` container swap) — 카드 깜빡임 제거 |

### 2.5 데이터 동기화

| 파일 | 책임 |
|---|---|
| **sse-sync** | Edge 서버 SSE 수신 (playback 위치 실시간 동기화). 자동 재연결 + 지수 백오프 |
| **scroll-manager** | 통합노트 스크롤 위치 서버 PUT/GET. 60초 캐시 |

---

## 3. 핵심 아키텍처 패턴

### 3.1 Partial Update — 자동 리렌더 차단 + 행 단위 갱신

**문제**: Dataview 가 메타캐시 changed 이벤트마다 dataviewjs 블록 *전체* 재실행 → 스크롤 위치 / SSE 상태 초기화.

**해법**:
```js
dv.component.render = async () => {};  // no-op 으로 덮음
renderer.registerEvent(app.metadataCache.on('changed', (file) => {
    // 변경된 파일에 해당하는 <tr> 의 셀만 in-place 교체
}));
```

`integrated-ui/modules/partial-update.js` (통합노트) + `kwimg-card/modules/partial-update.js` (토픽 카드) 두 곳에 같은 패턴.

세부: [KNOWLEDGE §1~§4](../KNOWLEDGE-OBSIDIAN-DATAVIEW.md)

### 3.2 Ready Promise — 비동기 IIFE race 차단

**문제**: `tts-engine/view.js` 의 비동기 IIFE 가 dv.view 동기 종료 후에도 실행 중 → tts-ui 가 `ttsPlayer.state` 미초기화 상태에서 진입 → 빈 UI.

**해법**:
```js
// tts-engine 시작 즉시
window._ttsPlayerReady = new Promise(r => { window._ttsPlayerReadyResolve = r; });
// initializeTTSPlayer() 끝 (finally)
window._ttsPlayerReadyResolve?.();

// tts-ui 시작
await Promise.race([window._ttsPlayerReady, new Promise(r => setTimeout(r, 5000))]);
```

세부: [KNOWLEDGE §17](../KNOWLEDGE-OBSIDIAN-DATAVIEW.md)

### 3.3 CategoryFilter — 유연한 쿼리 시스템

**노트 본문이 직접 위젯 생성** → 빈 결과 / race / refreshIndex 등 어떤 경로에서도 위젯 보장.

```js
if (!window.CategoryFilter) await loadVaultModule('common/category-filter.js');
window.CategoryFilter.createWidget(dv.container.createEl('div'), () => location.reload());
const _queryStr = window.CategoryFilter.buildQueryString(window.CategoryFilter.load(), folder);
```

카테고리:
- ⓪ 전체검색 (다른 카테고리 무시, 모든 노트)
- ① 기출 (회차 범위 슬라이더 → `#{N}관 or #{N}응`)
- ② 모의 (연도 체크박스 → `#{YEAR}모의`)
- ③ 출제예상
- ④ 기본토픽
- ⑤ 법·제도·가이드

모두 비활성 시: **`buildQueryString` 이 null 반환** → 호출자가 빈 배열 사용 (모바일 성능 보호).

### 3.4 인라인 위젯 + Toast 알림 — 모바일 친화 UX

이전 `position:fixed` 모달 패턴은 다른 노트 작업 방해. 변경:
- 진행 UI → TTS 노트 안 *인라인 패널* (`mainContainer.insertBefore`)
- 결과 → 옵시디언 `Notice` (우상단 toast, 10초)

대상: tts-bulk (일괄생성). 다른 화면 가리지 않음 + 백그라운드 진행 + 작업 완료 시 어디서든 알림.

---

## 4. 글로벌 변수 일람

### 4.1 모듈 가드 (한 번만 로드)

| 글로벌 | 정의 위치 | 용도 |
|---|---|---|
| `window.TTS` | tts-core | 네임스페이스 (modules 추적) |
| `window.ttsLog` | tts-core | `localStorage.tts_debug === 'true'` 시 console.log |
| `window.fetchWithTimeout` | tts-core | AbortController 적용 fetch |
| `window.ObsidianTTSConfig` | tts-config | 설정 객체 |
| `window.ttsOperationMode` | tts-config | local/server/hybrid |
| `window.ttsModeConfig` | tts-config | 활성 모드 설정 |
| `window.ttsEndpointConfig` | tts-config | 활성 엔드포인트 |
| `window.ACTIVE_TTS_ENDPOINT` | tts-config | TTS 합성 URL |
| `window.ACTIVE_BASE_URL` | tts-config | Edge base URL |
| `window.PRONUNCIATION_DICT` | tts-text | 약어 → 발음 사전 |
| `window.normalizeSpecialChars` | tts-text | 특수기호 → 자연어 (², ³, °C, ½ 등) |
| `window.cleanTextForTTS` | tts-text | 전처리 파이프라인 |
| `window.offlineCacheManager` | tts-cache | IndexedDB 캐시 |
| `window.serverCacheManager` | tts-cache | Edge 캐시 |
| `window.playbackPositionManager` | tts-position | 위치 서버 동기화 |
| `window.scrollPositionManager` | scroll-manager | 스크롤 위치 동기화 |
| `window.sseSyncManager` | sse-sync | SSE 연결 매니저 |
| `window.ttsPlayer` | tts-engine | `state` + `play/pause/...` + `cleanup` |
| `window._ttsPlayerReady` | tts-engine | 초기화 완료 Promise (race fix) |
| `window.AudioPlaybackStateMachine` | audio-state-machine | 상태머신 클래스 |
| `window.audioStateMachine` | tts-engine | 상태머신 인스턴스 |
| `window.audioInterruptDetector` | tts-engine | OS pause 감지 |
| `window.audioRecoveryStrategy` | tts-engine | Blob recovery |
| `window.audioWatchdog` | tts-engine | 10초 주기 상태 일관성 검사 |
| `window.IntegratedPartialUpdate` | integrated-ui partial-update | 클래스 |
| `window.KwimgPartialUpdate` | kwimg-card partial-update | 클래스 |
| `window.CategoryFilter` | common/category-filter | 위젯 + 쿼리 빌더 |
| `window.TTSAutoMoveManager` | auto-move-manager | 자동이동 매니저 클래스 |
| `window.StateLock` | state-lock | 비동기 락 클래스 |

### 4.2 인스턴스 / 상태

| 글로벌 | 용도 |
|---|---|
| `window.ttsAutoMoveTimers` (Map) | noteId → manager 인스턴스 |
| `window.ttsAutoMoveStates` (Map) | noteId → { enabled } |
| `window.ttsAutoMoveStateLock` | StateLock 인스턴스 |
| `window.__integratedPartialInstance` | partial-update 인스턴스 (콘솔 검사용) |
| `window.__integratedForceFullReload` | 풀 리로드 함수 |
| `window.__integratedForceMtimeScan` | mtime 강제 스캔 |
| `window.__integratedRowObserver` | IntersectionObserver |
| `window.__integratedReobserveImages` | 이미지 lazy 재등록 |
| `window.__kwimgPartialInstance` | kwimg-card partial 인스턴스 |
| `window.currentPageNames` | 통합노트 현재 행 이름들 (TTS 매칭) |
| `window._integratedNotePageFolders` | 통합노트 행 폴더 |

### 4.3 디버그 / 진단

| 글로벌 | 용도 |
|---|---|
| `window.TTS_DEBUG` | tts_debug 플래그 (localStorage) |
| `window._partialDiag` | 진단 카운터 (OFF 시 Proxy no-op) |
| `window._partialBootstrapCount` | integrated-ui 부트스트랩 횟수 |
| `window.lowEndMode` | 저사양 디바이스 감지 결과 |

---

## 5. localStorage 키 일람

| 키 | 정의 위치 | 용도 |
|---|---|---|
| `tts_debug` | tts-core | ttsLog 출력 활성화 (`'true'` 시) |
| `partial_diag` | integrated-ui | 진단 배지 표시 (`'true'` 시) |
| `category_filter_v1` | category-filter | 카테고리 선택 상태 (JSON) |
| `scroll_lastNoteName` | scroll-manager | 마지막 스크롤 위치의 노트명 |
| `scroll_lastNoteIndex` | scroll-manager | 마지막 스크롤 위치 인덱스 |
| `scroll_lastTimestamp` | scroll-manager | 마지막 위치 갱신 시각 |
| `ttsPlayer_deviceId` | device-id | 디바이스 고유 ID |
| `ttsPlayer_lastPlayedIndex` | tts-engine | 마지막 재생 인덱스 |
| `ttsPlayer_domainFilter` | tts-engine | 도메인 필터 |
| `ttsPlayer_shuffle` | tts-engine | 셔플 모드 |
| `ttsAutoMoveEnabled` | integrated-ui | 자동이동 토글 (`'true'`/`'false'`) |

---

## 6. 외부 서버 / 네트워크

| 서비스 | URL (예시) | 용도 |
|---|---|---|
| Edge 서버 | `https://tts.tech-insight.org` (Cloudflare Tunnel) | TTS 합성 + 캐시 + 재생위치 |
| Edge 서버 (LAN) | `http://100.107.208.106:5051` (Tailscale) | 같은 망에서 빠른 접근 |
| SSE | `${EDGE}/api/sse/playback` | 위치 실시간 동기화 |
| Position API | `${EDGE}/api/playback-position` | 재생 위치 GET/PUT |
| Scroll API | `${EDGE}/api/scroll-position` | 스크롤 위치 GET/PUT |
| TTS 합성 | `${EDGE}/api/tts` (mode 별 다름) | 음성 생성 |

Azure Function 도메인은 **2026-04-24 이후 사용 안 함** (deprecated, DNS 해소 안 됨).

---

## 7. 운영·디버깅 도구

### 7.1 진단 배지 (통합노트)

```js
// 콘솔에서
localStorage.setItem('partial_diag', 'true'); location.reload();
// 또는 화면 우상단 작은 점 클릭
```

표시:
```
🔬 iPad ... | install=✅ hook=✅ cls=function fn=function
mem: 145MB / total 180MB / limit 2048MB
dom: total=38421 rows=858 img(lazy/loaded)=12/146
idx: pages=858 pathMap=2148 baseMap=4290 refresh=2
evt: mc.ch=3 mc.rs=8 v.mod=0 leaf=2 scan=4
ofc: entry=11 hit=3(raw/nfc=2/base=1) miss=8 pend=0 type=nfc
rb:  entry=3 ok=3 stale=0 noTr=0 noPage=0 ...
force: read=1 reload=1 kwSame=✗
success: rebuilds=3 scanRb=2
last: f:ch:가트너 2024 트렌드 | rb:42:가트너 2024 트렌드
```

해석 가이드: [KNOWLEDGE §10, §11](../KNOWLEDGE-OBSIDIAN-DATAVIEW.md)

### 7.2 ttsLog 출력 (디버그 모드)

```js
localStorage.setItem('tts_debug', 'true'); location.reload();
```

모든 view.js 의 `window.ttsLog(...)` 가 console.log 로 출력. 평상시는 silent.

### 7.3 강제 풀 리로드

```js
// 통합노트
window.__integratedForceFullReload();

// 통합노트 mtime 강제 스캔
window.__integratedForceMtimeScan();
```

### 7.4 콘솔 검사

```js
// partial-update 인스턴스 (통합노트)
window.__integratedPartialInstance.pages.length
[...window.__integratedPartialInstance.basenameToIdx.keys()].filter(k => k.includes('찾을문자열'))

// TTS 상태
window.ttsPlayer.state
window.ttsPlayer.state.pages.length

// 카테고리 설정
window.CategoryFilter.load()
```

---

## 8. 새 view.js 추가 시 체크리스트

- [ ] **가드 패턴**: `if (!window.X) { ... }` 또는 `if (typeof X === 'undefined') { ... }`
- [ ] **top-level await 권장** (Dataview 가 자동 IIFE wrap). 명시적 `(async () => {...})()` 는 *await 없이* 쓰면 race 위험 — [KNOWLEDGE §17.6](../KNOWLEDGE-OBSIDIAN-DATAVIEW.md) 참고
- [ ] **이벤트/타이머**: `cleanupHandlers.push(() => ...)` 또는 `renderer.registerEvent` / `renderer.register`
- [ ] **URL.createObjectURL**: `window._ttsSetAudioUrl(url)` 헬퍼 사용 (수동 revoke 위험)
- [ ] **Map.set**: 짝이 되는 `delete` 시점 명확화
- [ ] **글로벌 listener** (document/window): 가드 안에서 1회 등록
- [ ] **인스턴스 가드**: 같은 인스턴스 재생성 시 옛 listener/timer 누적 방지

---

## 9. 주요 변경 이력 (Changelog)

| 날짜 | 변경 |
|---|---|
| 2026-05-04 | 초기 partial-update 구현 (통합노트) — render 차단 + metadataCache 구독 |
| 2026-05-04 | `dv.span` container swap 으로 markdown 렌더 보장 |
| 2026-05-05 | NFC/NFD path 다중 인덱싱 — iPad 한글 path 매칭 |
| 2026-05-05 | mtime 폴링 + active-leaf-change — 모바일 sync 변경 감지 |
| 2026-05-05 | 메모리 누수 전수검사 (Blob URL / ttsAutoMoveStates / setActionHandler 정리) |
| 2026-05-05 | iPad lazy 인덱싱 회귀 — refreshIndex 자동 재구성 |
| 2026-05-05 | `refreshIndex` 시 currentPageNames / autoMoveManager.rows 동기화 |
| 2026-05-08 | kwimg-card partial-update 도입 (토픽 카드 깜빡임 제거) |
| 2026-05-08 | TTS 콜드 스타트 race — `_ttsPlayerReady` Promise 패턴 |
| 2026-05-08 | CategoryFilter 시스템 — 5종 카테고리 + 전체검색 + buildQueryString |
| 2026-05-08 | Quick Wins — 인덱스 정규화 4→2종, polling 제거/완화, 진단 Proxy no-op |
| 2026-05-08 | 진단 배지에 mem/dom 측정 도구 |
| 2026-05-08 | 일괄생성에 CategoryFilter 통합 (현재 표시 노트만) |
| 2026-05-11 | 위젯 생성 책임을 노트 본문으로 이전 (race / 빈 결과 회귀 차단) |
| 2026-05-11 | 카테고리 활성 시 위젯 접힘 기본값 |
| 2026-05-11 | 진단 토글 우상단 이동 (TTS 위치 버튼과 충돌 회피) |
| 2026-05-11 | initUI 시작 시 옛 buttonContainer 무조건 정리 (모바일 중첩 회귀) |
| 2026-05-11 | 일괄생성 모달 → 인라인 패널 + Notice toast |
| 2026-05-11 | tts-text: 위첨자 ²/³, 분수, 단위 기호 → 자연어 매핑 |
| 2026-05-11 | 본 README 작성 |
| 2026-05-12 | 일괄생성 진행 패널 fixed 우상단 (iOS sticky 미동작 회귀) |
| 2026-05-12 | 셔플 진단 도구 + 정지 후 재평가 시 셔플 state 보존 |
| 2026-05-14 | CategoryFilter: 검색 범위 영역 분리 (전체검색 체크 + 도메인 셀렉트) + 도메인 AND 카테고리 OR 규칙 |

---

## 10. 참고 / 관련 문서

- **[`KNOWLEDGE-OBSIDIAN-DATAVIEW.md`](../KNOWLEDGE-OBSIDIAN-DATAVIEW.md)** — Obsidian/Dataview 내부 동작 (소스 분석 기반). 본 문서는 *우리 시스템 지도*, 그쪽은 *옵시디언 내부 메커니즘*.
- **[obsidian-dataview](https://github.com/blacksmithgu/obsidian-dataview)** — Dataview 마스터 브랜치
- **[Obsidian API](https://docs.obsidian.md/Reference/TypeScript+API)** — Component / MarkdownRenderChild / MetadataCache / Vault
