# 출제예상 TTS — iPhone·iPad·Mac 위젯 앱

옵시디언 `TTS 출제예상 읽기 v5` 노트의 재생 기능을 홈 화면 위젯으로 옮긴 앱.
위젯 버튼(재생/정지·이전·다음)은 `AudioPlaybackIntent` 라 **앱을 열지 않고** 백그라운드에서 재생된다 (iOS 17+).

## 동작 구조

```
옵시디언 TTS 노트 ──PUT /api/playlist──▶ tts-proxy(맥미니 :5051) ◀──GET── iOS 앱/위젯
 (필터·정렬·정제 텍스트·캐시키 계산)        playlist.json                     │
                                         /api/cache/<key>  ◀── 오디오 재사용 ─┤
                                         /api/tts-stream   ◀── 캐시 미스 시 합성 → PUT 캐시
                                         /api/playback-position ◀▶ 이어 듣기 위치 공유
```

- 재생 순서·인덱스는 옵시디언이 게시한 목록과 같다 → 옵시디언과 앱이 이어 듣기 위치를 공유.
- 캐시 키는 옵시디언이 계산해 넘기므로 서버/앱이 재구현하지 않는다 (불일치 방지).
- 다음 노트는 재생 중에 미리 받아 큐에 넣는다 (백그라운드 끊김 방지). 기기 캐시 상한 500MB.

## 배포 순서

### 1. 서버 (tts-proxy) — `/api/playlist` 추가

```bash
bash ~/Projects/obsidian-tts/patches/ios-widget/deploy-server.sh
```

- git 브랜치/작업 트리는 건드리지 않는다. `feat/tts-normalizer`(실행 중 이미지의 원본, 축약어 정규화 포함)를
  `patches/ios-widget/build/` 로 꺼내 패치를 적용해 빌드한다.
- 실행 중 컨테이너의 환경변수(백엔드·정규화·CORS)를 `.env.widget-deploy` 로 복제해 그대로 재기동.
- 교체 전 이미지를 `:pre-widget-<시각>` 으로 백업하고, 끝에 롤백 명령을 출력한다. 로그: `patches/ios-widget/deploy-*.log`
- 소스 저장소에는 커밋하지 않는다 → 영구 반영은 `feat/tts-normalizer` 에 패치 커밋 필요.

### 2. 옵시디언 — 재생목록 게시 (적용 완료)

- `3_Resource/obsidian/views/tts-playlist/view.js` 추가 (저장소 `views/tts-playlist/` 에도 동일 사본)
- TTS 노트 마지막에 `dv.view("…/tts-playlist", { pages })` 한 줄 추가 (원본: `*.md.bak-widget`)
- 노트를 열면 백그라운드로 게시된다. 카테고리 미선택(빈 목록)이면 게시하지 않는다.
- 끄기: 개발자 콘솔에서 `localStorage.setItem('ttsPlaylist_disabled','true')`
- 강제 재게시: `ttsPlaylistPublisher.schedule(<pages>, { force: true })`

### 3. 앱 빌드 (Xcode 필요)

팀 ID 는 `.team-id` 파일(git 제외)이나 `TEAM_ID` 환경변수로 준다.

```bash
bash ~/Projects/obsidian-tts/ios/TTSPlayer/build-app.sh            # 프로젝트 생성 + 컴파일 검사 + Xcode 열기
bash ~/Projects/obsidian-tts/ios/TTSPlayer/build-app.sh --install  # 서명 빌드 + 연결된 아이폰·아이패드에 설치
bash ~/Projects/obsidian-tts/ios/TTSPlayer/build-app.sh --mac      # 서명 빌드 + 이 맥의 /Applications 에 설치
```

- 처음 한 번: Xcode > Settings > Accounts 에 Apple ID 로그인, 케이블로 연결해 이 맥 신뢰, 아이폰 설정 > 개인정보 보호 및 보안 > 개발자 모드 켜기.
- 페어링한 뒤에는 같은 네트워크에서 무선으로 설치된다.
- 홈 화면 길게 누르기 → 위젯 추가 → "출제예상 TTS" (소/중).
- App Group `group.com.turtlesoup0.ttsplayer` 가 이미 다른 팀에 등록돼 있으면 `project.yml` 과
  `Shared/Models.swift` 의 `AppConfig.appGroup` 을 같이 바꾼다.
- 아이콘은 `swift tools/make-icon.swift` 로 다시 만든다.
- 아이폰에서 Tailscale 이 꺼져 있으면 `https://tts.tech-insight.org` 로 자동 전환 (터널은 100초 응답 제한 → 긴 노트 첫 합성은 실패할 수 있음).

### 4. 1년 만료 자동 재설치 (유료 팀)

```bash
bash ~/Projects/obsidian-tts/ios/TTSPlayer/autorenew/install-autorenew.sh            # 등록
bash ~/Projects/obsidian-tts/ios/TTSPlayer/autorenew/install-autorenew.sh --uninstall
```

로그인 시 + 매일 21:17 확인, 기기별 서명 만료 7일 전부터 재설치. 기기별 만료일은 이 맥에서 `--install` 이나
`--mac` 으로 설치할 때 `autorenew/expires/` 에 기록되므로, 그 뒤부터 동작한다. 로그: `autorenew/renew.log`

## 알려진 한계

- Mac 의 위젯 목록에는 아이폰 위젯을 비춘 것도 나올 수 있다. 그것은 아이폰에서 재생되므로 '출제예상 TTS (Mac)' 을 쓴다.
- 앱이 강제 종료된 상태에서는 위젯의 재생 표시가 마지막 상태로 남는다 (버튼을 누르면 정상화).
- 옵시디언과 앱을 **동시에** 재생하면 서로 위치를 덮어쓴다 (마지막에 시작한 쪽 기준).
- 터널(외부망) 경로는 인증이 없다. 재생목록에 노트 정의·키워드 텍스트가 들어가므로
  터널을 계속 열어 둘 거라면 토큰 인증 추가를 권장.
