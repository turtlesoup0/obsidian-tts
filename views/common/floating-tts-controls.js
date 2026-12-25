// ============================================
// floating-tts-controls: 화면 고정 TTS 컨트롤 위젯 (전역 싱글톤)
//
// BUG-17 (2026-07-31): 이 위젯은 원래 integrated-ui/view.js 의 initUI() 안에서
//   만들어졌다. 그래서 두 가지가 잘못 결합돼 있었다:
//     ① 생성이 "통합노트 테이블 렌더 성공(rows > 0)" 에 종속 → 카테고리 0건이면
//        위젯 자체가 존재하지 않았다. 컨트롤 대상은 전역 window.ttsPlayer 이지
//        테이블이 아니므로 잘못된 결합.
//     ② teardown 후 재생성이 dataviewjs 블록 재실행에 의존했는데, PartialUpdate 가
//        renderer.render 를 no-op 으로 치환해 두었으므로 통합노트를 연 채 teardown 이
//        한 번 발화하면 위젯이 영구 소실됐다 ("TTS 노트 갔다 와야 복귀" 회귀 계열).
//
// BUG-15 (2026-07-31): 표시 판정이 `document.body.contains(table)` 이었다.
//   Obsidian 데스크톱은 백그라운드 탭/스플릿의 뷰 DOM 을 유지하므로 통합노트가
//   어느 탭에든 열려 있으면 항상 참 → 다른 노트(TTS 읽기 노트 등)를 보고 있어도
//   position:fixed 위젯이 화면에 계속 떠 있었다.
//   → 이제 **활성 leaf 가 호스트 컨테이너를 포함할 때만** 표시한다.
//
// 수명주기
//   ensure(opts)   최초 1회 DOM/CSS/이벤트 생성. 반복 호출 무해. rows 와 무관.
//   mount(host)    노트가 자기 컨테이너 + 노트 전용 핸들러를 등록/갱신 (같은 id면 갱신).
//   unmount(id)    호스트 해제. 위젯 DOM 은 남고 표시만 꺼진다.
//
// 호스트 미등록/미활성 상태에서도 재생 컨트롤(⏮ ▶ ⏭)은 window.ttsPlayer 만 있으면
// 동작한다. 노트 종속 기능(🎙️ 위치 이동, 자동이동 토글)만 호스트 핸들러를 요구한다.
// ============================================

if (!window.FloatingTTSControls) {

    const STYLE_ID = 'floating-tts-controls-style';
    const CONTAINER_CLASS = 'integrated-ui-buttons-container';

    const POS_KEY = 'ttsFloatingBarPos';   // { fx, fy } — 여백을 뺀 가용 영역 대비 비율
    const EDGE = 8;                        // 화면 가장자리 최소 여백(px)
    const DRAG_THRESHOLD = 6;              // 이만큼 움직여야 드래그로 친다 (탭 오인 방지)
    const INTERACTIVE = 'button, select, input, a, .in-tts-toggle-switch';

    // 2026-08-20: ⏮ ▶ ⏭ 🎙️ 는 플랫폼마다 크기·기준선·색(컬러 이모지)이 달라
    // 버튼 정렬이 iOS/데스크톱에서 서로 어긋났다. 선(stroke) 아이콘으로 통일한다.
    // width/height 를 *속성으로만* 주면 WebKit 은 flex 항목이 된 SVG 의 고유 크기를
    // 확정하지 못해 0 에 가깝게 줄여버린다 (iPad 에서 전송 아이콘이 사라지던 원인 —
    // 아이콘이 없는 게 아니라 몇 px 로 찌부러져 있었다).
    // 인라인 style 로 폭·높이·flex 를 못 박아 어떤 바깥 CSS/레이아웃 압력에도 버티게 한다.
    const svg = (inner, w = 18) =>
        `<svg width="${w}" height="${w}" viewBox="0 0 24 24" ` +
        `style="width:${w}px;height:${w}px;min-width:${w}px;min-height:${w}px;` +
        `flex:0 0 auto;display:block;pointer-events:none;" ` +
        `fill="none" stroke="currentColor" ` +
        `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

    const ICON = {
        prev: svg('<path d="M19 20 9 12l10-8v16z" fill="currentColor" stroke="none"/><line x1="5" y1="19" x2="5" y2="5"/>'),
        next: svg('<path d="M5 4l10 8-10 8V4z" fill="currentColor" stroke="none"/><line x1="19" y1="5" x2="19" y2="19"/>'),
        play: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>', 20),
        pause: svg('<rect x="7" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" stroke="none"/>', 20),
        loading: svg('<path d="M12 3a9 9 0 1 0 9 9"/>', 20),
        pin: svg('<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.6"/>', 17)
    };

    window.FloatingTTSControls = {
        _built: false,
        _hosts: new Map(),      // id → host
        _els: null,             // { container, rightGroup, playbackControls, ttsBtn, toggleSwitch, statusSpan, playBtn }
        _workspaceRefs: [],
        _pollTimer: null,
        _engineLoading: false,
        _wiredAudios: new WeakSet(),
        _breakpoints: { mobile: 768, tablet: 1150 },

        /** 노출용 엘리먼트 참조 (호스트가 라벨/상태를 직접 갱신할 때 사용) */
        get els() { return this._els; },

        isMobile() { return window.innerWidth < this._breakpoints.mobile; },

        // ============================================
        // 1) 생성 — 최초 1회
        // ============================================
        ensure({ lowEndMode = false, breakpoints } = {}) {
            if (breakpoints) this._breakpoints = breakpoints;
            if (this._built && document.body.contains(this._els?.container)) {
                this.refreshVisibility();
                return this._els;
            }

            this._injectStyles(lowEndMode);

            // 이전 세션(구버전 integrated-ui)이 남긴 위젯 잔존물 정리
            document.querySelectorAll('.' + CONTAINER_CLASS).forEach(el => el.remove());

            const container = document.createElement('div');
            container.className = CONTAINER_CLASS;
            container.style.display = 'none';   // 활성 호스트가 생길 때까지 숨김

            // ── 우측 그룹: 자동이동 토글 + TTS 위치 버튼 ──
            const rightGroup = document.createElement('div');
            rightGroup.className = 'in-right-group';

            const toggleContainer = document.createElement('div');
            toggleContainer.className = 'in-tts-toggle-container';

            const label = document.createElement('label');
            label.className = 'in-tts-toggle-label';
            label.textContent = '자동 이동';

            const toggleSwitch = document.createElement('div');
            const enabledAtBoot = localStorage.getItem('ttsAutoMoveEnabled') !== 'false';
            toggleSwitch.className = `in-tts-toggle-switch ${enabledAtBoot ? 'active' : ''}`;
            const slider = document.createElement('div');
            slider.className = 'in-tts-toggle-slider';
            toggleSwitch.appendChild(slider);

            const statusSpan = document.createElement('span');
            statusSpan.id = 'tts-auto-status';
            statusSpan.textContent = enabledAtBoot ? '●' : '○';
            statusSpan.style.cssText = `font-size: 8px; margin-left: 4px; color: ${enabledAtBoot ? 'var(--color-green, #4CAF50)' : 'var(--text-faint, #888)'};`;

            toggleContainer.append(label, toggleSwitch, statusSpan);

            const ttsBtn = document.createElement('button');
            ttsBtn.className = 'in-action-btn tts-goto-btn';
            // 2026-08-20: 배경색을 인라인에 박지 않는다 — CSS 가 accent 변수를 따라간다

            rightGroup.append(toggleContainer, ttsBtn);

            // ── 좌측 재생 컨트롤 (노트 무관 — window.ttsPlayer 만 필요) ──
            const playbackControls = document.createElement('div');
            playbackControls.className = 'in-playback-controls';

            const makeBtn = (cls, text, onclick) => {
                const b = document.createElement('button');
                b.className = `in-playback-btn ${cls}`;
                b.type = 'button';
                b.innerHTML = text;
                // iOS Safari 호환: 단순 click 만 사용 (ontouchstart preventDefault + click() 패턴은
                // display:flex 소형 버튼 조합에서 터치→클릭 디스패치 실패 사례 있음)
                b.addEventListener('click', onclick);
                // 테스트에서 Promise 를 await 할 수 있도록 핸들러 노출 (click 은 반환값이 없다)
                b.__onActivate = onclick;
                return b;
            };

            // TTS 엔진은 TTS 읽기 노트에서만 로드된다. 통합노트를 먼저 연 세션에서는
            // window.ttsPlayer 가 없어서 재생 버튼이 무반응이었다 (구버전은 옵셔널 체이닝으로
            // *조용히* 아무것도 안 했고, 그게 더 나쁜 UX 였다).
            // → 호스트가 onEnsureEngine 을 제공하면 첫 클릭 시 지연 로드한다.
            const requirePlayer = (fn) => async () => {
                if (window.ttsPlayer?.state) { fn(); return; }

                const host = this._activeHost();
                if (!host?.onEnsureEngine) {
                    this._notice('TTS 엔진이 로드되지 않았습니다. TTS 읽기 노트를 먼저 열어주세요.');
                    return;
                }

                if (this._engineLoading) return;   // 연타 방어
                this._engineLoading = true;
                const restore = playBtn.innerHTML;
                playBtn.innerHTML = ICON.loading;
                try {
                    await host.onEnsureEngine();
                } catch (e) {
                    console.warn('[floating-tts-controls] TTS 엔진 지연 로드 실패:', e?.message);
                } finally {
                    this._engineLoading = false;
                    playBtn.innerHTML = restore;
                }

                if (!window.ttsPlayer?.state) {
                    this._notice('TTS 엔진 로드에 실패했습니다. TTS 읽기 노트를 열어주세요.');
                    return;
                }
                this._wirePlayState();
                fn();
            };

            const prevBtn = makeBtn('in-playback-prev', ICON.prev, requirePlayer(() => window.ttsPlayer.previous?.()));
            const playBtn = makeBtn('in-playback-play', ICON.play, requirePlayer(() => window.ttsPlayer.togglePlayPause?.()));
            const nextBtn = makeBtn('in-playback-next', ICON.next, requirePlayer(() => window.ttsPlayer.next?.()));
            playbackControls.append(prevBtn, playBtn, nextBtn);

            // ── 재생 중 표시 (노트 무관 — ttsPlayer 상태만 읽는다) ──
            const nowLabel = document.createElement('span');
            nowLabel.className = 'in-now-playing';

            // 2026-08-20: 이전에는 playbackControls 가 화면 좌하단, rightGroup 이 우하단에
            // 각각 position:fixed 로 붙어 있었다. 모바일에서 한 손으로 둘 다 닿지 않았고,
            // 재생 중인 토픽을 보려면 매번 위로 스크롤해야 했다.
            //   → 하나의 바(.in-bar)로 묶고 그 안에 현재 토픽을 함께 보여준다.
            // container 자체는 display 를 refreshVisibility 가 'block'/'none' 으로 조작하므로
            // (테스트도 그 값을 검사한다) 레이아웃은 반드시 안쪽 .in-bar 가 맡아야 한다.
            const bar = document.createElement('div');
            bar.className = 'in-bar';
            bar.append(playbackControls, nowLabel, rightGroup);

            container.append(bar);
            document.body.appendChild(container);

            // detached 엘리먼트에 innerHTML 로 SVG 를 넣으면 일부 WebKit 빌드가
            // 네임스페이스를 잘못 잡아 도형이 그려지지 않는다. 문서에 붙은 뒤 한 번 더
            // 넣어 준다 (playBtn 은 _wirePlayState → _updatePlayBtn 이 다시 채운다).
            prevBtn.innerHTML = ICON.prev;
            nextBtn.innerHTML = ICON.next;

            this._els = { container, bar, nowLabel, rightGroup, playbackControls, toggleContainer, ttsBtn, toggleSwitch, statusSpan, playBtn };

            // ── 노트 종속 핸들러 위임 ──
            ttsBtn.onclick = async () => {
                const host = this._activeHost();
                if (!host?.onGotoPosition) {
                    this._notice('통합노트가 활성 상태일 때만 위치 이동을 사용할 수 있습니다.');
                    return;
                }
                await host.onGotoPosition();
            };

            toggleSwitch.onclick = async () => {
                const host = this._activeHost();
                if (!host?.onToggleAutoMove) {
                    this._notice('통합노트가 활성 상태일 때만 자동 이동을 사용할 수 있습니다.');
                    return;
                }
                await host.onToggleAutoMove(!toggleSwitch.classList.contains('active'));
            };

            this._applyTTSButtonLabel();
            this._wirePlayState();
            this._wireVisibility();
            this._wireResize();
            this._wireDrag();
            this._applyStoredPosition();

            this._built = true;
            window.ttsLog?.('✅ [floating-tts-controls] 위젯 생성 (전역 싱글톤)');
            return this._els;
        },

        // ============================================
        // 2) 호스트 등록 / 해제
        // ============================================
        /**
         * @param {Object} host
         *   id                 필수. 같은 id 로 다시 부르면 갱신(재생성 아님).
         *   filePath           **표시 판정의 기준.** 이 파일이 활성일 때만 위젯이 보인다.
         *                      (DOM 노드 대신 경로를 쓰는 이유는 _activeHost 주석 참조)
         *   containerEl        filePath 를 못 구한 경우의 폴백 판정용
         *   onGotoPosition     () => Promise  (없으면 🎙️ 버튼이 안내만 표시)
         *   onToggleAutoMove   (nextEnabled: boolean) => Promise
         *   onEnsureEngine     () => Promise  TTS 엔진 지연 로드 (재생 버튼 최초 클릭 시)
         */
        mount(host) {
            if (!host?.id) {
                console.warn('[floating-tts-controls] mount 에는 id 가 필요합니다');
                return;
            }
            if (!host.filePath && !host.containerEl) {
                console.warn('[floating-tts-controls] mount 에는 filePath 또는 containerEl 이 필요합니다');
                return;
            }
            // 부분 갱신 허용: 이미 등록된 호스트의 핸들러를 지우지 않도록 merge
            const prev = this._hosts.get(host.id) || {};
            this._hosts.set(host.id, { ...prev, ...host });
            window.ttsLog?.(`🔗 [floating-tts-controls] 호스트 등록: ${host.id} (file=${host.filePath ?? '?'}, 핸들러 ${host.onGotoPosition ? '있음' : '없음'})`);
            this.refreshVisibility();
        },

        unmount(id) {
            if (this._hosts.delete(id)) {
                window.ttsLog?.(`🔌 [floating-tts-controls] 호스트 해제: ${id}`);
            }
            this.refreshVisibility();
        },

        /**
         * 호스트는 유지한 채 노트 종속 핸들러만 회수 (teardown 용).
         * 호스트 자체를 지우면 재-mount 기회가 없을 때 위젯이 영구히 숨는다.
         */
        releaseHandlers(id) {
            const host = this._hosts.get(id);
            if (!host) return;
            delete host.onGotoPosition;
            delete host.onToggleAutoMove;
            delete host.getAutoMoveEnabled;
            window.ttsLog?.(`🧹 [floating-tts-controls] 노트 종속 핸들러 회수: ${id}`);
            this.refreshVisibility();
        },

        // ============================================
        // 3) 표시 판정 — 활성 *파일 경로* 기준 (BUG-15, 2026-07-31 재수정)
        //
        // 1차 구현은 호스트를 DOM 노드(dv.container)로 식별하고
        // "활성 leaf 가 그 노드를 포함하는가 + 노드가 연결돼 있는가" 로 판정했다.
        // 이건 Obsidian 의 DOM 수명주기에 너무 취약했다:
        //   - 마크다운 프리뷰는 스크롤 아웃된 섹션을 detach 한다
        //   - 탭 전환 시 지연(deferred) 뷰의 DOM 이 해제됐다가 재생성된다
        //   - PartialUpdate 가 renderer.render 를 no-op 으로 막아 두면
        //     노트로 돌아와도 dataviewjs 블록이 재실행되지 않아 재-mount 가 없다
        // → 컨테이너가 detach 되는 순간 호스트가 pruning 되고, 다시 등록될 기회가
        //   없어서 **위젯이 영구히 숨겨졌다** (사용자 보고: "통합노트로 돌아오면 위젯이 없음").
        //
        // 파일 경로는 DOM 과 무관한 안정적인 신원이다. 호스트는 명시적 unmount
        // 전까지 유지하고, 표시 여부만 "지금 활성 파일이 이 호스트의 파일인가" 로 판단한다.
        // ============================================
        /** 현재 활성 파일 경로 */
        _activeFilePath() {
            try {
                // activeLeaf.view.file 우선 (포커스된 탭 기준), 없으면 workspace API
                return app.workspace.activeLeaf?.view?.file?.path
                    ?? app.workspace.getActiveFile?.()?.path
                    ?? null;
            } catch (_) {
                return null;
            }
        },

        /** 지금 활성인 호스트 (없으면 null) */
        _activeHost() {
            const activePath = this._activeFilePath();

            for (const host of this._hosts.values()) {
                if (host.filePath && activePath && host.filePath === activePath) return host;
            }

            // filePath 를 못 얻은 호스트에 대한 폴백: DOM 포함 관계로 판정
            // (연결돼 있을 때만 유효 — 여기서 호스트를 삭제하지는 않는다)
            let activeEl = null;
            try { activeEl = app.workspace.activeLeaf?.view?.containerEl ?? null; } catch (_) {}
            if (activeEl) {
                for (const host of this._hosts.values()) {
                    if (host.filePath) continue;   // 경로가 있는 호스트는 위에서 이미 판정됨
                    const el = host.containerEl;
                    if (el && el.isConnected && activeEl.contains(el)) return host;
                }
            }
            return null;
        },

        refreshVisibility() {
            const els = this._els;
            if (!els || !document.body.contains(els.container)) return;

            // ⚠️ 호스트를 DOM 연결 상태로 pruning 하지 않는다 (위 주석 참조).
            //    해제는 명시적 unmount(id) 로만.

            const host = this._activeHost();
            const visible = !!host;
            els.container.style.display = visible ? 'block' : 'none';

            // 노트 종속 컨트롤은 핸들러가 있을 때만 활성 표시
            const hasNoteHandlers = !!(host && host.onGotoPosition);
            els.rightGroup.style.opacity = hasNoteHandlers ? '1' : '0.45';

            if (visible && host?.getAutoMoveEnabled) {
                this.setAutoMoveState(!!host.getAutoMoveEnabled());
            }
        },

        _wireVisibility() {
            const handler = () => this.refreshVisibility();
            const on = (evt) => {
                try {
                    this._workspaceRefs.push(app.workspace.on(evt, handler));
                } catch (e) {
                    window.ttsLog?.(`⚠️ [floating-tts-controls] ${evt} 등록 실패:`, e?.message);
                }
            };
            // active-leaf-change 만으로는 *같은 leaf 안에서 파일만 바뀌는* 전환을
            // 안정적으로 못 잡는다 → file-open / layout-change 로 보강 (BUG-15)
            on('active-leaf-change');
            on('file-open');
            on('layout-change');
            handler();
        },

        _wireResize() {
            let timer = null;
            window.addEventListener('resize', () => {
                clearTimeout(timer);
                timer = setTimeout(() => {
                    this._applyTTSButtonLabel();
                    // 회전/분할 화면으로 뷰포트가 바뀌면 저장된 위치가 화면 밖일 수 있다
                    this._applyStoredPosition();
                }, 300);
            });
        },

        // ============================================
        // 4-1) 드래그 이동 (2026-08-20)
        //
        // 컨테이너는 position:fixed 하나뿐이라 인라인 left/top 으로 옮긴다.
        // 주의점 두 가지:
        //   ① CSS 가 해상도별로 left/right/bottom 을 잡고 있으므로, 옮기는 순간
        //      right/bottom/transform 을 auto/none 으로 눌러야 규칙과 싸우지 않는다.
        //      (모바일 전폭 바는 이때 내용 크기로 줄어든다 — 더블탭으로 되돌린다)
        //   ② 버튼 위에서 시작한 포인터는 드래그로 치지 않고, 그 밖에서도
        //      DRAG_THRESHOLD 를 넘겨야 이동을 시작한다. 그래야 탭이 죽지 않는다.
        // 위치는 뷰포트 대비 *비율* 로 저장한다 — 아이패드 회전처럼 뷰포트가 크게
        // 바뀌어도 상대 위치가 유지된다.
        // ============================================
        _wireDrag() {
            const els = this._els;
            if (!els || els.bar.__dragWired) return;
            els.bar.__dragWired = true;

            const bar = els.bar;
            let drag = null;

            bar.addEventListener('pointerdown', (e) => {
                if (e.button != null && e.button !== 0) return;
                if (e.target?.closest?.(INTERACTIVE)) return;
                const r = els.container.getBoundingClientRect();
                drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
                try { bar.setPointerCapture(e.pointerId); } catch (_) {}
            });

            bar.addEventListener('pointermove', (e) => {
                if (!drag || e.pointerId !== drag.id) return;
                const dx = e.clientX - drag.x;
                const dy = e.clientY - drag.y;
                if (!drag.moved) {
                    if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
                    drag.moved = true;
                    bar.classList.add('in-dragging');
                    // 측정 전에 CSS 앵커를 먼저 푼다 (풀고 나서 재면 폭 변화가 이미 반영됨)
                    this._detachFromCssAnchors();
                    drag.left = els.container.getBoundingClientRect().left;
                }
                e.preventDefault();
                this._moveTo(drag.left + dx, drag.top + dy);
            });

            const end = (e) => {
                if (!drag || e.pointerId !== drag.id) return;
                if (drag.moved) {
                    bar.classList.remove('in-dragging');
                    this._storePosition();
                }
                try { bar.releasePointerCapture(drag.id); } catch (_) {}
                drag = null;
            };
            bar.addEventListener('pointerup', end);
            bar.addEventListener('pointercancel', end);

            // 더블탭/더블클릭 → 기본 위치 복귀
            bar.addEventListener('dblclick', (e) => {
                if (e.target?.closest?.(INTERACTIVE)) return;
                this.resetPosition();
                this._notice('재생 위젯 위치를 기본값으로 되돌렸습니다.');
            });
        },

        /** 해상도별 CSS 앵커(left/right/bottom/transform)를 해제한다. */
        _detachFromCssAnchors() {
            const c = this._els?.container;
            if (!c) return;
            c.style.right = 'auto';
            c.style.bottom = 'auto';
            c.style.transform = 'none';
        },

        /** 화면 안으로 클램프해서 이동. */
        _moveTo(left, top) {
            const els = this._els;
            if (!els) return;
            const r = els.bar.getBoundingClientRect();
            const maxL = Math.max(EDGE, window.innerWidth - r.width - EDGE);
            const maxT = Math.max(EDGE, window.innerHeight - r.height - EDGE);
            els.container.style.left = Math.min(Math.max(EDGE, left), maxL) + 'px';
            els.container.style.top = Math.min(Math.max(EDGE, top), maxT) + 'px';
        },

        _storePosition() {
            const els = this._els;
            if (!els) return;
            const r = els.bar.getBoundingClientRect();
            const availX = Math.max(1, window.innerWidth - r.width - EDGE * 2);
            const availY = Math.max(1, window.innerHeight - r.height - EDGE * 2);
            const pos = {
                fx: Math.min(1, Math.max(0, (r.left - EDGE) / availX)),
                fy: Math.min(1, Math.max(0, (r.top - EDGE) / availY))
            };
            try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (_) {}
        },

        /** 저장된 비율 위치를 현재 뷰포트에 맞춰 적용. 없으면 CSS 기본값으로 둔다. */
        _applyStoredPosition() {
            const els = this._els;
            if (!els) return;
            const c = els.container;

            let pos = null;
            try { pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (_) {}
            if (!pos || typeof pos.fx !== 'number' || typeof pos.fy !== 'number') {
                c.style.left = c.style.top = c.style.right = c.style.bottom = c.style.transform = '';
                return;
            }

            // display:none 상태에서는 크기를 못 잰다 — 잠깐 보이지 않게 띄워서 측정
            const hidden = c.style.display === 'none';
            if (hidden) { c.style.visibility = 'hidden'; c.style.display = 'block'; }
            this._detachFromCssAnchors();
            const r = els.bar.getBoundingClientRect();
            if (hidden) { c.style.display = 'none'; c.style.visibility = ''; }

            const availX = Math.max(1, window.innerWidth - r.width - EDGE * 2);
            const availY = Math.max(1, window.innerHeight - r.height - EDGE * 2);
            this._moveTo(EDGE + pos.fx * availX, EDGE + pos.fy * availY);
        },

        /** 저장된 위치를 지우고 해상도별 기본 위치로 복귀. */
        resetPosition() {
            try { localStorage.removeItem(POS_KEY); } catch (_) {}
            const c = this._els?.container;
            if (c) c.style.left = c.style.top = c.style.right = c.style.bottom = c.style.transform = '';
        },

        // ============================================
        // 4) 재생 상태 반영 (노트 무관)
        // ============================================
        _updatePlayBtn() {
            const els = this._els;
            if (!els) return;
            const st = window.ttsPlayer?.state;
            const audio = st?.audioElement;
            const isPlaying = !!(st && st.isPlaying && !st.isPaused && !st.isStopped && audio && !audio.paused);
            els.playBtn.innerHTML = isPlaying ? ICON.pause : ICON.play;
            els.playBtn.classList.toggle('in-playing', isPlaying);
            this._updateNowLabel(st);
        },

        /** 바 안의 "지금 읽는 중" 표시. 위로 스크롤하지 않고도 위치를 알 수 있게 한다. */
        _updateNowLabel(st) {
            const els = this._els;
            if (!els?.nowLabel) return;
            const state = st ?? window.ttsPlayer?.state;
            const idx = state?.currentIndex ?? -1;
            const page = idx >= 0 ? state?.pages?.[idx] : null;
            if (!page) {
                els.nowLabel.textContent = '';
                els.nowLabel.classList.add('in-now-empty');
                return;
            }
            els.nowLabel.classList.remove('in-now-empty');
            els.nowLabel.textContent = page.file?.name ?? '';
            els.nowLabel.title = `${idx + 1} / ${state.pages.length} — ${page.file?.name ?? ''}`;
        },

        _wireAudio(audio) {
            if (!audio || this._wiredAudios.has(audio)) return;
            this._wiredAudios.add(audio);
            ['play', 'pause', 'playing', 'ended', 'emptied'].forEach(ev => {
                audio.addEventListener(ev, () => this._updatePlayBtn());
            });
            // audio 가 cloneNode 로 재생성되면 리스너가 자동 누락되므로 명시적 해제는
            // audio 자체의 GC 에 위임 (WeakSet 사용 — 누수 없음)
        },

        _wirePlayState() {
            this._updatePlayBtn();
            this._wireAudio(window.ttsPlayer?.state?.audioElement);

            if (this._pollTimer) clearInterval(this._pollTimer);
            // audio 재생성 등 edge 케이스 보조용 폴링 (이벤트가 주 경로)
            this._pollTimer = setInterval(() => {
                this._updatePlayBtn();
                this._wireAudio(window.ttsPlayer?.state?.audioElement);
            }, window.TTS_CONSTANTS?.INTERVALS?.PLAY_STATE_POLL_MS ?? 2000);
        },

        // ============================================
        // 5) 표시 헬퍼 (호스트가 호출)
        // ============================================
        _applyTTSButtonLabel(text) {
            const els = this._els;
            if (!els) return;
            if (text != null) {
                // 호스트가 진행 상황 문자열을 넘기는 경로 — 이스케이프 걱정 없이 textContent
                els.ttsBtn.textContent = text;
            } else {
                els.ttsBtn.innerHTML = ICON.pin + (this.isMobile() ? '' : '<span>위치 이동</span>');
            }
            els.ttsBtn.style.maxWidth = this.isMobile() ? '' : '180px';
        },

        setTTSButtonLabel(text) { this._applyTTSButtonLabel(text); },
        resetTTSButtonLabel() { this._applyTTSButtonLabel(); },
        setTTSButtonOpacity(v) { if (this._els) this._els.ttsBtn.style.opacity = v; },

        /** 자동이동 토글 on/off 표시 */
        setAutoMoveState(enabled) {
            const els = this._els;
            if (!els) return;
            els.toggleSwitch.classList.toggle('active', !!enabled);
            els.statusSpan.style.color = enabled ? 'var(--color-green, #4CAF50)' : 'var(--text-faint, #888)';
            els.statusSpan.textContent = enabled ? '●' : '○';
        },

        /** SSE 동기화 상태 점 표시 */
        setStatus({ color, text, title }) {
            const els = this._els;
            if (!els) return;
            if (color) els.statusSpan.style.color = color;
            if (text) els.statusSpan.textContent = text;
            if (title !== undefined) els.statusSpan.title = title;
        },

        /**
         * 콘솔 진단: window.FloatingTTSControls.diagnose()
         * 위젯이 안 보일 때 "활성 파일 경로 vs 등록된 호스트 경로" 를 바로 확인한다.
         */
        diagnose() {
            const info = {
                built: this._built,
                containerInDom: !!(this._els && document.body.contains(this._els.container)),
                display: this._els?.container.style.display,
                activeFilePath: this._activeFilePath(),
                hosts: [...this._hosts.values()].map(h => ({
                    id: h.id,
                    filePath: h.filePath ?? '(없음 — DOM 폴백)',
                    containerConnected: !!h.containerEl?.isConnected,
                    handlers: {
                        gotoPosition: !!h.onGotoPosition,
                        toggleAutoMove: !!h.onToggleAutoMove,
                        ensureEngine: !!h.onEnsureEngine
                    }
                })),
                activeHostId: this._activeHost()?.id ?? null,
                ttsPlayerLoaded: !!window.ttsPlayer?.state,
                icons: this._measureIcons()
            };
            console.log('🎛️ [FloatingTTSControls] 진단');
            console.log(JSON.stringify(info, null, 2));
            if (!info.activeHostId) {
                console.log('💡 위젯이 숨겨진 이유: 활성 파일 경로와 일치하는 호스트가 없음.');
                console.log('   activeFilePath 와 hosts[].filePath 를 비교하세요.');
            }
            return info;
        },

        /** 아이콘이 실제로 몇 px 로 그려졌는지 (0 이면 축소/미렌더). */
        _measureIcons() {
            const out = {};
            ['in-playback-prev', 'in-playback-play', 'in-playback-next', 'in-action-btn'].forEach(cls => {
                const btn = this._els?.container.querySelector('.' + cls);
                if (!btn) { out[cls] = '버튼 없음'; return; }
                const svg = btn.querySelector('svg');
                if (!svg) { out[cls] = 'SVG 없음'; return; }
                const r = svg.getBoundingClientRect();
                out[cls] = `${Math.round(r.width)}x${Math.round(r.height)}`;
            });
            return out;
        },

        /** 모바일처럼 콘솔이 없는 환경용 — 아이콘 실측값을 Notice 로 띄운다. */
        diagnoseNotice() {
            const m = this._measureIcons();
            this._notice(Object.entries(m).map(([k, v]) => `${k.replace('in-', '')}: ${v}`).join('\n'));
            return m;
        },

        _notice(message) {
            try {
                if (typeof Notice === 'function') { new Notice(message); return; }
            } catch (_) { /* Notice 미노출 환경 */ }
            console.warn('[floating-tts-controls]', message);
        },

        // ============================================
        // 6) CSS — 위젯 소유 (통합노트 teardown 과 무관하게 유지)
        // 이전에는 integrated-styles.js 가 이 규칙을 갖고 있었고 teardown 시
        // styleEl.remove() 로 함께 사라져, 위젯만 남으면 무스타일이 됐다.
        // ============================================
        _injectStyles(lowEndMode) {
            if (document.getElementById(STYLE_ID)) return;
            const bp = this._breakpoints;
            const el = document.createElement('style');
            el.id = STYLE_ID;
            el.textContent = `
    /* 컨테이너는 위치만 잡는다 — display 는 refreshVisibility 가 block/none 으로 조작한다.
       실제 배치는 안쪽 .in-bar 가 맡는다 (그래야 표시 토글과 레이아웃이 안 싸운다). */
    .${CONTAINER_CLASS} {
        position: fixed; z-index: 800;
        pointer-events: none;
        bottom: calc(20px + env(safe-area-inset-bottom, 0px));
        left: 50%; transform: translateX(-50%);
        max-width: calc(100vw - 24px);
    }
    .${CONTAINER_CLASS} .in-bar { pointer-events: auto; }

    .in-bar {
        /* 빈 곳(패딩·"지금 읽는 중" 영역)을 잡으면 바를 옮길 수 있다.
           touch-action:none 이 있어야 드래그 중 페이지가 같이 스크롤되지 않는다.
           버튼들은 각자 touch-action:manipulation 으로 이 값을 덮는다. */
        touch-action: none;
        cursor: grab;
        display: flex; align-items: center; gap: 8px;
        padding: 8px 10px;
        border-radius: 999px;
        background: var(--background-secondary, #1e1e1e);
        border: 1px solid var(--background-modifier-border, #333);
        box-shadow: 0 6px 24px rgba(0,0,0,.28);
        max-width: 100%;
    }

    /* ── 재생 컨트롤 ── */
    .in-playback-controls {
        display: flex; align-items: center; gap: 4px; flex: 0 0 auto;
    }
    /* flex 항목이 된 아이콘 버튼과 그 안의 SVG 는 절대 축소 대상이 아니다.
       (기본 flex-shrink:1 때문에 옆의 가변 요소가 공간을 요구하면 밀린다) */
    .in-playback-btn, .in-action-btn { flex: 0 0 auto; }
    .in-playback-btn > svg, .in-action-btn > svg { flex: 0 0 auto; }
    .in-playback-btn {
        width: 40px; height: 40px; min-width: 40px; border-radius: 50%; border: 0; padding: 0;
        display: inline-flex; align-items: center; justify-content: center;
        background: transparent; color: var(--text-normal, #e0e0e0);
        cursor: pointer;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
        ${!lowEndMode ? 'transition: transform 0.15s, background-color 0.2s;' : ''}
    }
    .in-bar.in-dragging { cursor: grabbing; user-select: none; }
    .in-bar.in-dragging * { pointer-events: none; }
    .in-playback-btn:hover { background: var(--background-modifier-hover, rgba(128,128,128,.15)); }
    .in-playback-btn:active { transform: scale(0.92); }
    .in-playback-btn.in-playback-play {
        width: 44px; height: 44px; min-width: 44px;
        background: var(--interactive-accent, #9C27B0);
        color: var(--text-on-accent, #fff);
    }
    .in-playback-btn.in-playback-play.in-playing {
        background: var(--color-orange, #FF9800);
    }

    /* ── 지금 읽는 중 ── */
    .in-now-playing {
        cursor: inherit;
        flex: 1 1 0; min-width: 0;
        padding: 0 4px;
        font-size: 12px; color: var(--text-muted, #a0a0a0);
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .in-now-playing.in-now-empty { display: none; }

    /* ── 우측: 자동이동 토글 + 위치 이동 ── */
    .in-right-group {
        display: flex; align-items: center; gap: 8px; flex: none;
        transition: opacity 0.2s;
    }
    .in-tts-toggle-container {
        display: flex; align-items: center; gap: 8px;
        padding: 0 4px 0 8px;
        border-left: 1px solid var(--background-modifier-border, #333);
    }
    .in-tts-toggle-label {
        font-size: 12px; font-weight: 500;
        color: var(--text-muted, #a0a0a0); white-space: nowrap;
    }
    .in-tts-toggle-switch {
        touch-action: manipulation;
        position: relative; width: 38px; height: 22px; flex: none;
        background: var(--background-modifier-border-hover, #555);
        border-radius: 999px; cursor: pointer; transition: background-color 0.2s;
    }
    .in-tts-toggle-switch.active { background: var(--interactive-accent, #9C27B0); }
    .in-tts-toggle-slider {
        position: absolute; top: 2px; left: 2px; width: 18px; height: 18px;
        border-radius: 50%; background: var(--background-primary, #fff);
        box-shadow: 0 1px 3px rgba(0,0,0,.3);
        transition: transform 0.2s;
    }
    .in-tts-toggle-switch.active .in-tts-toggle-slider { transform: translateX(16px); }

    .in-action-btn {
        touch-action: manipulation;
        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        min-width: 40px; height: 40px; padding: 0 12px;
        border: 1px solid var(--background-modifier-border, #333); border-radius: 999px;
        background: var(--background-primary, #2a2a2a);
        color: var(--text-normal, #e0e0e0);
        font-size: 12px; font-weight: 500; font-family: inherit;
        cursor: pointer; white-space: nowrap; overflow: hidden;
        ${!lowEndMode ? 'transition: background-color 0.2s, border-color 0.2s;' : ''}
    }
    .in-action-btn:hover {
        background: var(--background-modifier-hover, rgba(128,128,128,.15));
        border-color: var(--background-modifier-border-hover, #444);
    }

    /* 데스크톱: 본문 한가운데를 가로지르지 않도록 우하단에 붙인다 */
    @media (min-width: ${bp.mobile}px) {
        .${CONTAINER_CLASS} { left: auto; right: 20px; transform: none; }
    }
    /* 모바일: 엄지 하나로 닿도록 하단 전폭 */
    @media (max-width: ${bp.mobile - 1}px) {
        .${CONTAINER_CLASS} { left: 12px; right: 12px; transform: none; max-width: none; }
        /* 터치 타깃은 44px 밑으로 내리지 않는다 (재생은 그보다 크게) */
        .in-bar { gap: 4px; padding: 5px 7px; border-radius: 26px; }
        .in-playback-btn { width: 44px; height: 44px; }
        .in-playback-btn.in-playback-play { width: 48px; height: 48px; }
        .in-tts-toggle-label { display: none; }
        .in-tts-toggle-container { gap: 6px; padding-left: 6px; }
        .in-action-btn { min-width: 44px; height: 44px; padding: 0 10px; }
        /* 좁은 화면에서는 토픽명보다 조작부가 먼저다 */
        .in-now-playing { flex: 1 1 0; font-size: 11px; }
    }
    @media (max-width: 400px) {
        .in-now-playing { display: none; }
    }
`;
            document.head.appendChild(el);
        }
    };

    window.TTS?.registerModule?.('floating-tts-controls', window.FloatingTTSControls);
    window.ttsLog?.('✅ [common/floating-tts-controls] 모듈 로드 완료');
}
