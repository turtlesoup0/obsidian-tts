# obsidian-tts 작업 규칙

## LR-002: 아키텍처 방향 인식 필수 — 로컬 우선, Azure 레거시 (2026-04-13)

- [HARD] 이 프로젝트의 TTS 런타임은 **로컬 Docker tts-proxy** (Mac, `100.107.208.106:5051`)
- [HARD] `src/functions/` (Azure Functions)는 **레거시 코드** — 적극적으로 유지보수하지 않음
- [HARD] Azure 배포 실패를 "수정해야 할 버그"로 취급 금지 — 로컬 전환의 자연스러운 결과임
- [HARD] Azure Functions의 `authLevel: 'function'`은 보안 강화 의도 — 'anonymous'로 롤백 금지
- [HARD] GitHub Actions 배포 워크플로우는 비활성화 상태 유지 (수동 dispatch만 가능)
- 코드 변경 시 영향 범위를 반드시 "로컬 tts-proxy 기준"으로 판단할 것
- Azure 관련 에러를 발견해도 로컬 경로에 영향이 없으면 우선순위 하

## LR-003: 회귀분석 시 아키텍처 컨텍스트 우선 확인 (2026-04-13)

- [HARD] 버그 수정/회귀분석 전에 반드시 "이 변경이 현재 활성 아키텍처(로컬)에 영향을 주는가?" 확인
- [HARD] 비활성 경로(Azure)의 문제를 활성 경로(로컬)의 문제와 동일 우선순위로 취급 금지
- 에러 메일/CI 실패를 받아도 "이 배포 경로가 현재 사용 중인가?"를 먼저 질문할 것
- 수정 방향이 프로젝트의 진화 방향(로컬화, 보안 강화)과 일치하는지 반드시 검증
- 근거: Azure 배포 DNS 실패를 "수정해야 할 문제"로 판단 → authLevel 보안 강화를 롤백 → 방향 역행

## LR-004: 재생 로직 버그 수정 시 전체 흐름 선행 감사 필수 (2026-04-14)

- [HARD] tts-engine/view.js의 재생 관련 버그를 수정할 때, 단발적 코드 패치를 제안하지 않음
- [HARD] 반드시 아래 전체 재생 흐름을 먼저 읽고 상호작용을 이해한 뒤 수정안을 제시할 것:
  1. `speakNoteWithServerCache` — 초기 재생 진입점 (cleanupAudioElement → resolveAudioCache → play)
  2. `setupAudioHandlers` — onended/onerror 핸들러 등록 (fast-play → inline fallback → last resort)
  3. `setupTimeupdateForElement` — timeupdate 기반 gapless 전환 (foreground Dual Audio vs background 위임)
  4. `prefetchNextTrack` — 다음 트랙 사전 로딩 (offline → server → memory)
  5. `visibilitychange` + `pause` 이벤트 — iOS 백그라운드 진입/복귀/OS 강제정지 처리
  6. `AudioPlaybackWatchdog` — 상태 불일치 감지 및 복구 (10초 주기, 5초 유예)
  7. `cleanupAudioElement` — 오디오 정지 + 핸들러 해제 (iOS 세션 파괴 위험)
- [HARD] 수정안은 위 7개 경로 간의 상호작용(특히 iOS 백그라운드에서의 오디오 세션 유지)을 고려해야 함
- 단일 핸들러만 보고 패치하면 다른 경로에서 회귀가 발생함 (예: onended catch에서 speakNote 호출 → cleanupAudioElement → iOS 세션 사망)
- 근거: 반복적인 단발 패치 → 회귀 → 재패치 사이클 발생

## LR-005: iOS 백그라운드 가드 3종 세트 — 동시 운영 필수, 부분 제거 금지 (2026-04-28)

- [HARD] `views/tts-engine/modules/audio-state-machine.js` 의 다음 3개 위치는 항상 함께 존재해야 함. 단독 제거 금지:
  1. `AudioInterruptDetector.detectAbnormalPause` (pause 리스너 콜백 내부): `if (document.visibilityState === 'hidden') return;`
  2. `AudioRecoveryStrategy.performRecovery` last resort 분기: `if (window.ttsPlayer.speakNote && document.visibilityState !== 'hidden') { ... }`
  3. `AudioPlaybackWatchdog.checkStateConsistency` 첫 줄: `if (document.visibilityState === 'hidden') return;`
- 이 3개 가드의 역할: 백그라운드에서 iOS 가 발화하는 정상 pause / transient mismatch 를 abnormal 로 오분류해 recovery 사이클을 발동시키는 것 방지. recovery 가 `audioElement.src` 를 재할당하면 iOS 오디오 세션이 즉시 종료됨.
- 백그라운드 복구는 100% `tts-engine/view.js` 의 `visibilitychange` 핸들러 책임. state-machine 은 hidden 동안 손대지 않는다.
- 리팩토링 / 코드 정리 시 "안 쓰이는 가드처럼 보임" 으로 제거 금지. 5838bea + 092900e (2026-04-15) 에서 회귀 대응으로 추가됐다가 d4c6b69 (2026-04-25) 의 정리 리팩토링에서 셋 다 한꺼번에 사라져 통합노트 새 탭 열기 → TTS 재생 중단 회귀 발생.
- 근거: 2026-04-28 사용자 보고 — iPhone 15 Pro Max, TTS 재생 중 통합노트 새 탭 열기 → 재생 중단. 추적 결과 d4c6b69 가 가드 3개를 인지 없이 동시 제거한 것이 원인.

## LR-006: obsidian-tts 형상관리 — Projects 가 SoT, vault 는 sync 대상 (2026-04-25)

- [HARD] **obsidian-tts 코드 수정은 `~/Projects/obsidian-tts/` 에서만** 한다 (git Source of Truth, public repo)
- [HARD] **`~/obsidian/turtlesoup0/3_Resource/obsidian/views/` 직접 편집 금지** — 다음 sync 시 덮어써짐
- [HARD] vault 디렉터리(`~/obsidian/turtlesoup0/`) 안에 `.git` 디렉터리를 두지 않는다 — 다른 ADK/agent 가 실수로 만들면 즉시 제거
- 표준 워크플로:
  1. `~/Projects/obsidian-tts/` 에서 `views/...` 수정
  2. `./scripts/sync-to-vault.sh` 실행 (단방향 rsync, `--dry-run` 으로 미리보기). 볼트에만 있는 수정이 있으면 멈추므로 `--force` 로 덮기 전에 내용을 확인한다
  3. Obsidian 리로드 (Cmd+R 또는 앱 재기동) → 동작 검증
  4. OK 이고 사용자가 커밋을 요청하면 Projects 에서 `git commit + git push origin <branch>`
- sync 스크립트가 제외하는 파일:
  - `.DS_Store`, `*.bak*`, `*.broken-*`, `obsidian-tts-config.md`, `TTS 발음 사전.md`, `CODE-ANALYSIS-*.md` (vault 에서 직접 관리하는 파일 보존)
- 새 기능 작업은 `feat/<name>` 브랜치에서 진행, main 직접 푸시 지양
- 커밋 메시지에 변경 항목을 bullet 로 명시
- 근거: 2026-04-25 vault 와 Projects 의 tts-engine/view.js 가 768줄 vs 1588줄 로 디버전스 → Task 2(shuffle+domain) 를 main 에 cherry-pick 불가 사태 → feat/phase1-background-tts 14 커밋으로 정리 + sync 스크립트 도입으로 SoT 단일화. 이전엔 일관된 룰이 없어 Task 1 양쪽 동기 편집, Task 2 vault only 등 매번 다른 판단으로 정합성 무너졌음.
