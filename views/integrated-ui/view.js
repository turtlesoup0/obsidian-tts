// ============================================
// integrated-ui: 통합 노트 UI 컴포넌트
// 의존성: tts-core, scroll-manager
// input: { config, domains, lowEndMode, getLayoutMode, TTS_POSITION_READ_ENDPOINT, bookmarkIndex, pages, savedNoteName, dv }
// ============================================

// Load modules (app.vault.read 사용 - Obsidian app:// 프로토콜에서 <script src> 불가)
(async () => {
    const loadVaultModule = async (path) => {
        try {
            const file = app.vault.getAbstractFileByPath(path);
            if (file) {
                const content = await app.vault.read(file);
                new Function(content)();
            } else {
                console.warn(`⚠️ [integrated-ui] 모듈 파일 없음 (무시): ${path}`);
            }
        } catch(e) {
            console.warn(`⚠️ [integrated-ui] 모듈 로드 실패 (무시): ${path}`, e.message);
        }
    };

    await loadVaultModule('3_Resource/obsidian/views/integrated-ui/modules/state-lock.js');
    await loadVaultModule('3_Resource/obsidian/views/integrated-ui/modules/auto-move-manager.js');
    await loadVaultModule('3_Resource/obsidian/views/integrated-ui/modules/position-helpers.js');
    await loadVaultModule('3_Resource/obsidian/views/integrated-ui/modules/integrated-styles.js');
    await loadVaultModule('3_Resource/obsidian/views/integrated-ui/modules/partial-update.js');
    window.ttsLog?.('✅ [integrated-ui] 모듈 로드 완료');

    // 모듈 로드 성공/실패와 무관하게 항상 초기화
    initializeIntegratedUI();
})();

    // Initialization function (called after modules load)
    function initializeIntegratedUI() {

// ttsLog가 없는 환경(tts-core 미로드)에서도 에러 없이 동작하도록 no-op으로 초기화
if (!window.ttsLog) {
    window.ttsLog = () => {};
}

// ================================================================
// [0] TTS 자동 이동 관리자 (리팩토링: SPEC-TTS-AUTOMOVE-001)
// ================================================================

// 노트별 타이머 관리를 위한 Map 구조 (다중 노트 환경 지원)
window.ttsAutoMoveTimers = window.ttsAutoMoveTimers || new Map();
window.ttsAutoMoveStates = window.ttsAutoMoveStates || new Map();

// StateLock, TTSAutoMoveManager: modules/state-lock.js, modules/auto-move-manager.js 에서 로드

// StateLock 인스턴스 생성
if (!window.ttsAutoMoveStateLock) {
    window.ttsAutoMoveStateLock = new window.StateLock();
    window.ttsLog?.('✅ ttsAutoMoveStateLock 인스턴스 생성');
}

// ================================================================
// [1] input에서 필요한 값 추출
// ================================================================
const {
    config: CONFIG,
    domains,
    lowEndMode,
    getLayoutMode,
    TTS_POSITION_READ_ENDPOINT,
    bookmarkIndex,
    pages,
    savedNoteName,
    dv: dvRef,
    buildRowCells   // SPEC-PARTIAL-UPDATE-001: 행 단위 부분 갱신용 빌더
} = input;

// 위치 버튼은 TTS_POSITION_READ_ENDPOINT가 있는 노트(통합노트)에서만 표시
const showPositionButtons = !!TTS_POSITION_READ_ENDPOINT;

// 현재 레이아웃 모드 (모듈 스코프)
let currentLayoutMode = getLayoutMode();

// ================================================================
// [1] 반응형 CSS (modules/integrated-styles.js)
// ================================================================
const styleEl = window.createIntegratedStyles({
    styleId: CONFIG.STYLE_ID,
    breakpoints: CONFIG.BREAKPOINTS,
    lowEndMode
});

// ================================================================
// [2] UI 컴포넌트 + 초기화
// ================================================================
const cleanupHandlers = [];

// SPEC-CATEGORY-FILTER-001: 위젯은 통합노트 본문이 *직접* 생성 (race / 빈 결과 회귀 차단)
// integrated-ui 는 위젯 생성에 관여하지 않음 — 본문이 항상 평가되니 확실.

const initUI = () => {
    // R1.1: 엔드포인트 일치 검증 (TTS v5와 통합 노트가 동일한 엔드포인트 사용 확인)
    window.ttsLog('✅ TTS Position Read Endpoint (통합 노트):', TTS_POSITION_READ_ENDPOINT);
    if (window.playbackPositionManager?.apiEndpoint) {
        const ttsV5Endpoint = window.playbackPositionManager.apiEndpoint;
        window.ttsLog('✅ TTS v5 Endpoint:', ttsV5Endpoint);
        const match = (ttsV5Endpoint === TTS_POSITION_READ_ENDPOINT);
        window.ttsLog(match ? '✅ 엔드포인트 일치 확인!' : '⚠️ 엔드포인트 불일치 감지!');
    } else {
        window.ttsLog('⚠️ TTS v5 playbackPositionManager를 찾을 수 없습니다 (TTS v5 노트를 먼저 실행하세요)');
    }

    const table = dvRef.container.querySelector('.table-view-table');
    if (!table) {
        // Clean up any existing button containers from previous runs
        const existingContainers = document.querySelectorAll('.integrated-ui-buttons-container');
        existingContainers.forEach(container => container.remove());
        return;
    }
    const rows = table.querySelectorAll('tbody tr');
    if (rows.length === 0) {
        return;
    }

    // 2026-06: 재진입 시 옛 buttonContainer 잔존으로 자동이동 토글 / TTS 버튼 중첩되는 회귀.
    // cleanupObserver 가 모바일에서 발화 안 되는 경우 대비 — *무조건* 잔존 제거.
    // [중요] sweep 은 반드시 위 table/rows 가드 통과 이후(재생성이 확정된 시점)에 실행한다.
    //   가드보다 먼저 sweep 하면, PartialUpdate 재렌더 중 테이블이 아직 안 그려진 상태로
    //   재실행될 때 보이던 버튼을 지운 뒤 early-return 해 버려 버튼이 사라진다
    //   (teardown 로그 없이 소멸 → TTS 노트 갔다 와야 복귀). 회귀 가드: button-sweep-ordering.test.js
    document.querySelectorAll(
        '.integrated-ui-buttons-container, .in-right-group, .in-playback-controls, ' +
        '.in-tts-toggle-container, .in-action-btn'
    ).forEach(el => el.remove());

    // 가드: 이미 초기화된 경우 기존 UI 전체 제거 후 재생성
    const existingContainer = table.parentNode.querySelector('.in-search-container');
    if (existingContainer) {
        window.ttsLog('⚠️ initUI 중복 호출 - 기존 UI 전체 제거 후 재초기화');
        // 기존 UI 전체 제거 (검색 컨테이너 포함)
        existingContainer.remove();

        // 기존 버튼/토글/그룹/재생컨트롤 제거 (이중으로 남은 것들 대비)
        document.querySelectorAll('.in-action-btn').forEach(b => b.remove());
        document.querySelectorAll('.in-tts-toggle-container').forEach(b => b.remove());
        document.querySelectorAll('.in-right-group').forEach(b => b.remove());
        document.querySelectorAll('.in-playback-controls').forEach(b => b.remove());
        document.querySelectorAll('.integrated-ui-buttons-container').forEach(b => b.remove());
    }

    // (위젯은 initUI 밖에서 이미 생성됨 — 빈 결과 시에도 표시 보장)

    // 검색/필터 UI
    const searchContainer = document.createElement('div');
    searchContainer.className = 'in-search-container';

    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'in-search-input';
    searchInput.placeholder = '토픽명 검색...';

    const domainSelect = document.createElement('select');
    domainSelect.className = 'in-domain-select';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = '전체 도메인';
    domainSelect.appendChild(defaultOpt);
    domains.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        domainSelect.appendChild(opt);
    });

    const filterCount = document.createElement('span');
    filterCount.className = 'in-filter-count';
    filterCount.textContent = `${rows.length}개 표시`;

    searchContainer.append(searchInput, domainSelect, filterCount);
    table.parentNode.insertBefore(searchContainer, table);

    // 필터링 로직
    const applyFilter = () => {
        const query = searchInput.value.trim().toLowerCase();
        const selectedDomain = domainSelect.value;
        let visibleCount = 0;

        for (let i = 0; i < rows.length; i++) {
            const name = (window.currentPageNames[i] || '').toLowerCase();
            const folder = (window._integratedNotePageFolders[i] || '');
            const matchesSearch = !query || name.includes(query);
            const matchesDomain = !selectedDomain || folder.includes(selectedDomain);

            if (matchesSearch && matchesDomain) {
                rows[i].classList.remove('in-hidden');
                visibleCount++;
            } else {
                rows[i].classList.add('in-hidden');
            }
        }
        filterCount.textContent = `${visibleCount}/${rows.length}개 표시`;
    };

    let searchTimer = null;
    const debouncedSearch = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(applyFilter, CONFIG.SEARCH_DEBOUNCE_MS);
    };
    searchInput.addEventListener('input', debouncedSearch);
    domainSelect.addEventListener('change', applyFilter);

    // 이미지 Lazy Loading
    const loadRowImages = (row) => {
        const imgs = row.querySelectorAll('img.lazy-image[data-src]');
        imgs.forEach(img => {
            img.onload = () => { img.style.background = 'none'; img.classList.add('loaded'); };
            img.onerror = () => {
                img.style.background = 'var(--background-modifier-error-hover, #ffebee)';
                img.style.minHeight = '80px';
                img.alt = '이미지 로드 실패';
            };
            img.src = img.dataset.src;
            img.removeAttribute('data-src');
        });
    };

    const scrollEl = table.closest('.markdown-preview-view') || table.closest('.view-content');
    const scrollRoot = scrollEl && (getComputedStyle(scrollEl).overflowY === 'auto' || getComputedStyle(scrollEl).overflowY === 'scroll') ? scrollEl : null;

    // 초기 로딩: 현재 보이는 행의 이미지 즉시 로드
    // 버그 A 수정 (2026-04-28): viewport.innerHeight 는 DOM 엘리먼트에 없음 → clientHeight 사용
    const loadVisibleImages = () => {
        const viewport = table.closest('.markdown-preview-view') || table.closest('.view-content') || document.documentElement;
        const viewportHeight = viewport.clientHeight || window.innerHeight;
        const viewportRect = viewport.getBoundingClientRect ? viewport.getBoundingClientRect() : { top: 0 };

        for (const row of rows) {
            if (row.classList.contains('in-hidden')) continue;
            // 이미 모든 이미지가 로드된 행은 스킵 (data-src 없음)
            if (!row.querySelector('img.lazy-image[data-src]')) continue;

            const rect = row.getBoundingClientRect();

            // 뷰포트 내에 있거나 근처에 있는 이미지 로드 (300px 마진)
            const relativeTop = rect.top - viewportRect.top;
            if (relativeTop > -300 && relativeTop < viewportHeight + 300) {
                loadRowImages(row);
            }
        }
    };

    // 즉시 보이는 이미지 로드
    setTimeout(() => loadVisibleImages(), 100);

    const rowObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                loadRowImages(entry.target);
                rowObserver.unobserve(entry.target);
            }
        });
    }, {
        root: scrollRoot,
        rootMargin: lowEndMode ? '600px 0px' : '300px 0px',
        threshold: 0.01
    });

    for (const row of rows) {
        if (row.querySelector('img.lazy-image[data-src]')) {
            rowObserver.observe(row);
        }
    }
    cleanupHandlers.push(() => rowObserver.disconnect());

    // ================================================================
    // SPEC-PARTIAL-UPDATE-001: partial-update 가 행 패치 후 호출하는 헬퍼
    // ================================================================
    window.__integratedRowObserver = rowObserver;
    window.__integratedReobserveImages = (row) => {
        const lazyImgs = row.querySelectorAll('img.lazy-image[data-src]');
        if (lazyImgs.length === 0) return;
        const viewport = table.closest('.markdown-preview-view') || table.closest('.view-content') || document.documentElement;
        const viewportHeight = viewport.clientHeight || window.innerHeight;
        const viewportRect = viewport.getBoundingClientRect ? viewport.getBoundingClientRect() : { top: 0 };
        const rect = row.getBoundingClientRect();
        const relativeTop = rect.top - viewportRect.top;
        if (relativeTop > -300 && relativeTop < viewportHeight + 300) {
            loadRowImages(row);
        } else {
            rowObserver.observe(row);
        }
    };
    cleanupHandlers.push(() => {
        if (window.__integratedRowObserver === rowObserver) delete window.__integratedRowObserver;
        if (window.__integratedReobserveImages) delete window.__integratedReobserveImages;
    });

    // 버그 B 안전망 (2026-04-28): IntersectionObserver root 가 잘못 잡힐 경우 대비
    // window/document 스크롤 이벤트로도 미로드 이미지 스캔 (debounced 150ms, passive)
    // 모든 이미지 로드 완료 시 자동 해제
    let scrollFallbackTimer = null;
    const scrollFallbackTargets = [window, document];
    const scrollFallbackHandler = () => {
        if (scrollFallbackTimer) return;
        scrollFallbackTimer = setTimeout(() => {
            scrollFallbackTimer = null;
            loadVisibleImages();
            // 미로드 이미지가 더 이상 없으면 리스너 해제 (영구 부하 방지)
            const remaining = document.querySelector('img.lazy-image[data-src]');
            if (!remaining) {
                scrollFallbackTargets.forEach(t => t.removeEventListener('scroll', scrollFallbackHandler, true));
                window.ttsLog?.('🧹 [LazyLoad] 모든 이미지 로드 완료 - 스크롤 폴백 해제');
            }
        }, 150);
    };
    scrollFallbackTargets.forEach(t => t.addEventListener('scroll', scrollFallbackHandler, { passive: true, capture: true }));
    cleanupHandlers.push(() => {
        scrollFallbackTargets.forEach(t => t.removeEventListener('scroll', scrollFallbackHandler, true));
        if (scrollFallbackTimer) {
            clearTimeout(scrollFallbackTimer);
            scrollFallbackTimer = null;
        }
    });

    // 위치 버튼: 통합노트(TTS_POSITION_READ_ENDPOINT 있는 경우)에서만 생성
    if (!showPositionButtons) return;

    // 버튼 위치 설정 (2026-04-28: 그룹화 — fixed 는 .in-right-group / .in-playback-controls 가 담당)
    // 여기선 ttsBtn 의 maxWidth 만 반응형 조정
    const updateButtonPositions = () => {
        const mob = isMobile();
        ttsBtn.style.maxWidth = mob ? '' : '180px';
    };

    // 리사이즈 핸들러
    let resizeTimer = null;
    const handleResize = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            const newMode = getLayoutMode();
            if (newMode !== currentLayoutMode) {
                currentLayoutMode = newMode;
                window.ttsLog(`🔄 레이아웃 변경: ${currentLayoutMode}`);
                updateButtonPositions();
            }
        }, CONFIG.RESIZE_DEBOUNCE_MS);
    };
    window.addEventListener('resize', handleResize);
    cleanupHandlers.push(() => window.removeEventListener('resize', handleResize));

    // 유틸리티
    const getDisplayName = (name) => name && name.length > 10 ? name.slice(0, 10) + '…' : (name || '없음');

    // 위치 관리 함수 (modules/position-helpers.js)
    // 2026-04-28: savePosition/gotoPosition 미사용 (수동 위치 저장 버튼 제거됨)
    const { scrollToRow, findCenterRow, getTTSPosition } = window.createPositionHelpers({ rows });

    // TTS 버튼 참조 (gotoTTSPosition에서 사용)
    let ttsBtn = null;

    // R3.4: Debounce for scroll operations (300ms)
    let scrollDebounceTimer = null;
    const debouncedScrollToRow = (row) => {
        if (scrollDebounceTimer) {
            clearTimeout(scrollDebounceTimer);
        }
        scrollDebounceTimer = setTimeout(() => {
            scrollToRow(row);
            scrollDebounceTimer = null;
        }, 300);
    };

    // R3: Manual click handler with StateLock priority (R3.2: manual-click > auto-polling)
    // skipLock: 토글 핸들러 내부에서 호출 시 true (이미 lock 보유 → 이중 acquire 방지)
    const gotoTTSPosition = async (skipLock = false) => {
        // 버튼이 초기화되지 않았으면 무시
        if (!ttsBtn) {
            window.ttsLog?.('⚠️ TTS 버튼이 초기화되지 않았습니다');
            return;
        }

        ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ ⏳';
        ttsBtn.style.opacity = '0.7';

        // StateLock이 있고, skipLock이 아니면 lock 획득
        const hasStateLock = !skipLock && !!window.ttsAutoMoveStateLock;

        try {
            if (hasStateLock) {
                await window.ttsAutoMoveStateLock.acquire('manual-click');
            }

            try {
                const ttsData = await getTTSPosition();

                let ttsIndex = -1;

                // noteTitle 우선 매칭 (TTS노트와 통합노트의 인덱스 공간이 다를 수 있음)
                if (ttsData.noteTitle && window.currentPageNames) {
                    ttsIndex = window.currentPageNames.indexOf(ttsData.noteTitle);
                    if (ttsIndex >= 0) {
                        window.ttsLog(`🎙️ TTS 위치: 제목 매칭 "${ttsData.noteTitle}" → index ${ttsIndex}`);
                    }
                }
                // noteTitle 매칭 실패 시 인덱스 폴백
                if (ttsIndex < 0 && ttsData.index !== undefined && ttsData.index >= 0 && ttsData.index < rows.length) {
                    ttsIndex = ttsData.index;
                    window.ttsLog(`🎙️ TTS 위치: 인덱스 폴백 → index ${ttsIndex}`);
                }

                if (ttsIndex < 0 || ttsIndex >= rows.length) {
                    ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ TTS 위치';
                    window.ttsLog(`⚠️ TTS 위치 인덱스 범위 벗어남: ${ttsIndex}, 전체: ${rows.length}`);
                    return;
                }

                // R3.4: Use debounced scroll
                debouncedScrollToRow(rows[ttsIndex]);
                rows[ttsIndex].style.backgroundColor = '#9C27B033';
                const name = getDisplayName(window.currentPageNames[ttsIndex]);
                ttsBtn.style.opacity = '1';
                ttsBtn.textContent = `🎙️ ${name}`;
                setTimeout(() => { ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ TTS 위치'; }, 8000);
                setTimeout(() => { rows[ttsIndex].style.backgroundColor = ''; }, 3000);

                // lastPosition 동기화: 이후 SSE 이벤트와 중복 스크롤 방지
                if (autoMoveManager) {
                    autoMoveManager.lastPosition = { index: ttsIndex, name: ttsData.noteTitle || '' };
                }

                // R3.5: Race condition prevention logging
                window.ttsLog(`✅ [StateLock] Manual click → Edge 1회 조회 완료, lastPosition 동기화`);
            } catch (error) {
                window.ttsLog(`❌ [StateLock] Manual click operation failed: ${error.message}`);
                if (error.message.includes('timeout') || error.message.includes('Timeout')) {
                    ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ 서버 응답 없음';
                } else if (error.message.includes('network') || error.message.includes('fetch')) {
                    ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ 네트워크 오류';
                } else {
                    ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ 위치 확인 실패';
                }
                setTimeout(() => { ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ TTS 위치'; }, 5000);
            }
        } catch (error) {
            // StateLock acquire 실패 등 외부 에러 처리
            window.ttsLog(`❌ [StateLock] Lock acquisition failed: ${error.message}`);
            ttsBtn.textContent = isMobile() ? '🎙️' : '🎙️ TTS 위치';
        } finally {
            if (hasStateLock && window.ttsAutoMoveStateLock) {
                window.ttsAutoMoveStateLock.release();
            }
        }
    };

    // 버튼 UI
    document.querySelectorAll('.in-action-btn').forEach(b => b.remove());

    const createButton = (className, text, backgroundColor) => {
        const btn = document.createElement('button');
        btn.className = `in-action-btn ${className}`;
        btn.innerHTML = text;
        btn.style.background = backgroundColor;
        if (!lowEndMode) {
            btn.onmouseenter = () => { btn.style.transform = 'scale(1.1)'; };
            btn.onmouseleave = () => { btn.style.transform = 'scale(1)'; };
        }
        btn.ontouchstart = (e) => { e.preventDefault(); btn.click(); };
        return btn;
    };

    const isMobile = () => window.innerWidth < CONFIG.BREAKPOINTS.mobile;

    // 2026-04-28: 수동 위치 표기/저장 버튼 (saveBtn/gotoBtn) 제거
    // — 통합노트는 TTS 위치 동기화(자동) 만 사용. 수동 스크롤 위치 저장 미사용.

    // TTS 버튼
    ttsBtn = createButton('tts-goto-btn', isMobile() ? '🎙️' : '🎙️ TTS 위치', '#9C27B0');
    if (!isMobile()) ttsBtn.style.maxWidth = '180px';
    ttsBtn.onclick = async () => { await gotoTTSPosition(); };

    // TTS 자동 이동 토글 스위치
    const createTTSToggle = () => {
        const container = document.createElement('div');
        container.className = 'in-tts-toggle-container';

        // localStorage에서 상태 가져오기 (기본값: true)
        const isEnabled = localStorage.getItem('ttsAutoMoveEnabled') !== 'false';

        const label = document.createElement('label');
        label.className = 'in-tts-toggle-label';
        label.textContent = '자동 이동';

        // 토글 스위치 생성
        const toggleSwitch = document.createElement('div');
        toggleSwitch.className = `in-tts-toggle-switch ${isEnabled ? 'active' : ''}`;

        const slider = document.createElement('div');
        slider.className = 'in-tts-toggle-slider';
        toggleSwitch.appendChild(slider);

        // 간단한 상태 표시
        const statusSpan = document.createElement('span');
        statusSpan.id = 'tts-auto-status';
        statusSpan.textContent = '●';
        statusSpan.style.cssText = 'font-size: 8px; margin-left: 4px; color: #4CAF50;';

        // 토글 클릭 이벤트는 initUI 내 StateLock 핸들러에서 단일 등록 (L971)
        // 여기서 중복 등록하면 교착 위험 (skipLock 없이 gotoTTSPosition 호출)

        container.append(label, toggleSwitch, statusSpan);
        return { container, toggleSwitch, statusSpan };
    };

    const { container: ttsToggleContainer, toggleSwitch: ttsToggleSwitch, statusSpan: ttsStatusSpan } = createTTSToggle();

    // 초기 상태 설정 (localStorage 값에 따른 상태 표시)
    const savedState = localStorage.getItem('ttsAutoMoveEnabled');
    if (savedState !== 'false') {
        ttsStatusSpan.style.color = '#4CAF50';
        ttsStatusSpan.textContent = '●';
    } else {
        ttsStatusSpan.style.color = '#888';
        ttsStatusSpan.textContent = '○';
    }

    // 2026-04-28: 우측 그룹 (TTS 위치 + 자동이동 토글) + 좌측 재생 컨트롤
    // 우측 그룹: ttsToggleContainer (왼쪽) + ttsBtn (오른쪽) - 그룹 자체가 fixed
    const rightGroup = document.createElement('div');
    rightGroup.className = 'in-right-group';
    rightGroup.append(ttsToggleContainer, ttsBtn);

    // 좌측 재생 컨트롤 위젯 (always show — 정지 상태에서도 ▶ 로 재생 시작 가능)
    const playbackControls = document.createElement('div');
    playbackControls.className = 'in-playback-controls';

    const makePlaybackBtn = (cls, label, onclick) => {
        const b = document.createElement('button');
        b.className = `in-playback-btn ${cls}`;
        b.type = 'button';
        b.innerHTML = label;
        // iOS Safari 호환: 단순 click 만 사용 (ontouchstart preventDefault + b.click() 패턴은
        // display:flex 버튼 + 작은 사이즈 조합에서 터치→클릭 디스패치 실패 사례 있음)
        b.addEventListener('click', onclick);
        return b;
    };
    const prevBtn = makePlaybackBtn('in-playback-prev', '⏮', () => window.ttsPlayer?.previous?.());
    const playBtn = makePlaybackBtn('in-playback-play', '▶', () => window.ttsPlayer?.togglePlayPause?.());
    const nextBtn = makePlaybackBtn('in-playback-next', '⏭', () => window.ttsPlayer?.next?.());
    playbackControls.append(prevBtn, playBtn, nextBtn);

    // 재생 상태에 따른 ▶/⏸ 토글
    // QW3 (2026-05-08): 500ms 폴링 → 2000ms 폴링 + audio 이벤트 wiring 병행.
    //   audio 이벤트가 잡히는 90% 케이스는 즉시 반영, audio 재생성 같은 edge 는 2초 폴링이 보조.
    const updatePlayBtnState = () => {
        const st = window.ttsPlayer?.state;
        const audio = st?.audioElement;
        const isPlaying = !!(st && st.isPlaying && !st.isPaused && !st.isStopped && audio && !audio.paused);
        playBtn.innerHTML = isPlaying ? '⏸' : '▶';
        playBtn.classList.toggle('in-playing', isPlaying);
    };
    updatePlayBtnState();

    // audio 이벤트 직접 wire — 정지/재생 즉시 반영, 영원 폴링 부담 감소
    const _wiredAudios = new WeakSet();
    const wireAudioEvents = (audio) => {
        if (!audio || _wiredAudios.has(audio)) return;
        _wiredAudios.add(audio);
        ['play', 'pause', 'playing', 'ended', 'emptied'].forEach(ev => {
            audio.addEventListener(ev, updatePlayBtnState);
        });
        // removeEventListener 등록은 audio element 가 cloneNode 로 재생성될 때 자동 누락되므로
        // 명시적 cleanup 은 audio 자체 GC 에 위임 (WeakSet 사용 — 메모리 누수 없음)
    };
    const _st = window.ttsPlayer?.state;
    wireAudioEvents(_st?.audioElement);
    wireAudioEvents(_st?.audioElementB);

    // 폴링 주기 4배 늘림 (500 → 2000) — audio 재생성 등 edge 케이스 보조용
    const playStateInterval = setInterval(() => {
        updatePlayBtnState();
        // audio element 가 새로 생겼으면 그것에도 wire (idempotent)
        const stNow = window.ttsPlayer?.state;
        wireAudioEvents(stNow?.audioElement);
        wireAudioEvents(stNow?.audioElementB);
    }, 2000);
    cleanupHandlers.push(() => clearInterval(playStateInterval));

    // 버튼 컨테이너를 DOM에 추가 (auto-move 오류와 무관하게 표시 보장)
    updateButtonPositions();
    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'integrated-ui-buttons-container';
    buttonContainer.append(rightGroup, playbackControls);
    document.body.appendChild(buttonContainer);

    // ================================================================
    // TTS 연속 자동 이동 (리팩토링: SPEC-TTS-AUTOMOVE-001)
    // - 노트별 타이머 격리 (TTSAutoMoveManager)
    // - Race Condition 방지 (StateLock)
    // - 다중 레이어 정리 메커니즘
    // ================================================================
    let autoMoveManager = null;
    try {

    // 노트 ID 생성 (고유 식별자)
    const generateNoteId = () => {
        if (savedNoteName) {
            return `note:${savedNoteName}`;
        }
        const table = dvRef.container.querySelector('.table-view-table');
        if (table) {
            return `note:table-${Array.from(document.querySelectorAll('.table-view-table')).indexOf(table)}`;
        }
        return `note:${Date.now()}`;
    };

    const noteId = generateNoteId();
    window.ttsLog(`🆔 [TTS Auto-Move] 노트 ID: ${noteId}`);

    // 페이지 로드 시 기존 타이머 정리 (이전 노트의 타이머 정리)
    const cleanupOldTimers = () => {
        for (const [id, manager] of window.ttsAutoMoveTimers) {
            if (id !== noteId) {
                window.ttsLog(`🧹 [TTS Auto-Move] 이전 노트 타이머 정리: ${id}`);
                manager.cleanup();
            }
        }
    };
    cleanupOldTimers();

    // TTSAutoMoveManager 생성 또는 가져오기
    autoMoveManager = window.ttsAutoMoveTimers.get(noteId);
    if (!autoMoveManager) {
        autoMoveManager = new TTSAutoMoveManager(noteId);

        // UI 참조 설정
        autoMoveManager.setUIRefs(ttsStatusSpan, rows, scrollToRow);

        // Map에 등록
        window.ttsAutoMoveTimers.set(noteId, autoMoveManager);
        window.ttsAutoMoveStates.set(noteId, { enabled: true });

        // 정리 핸들러 설정
        autoMoveManager.setupCleanupHandlers(ttsToggleContainer);

        window.ttsLog(`✅ [TTS Auto-Move] ${noteId} Manager 생성 완료`);
    } else {
        // 기존 Manager가 있으면 UI 참조 업데이트
        autoMoveManager.setUIRefs(ttsStatusSpan, rows, scrollToRow);
        window.ttsLog(`♻️ [TTS Auto-Move] ${noteId} Manager 재사용`);
    }

    // pollTTSPosition 완전 제거: 위치 동기화는 SSE 이벤트(tts-position-changed) 전용
    // 폴링 제거 이유: (1) 오프라인/불안정 네트워크에서 무의미 (2) TTS 미재생 시 불필요한 HTTP 요청 폭증

    // SSE 전용 위치 동기화 핸들러 (유일한 위치 업데이트 경로)
    // Edge PUT → SSE broadcast → tts-position-changed 이벤트 → 여기서 스크롤
    const handleTTSPositionChanged = (event) => {
        // 토글 OFF 시 SSE 이벤트 무시
        if (autoMoveManager && !autoMoveManager.enabled) return;

        // SSE 이벤트 데이터 검증
        const detail = event.detail || {};
        const index = Number.isInteger(detail.index) ? detail.index : -1;
        const noteTitle = typeof detail.noteTitle === 'string' ? detail.noteTitle : '';
        // noteTitle 우선 매칭 (TTS노트와 통합노트의 인덱스 공간이 다를 수 있음)
        let targetIndex = -1;
        if (noteTitle && window.currentPageNames) {
            targetIndex = window.currentPageNames.indexOf(noteTitle);
            if (targetIndex >= 0) {
                window.ttsLog?.(`⚡ [AutoMove] 제목 매칭: "${noteTitle}" → index ${targetIndex}`);
            }
        }
        // noteTitle 매칭 실패 시 인덱스 폴백
        if (targetIndex < 0) {
            targetIndex = index;
        }
        if (targetIndex < 0 || targetIndex >= rows.length) {
            window.ttsLog?.(`⚠️ [AutoMove] SSE 위치 범위 초과: target=${targetIndex}, max=${rows.length - 1}`);
            return;
        }
        if (autoMoveManager) {
            autoMoveManager.onPositionChanged();
            autoMoveManager.lastPosition = { index: targetIndex, name: noteTitle };
        }
        debouncedScrollToRow(rows[targetIndex]);
        if (ttsStatusSpan) {
            ttsStatusSpan.style.color = '#4CAF50';
            ttsStatusSpan.textContent = '●';
            ttsStatusSpan.title = `SSE 동기화: ${new Date().toLocaleTimeString()}`;
        }
        // SSE 헬스 타이머 리셋
        if (sseHealthTimer) clearTimeout(sseHealthTimer);
        sseHealthTimer = setTimeout(() => {
            if (ttsStatusSpan && autoMoveManager?.enabled) {
                ttsStatusSpan.style.color = '#FF9800';
                ttsStatusSpan.textContent = '△';
                ttsStatusSpan.title = 'SSE 이벤트 30초 이상 미수신';
            }
        }, 30000);
        window.ttsLog?.(`⚡ [AutoMove] SSE 즉시 이동: index=${targetIndex}, note="${noteTitle}"`);
    };
    let sseHealthTimer = null;
    window.addEventListener('tts-position-changed', handleTTSPositionChanged);
    cleanupHandlers.push(() => window.removeEventListener('tts-position-changed', handleTTSPositionChanged));

    // SSE 모드 변경 이벤트 리스너 (로깅 전용, 폴링 완전 제거)
    // Edge-First 아키텍처: PUT → Edge → SSE broadcast → tts-position-changed 이벤트 → 즉시 반영
    const handleSSEModeChanged = (event) => {
        const { mode } = event.detail;
        if (mode === 'sse') {
            window.ttsLog?.('🔄 [AutoMove] SSE 활성화 - 실시간 동기화 모드');
        } else {
            window.ttsLog?.('⚠️ [AutoMove] SSE 비활성화 - SSE 재연결 대기 (폴링 없음)');
        }
    };
    window.addEventListener('sse-mode-changed', handleSSEModeChanged);
    cleanupHandlers.push(() => window.removeEventListener('sse-mode-changed', handleSSEModeChanged));

    // 자동 모니터링 초기화 (SSE 전용, 폴링 없음)
    const isEnabled = localStorage.getItem('ttsAutoMoveEnabled') !== 'false';
    if (isEnabled) {
        autoMoveManager.enable();
        window.ttsLog?.('🎬 [TTS Auto-Move] SSE 전용 모드 활성화 (폴링 없음, tts-position-changed 이벤트 대기)');
    } else {
        window.ttsLog?.('⏸️ [TTS Auto-Move] 토글이 꺼져 있어 모니터링 시작 안 함');
    }

    // 토글 클릭 이벤트 (StateLock으로 Race Condition 방지)
    ttsToggleSwitch.onclick = async (event) => {
        const currentState = ttsToggleSwitch.classList.contains('active');
        const newState = !currentState;

        // StateLock으로 원자적 상태 변경 보장
        if (window.ttsAutoMoveStateLock) await window.ttsAutoMoveStateLock.acquire('toggle');
        try {
            if (newState) {
                // 토글 ON
                ttsToggleSwitch.classList.add('active');
                localStorage.setItem('ttsAutoMoveEnabled', 'true');
                ttsStatusSpan.style.color = '#4CAF50';
                ttsStatusSpan.textContent = '●';

                // 즉시 TTS 위치로 이동 (skipLock=true: 이미 토글에서 lock 보유)
                await gotoTTSPosition(true);

                // SSE 전용 모드 활성화 (폴링 없음)
                if (autoMoveManager) {
                    autoMoveManager.enable();
                    window.ttsLog?.('🎬 [AutoMove] 토글 ON: SSE 전용 모드 활성화');
                }
            } else {
                // 토글 OFF
                ttsToggleSwitch.classList.remove('active');
                localStorage.setItem('ttsAutoMoveEnabled', 'false');
                ttsStatusSpan.style.color = '#888';
                ttsStatusSpan.textContent = '○';

                // Manager 비활성화
                if (autoMoveManager) {
                    autoMoveManager.disable();
                }
            }
        } finally {
            if (window.ttsAutoMoveStateLock) window.ttsAutoMoveStateLock.release();
        }
    };

    // 정리 시 Manager 정리
    const originalRemove = ttsToggleContainer.remove;
    ttsToggleContainer.remove = function() {
        if (autoMoveManager) {
            autoMoveManager.cleanup();
        }
        originalRemove.call(this);
    };

    } catch (autoMoveError) {
        window.ttsLog?.(`⚠️ [TTS Auto-Move] 초기화 실패 (버튼 표시는 정상): ${autoMoveError.message}`);
        console.warn('[TTS Auto-Move] Init error:', autoMoveError);
    }

    // ================================================================
    // SPEC-PARTIAL-UPDATE-001: Dataview 자동 리렌더 차단 + 행 단위 부분 갱신
    // ================================================================
    let _partialInstallOk = false;
    try {
        if (typeof buildRowCells === 'function' && window.IntegratedPartialUpdate) {
            // SPEC §16: refreshIndex 시 외부 자료구조 동기화 콜백
            // - currentPageNames / _integratedNotePageFolders: TTS 위치 매칭에 사용
            // - autoMoveManager: SSE 위치 자동이동의 rows NodeList 동기화
            const onRefreshSync = (newPages) => {
                try {
                    // 1) 검색·TTS 매칭에 쓰는 글로벌 갱신
                    window.currentPageNames = newPages.map(p => p.file.name);
                    window._integratedNotePageFolders = newPages.map(p => p.file.folder);

                    // 2) autoMoveManager 의 rows NodeList 갱신 (table 은 closure 변수)
                    const newRows = Array.from(table.querySelectorAll('tbody tr'));
                    if (autoMoveManager && typeof autoMoveManager.setUIRefs === 'function') {
                        autoMoveManager.setUIRefs(autoMoveManager.statusSpan, newRows, autoMoveManager.scrollToRow);
                    }

                    window.ttsLog?.(`♻️ [onRefresh] currentPageNames(${newPages.length}) + autoMoveManager.rows 동기화`);
                } catch (e) {
                    window.ttsLog?.(`⚠️ [onRefresh] sync 실패: ${e.message}`);
                }
            };

            const partial = new window.IntegratedPartialUpdate({
                dv: dvRef,
                pages,
                buildRowCells,
                getRows: () => Array.from(table.querySelectorAll('tbody tr')),
                app,
                onRefresh: onRefreshSync
            });
            _partialInstallOk = partial.install();
            if (!_partialInstallOk) {
                window.ttsLog?.('ℹ️ [PartialUpdate] 비활성 - Dataview 기본 자동 리렌더 사용');
            }
        } else {
            window.ttsLog?.(`ℹ️ [PartialUpdate] 의존성 부족 - buildRowCells:${typeof buildRowCells}, class:${!!window.IntegratedPartialUpdate}`);
        }
    } catch (e) {
        window.ttsLog?.(`⚠️ [PartialUpdate] 부트스트랩 실패: ${e.message}`);
        console.warn('[PartialUpdate] bootstrap error:', e);
    }

    // ================================================================
    // 진단 배지 (2026-05-05): localStorage.partial_diag === 'true' 일 때만 표시.
    // 콘솔 접근이 어려운 iPad 등을 위해 화면 우하단에 토글 버튼 항상 표시.
    // ================================================================
    const _diagEnabled = (() => {
        try { return localStorage.getItem('partial_diag') === 'true'; } catch (_) { return false; }
    })();
    // 기존 배지/토글이 남아있으면 항상 제거 (재초기화)
    document.querySelectorAll('.integrated-diag-badge, .integrated-diag-toggle').forEach(el => el.remove());

    // 항상 표시되는 토글 버튼 (우하단 작은 아이콘)
    try {
        const togglePartialDiag = () => {
            try {
                const cur = localStorage.getItem('partial_diag') === 'true';
                localStorage.setItem('partial_diag', cur ? 'false' : 'true');
            } catch (_) {}
            location.reload();
        };
        // 2026-05-08: 우하단 → 우상단 이동 (TTS 위치 버튼 그룹 bottom:20px right:20px 과 충돌 회피)
        // ON 상태에서는 ✕ 버튼 잘 보이게, OFF 상태에서는 거의 안 보이게.
        const toggleIcon = document.createElement('button');
        toggleIcon.className = 'integrated-diag-toggle';
        toggleIcon.type = 'button';
        if (_diagEnabled) {
            toggleIcon.style.cssText = 'position:fixed;top:6px;right:6px;font-size:13px;background:rgba(0,0,0,.6);color:#fff;border:1px solid rgba(255,255,255,.25);padding:0;border-radius:50%;cursor:pointer;z-index:99998;width:24px;height:24px;line-height:1;font-family:sans-serif;display:flex;align-items:center;justify-content:center;';
            toggleIcon.textContent = '✕';
            toggleIcon.title = '진단 끄기 (재로드)';
        } else {
            // 평상시: 6×6 점 + 매우 옅은 색. 우상단 모서리.
            toggleIcon.style.cssText = 'position:fixed;top:4px;right:4px;width:6px;height:6px;background:rgba(128,128,128,.18);border:none;border-radius:50%;cursor:pointer;z-index:99998;padding:0;font-size:0;';
            toggleIcon.title = '진단 켜기';
            toggleIcon.setAttribute('aria-label', '진단 켜기');
        }
        toggleIcon.addEventListener('click', togglePartialDiag);
        document.body.appendChild(toggleIcon);
        cleanupHandlers.push(() => toggleIcon.remove());
    } catch (e) {
        console.warn('[Diag] 토글 버튼 생성 실패:', e);
    }

    if (_diagEnabled) try {
        const moduleFiles = ['state-lock.js','auto-move-manager.js','position-helpers.js','integrated-styles.js','partial-update.js'];
        const moduleStatus = moduleFiles.map(name => {
            const path = `3_Resource/obsidian/views/integrated-ui/modules/${name}`;
            const exists = !!app.vault.getAbstractFileByPath(path);
            return `${name.replace('.js','')}=${exists ? '✓' : '✗'}`;
        }).join(' ');

        const r = dvRef.component;
        // 부트스트랩 카운터 (전역) + 인스턴스 ID (renderer 별)
        window._partialBootstrapCount = (window._partialBootstrapCount || 0) + 1;
        if (r) r._integratedDiagId = r._integratedDiagId || Math.random().toString(36).slice(2, 5);
        const bsNum = window._partialBootstrapCount;
        const instId = r?._integratedDiagId || '?';

        const renderHooked = !!(r && r._integratedOriginalRender && r.render !== r._integratedOriginalRender);
        const cls = typeof window.IntegratedPartialUpdate;
        const forceFnType = typeof window.__integratedForceFullReload;
        const ua = navigator.userAgent || 'unknown';
        const isIpad = /iPad/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
        const platform = isIpad ? 'iPad' : (/iPhone/i.test(ua) ? 'iPhone' : (/Macintosh/i.test(ua) ? 'Mac' : (/Android/i.test(ua) ? 'Android' : 'Unknown')));
        const time = new Date().toLocaleTimeString();

        const badge = document.createElement('div');
        badge.className = 'integrated-diag-badge';
        badge.style.cssText = 'position:fixed;bottom:6px;left:6px;max-width:96vw;max-height:35vh;font-size:10px;line-height:1.4;background:rgba(0,0,0,.82);color:#fff;padding:5px 8px;border-radius:4px;z-index:99999;cursor:pointer;font-family:monospace;white-space:pre;overflow:auto;';
        badge.title = '클릭하여 닫기';

        const renderBadgeText = () => {
            const d = window._partialDiag || {};
            const head = `🔬 ${platform} ${time}→${new Date().toLocaleTimeString()} | bs#${bsNum} inst=${instId} | install=${_partialInstallOk ? '✅' : '❌'} hook=${renderHooked ? '✅' : '❌'} cls=${cls} fn=${forceFnType}`;
            // 측정 도구 (2026-05-08): JS heap + DOM 노드 카운트 (Chromium 만 performance.memory 지원)
            let memLine = 'mem: (unsupported in iOS/Safari)';
            try {
                const m = performance.memory;
                if (m) {
                    const MB = 1048576;
                    memLine = `mem: ${(m.usedJSHeapSize/MB).toFixed(0)}MB / total ${(m.totalJSHeapSize/MB).toFixed(0)}MB / limit ${(m.jsHeapSizeLimit/MB).toFixed(0)}MB`;
                }
            } catch (_) {}
            let domLine = '';
            try {
                const totalDom = document.getElementsByTagName('*').length;
                const rowCount = table?.querySelectorAll('tbody tr')?.length || 0;
                const lazyImg = document.querySelectorAll('img.lazy-image[data-src]').length;
                const loadedImg = document.querySelectorAll('img.lazy-image.loaded').length;
                domLine = `dom: total=${totalDom} rows=${rowCount} img(lazy/loaded)=${lazyImg}/${loadedImg}`;
            } catch (_) {}
            const idx = `idx: pages=${d.pageCount || 0} pathMap=${d.pathMapSize || 0} baseMap=${d.baseMapSize || 0} refresh=${d.refreshCount || 0}`;
            const evt = `evt: mc.ch=${d.mcChanged || 0} mc.rs=${d.mcResolve || 0} v.mod=${d.vaultModify || 0} leaf=${d.leafChange || 0} scan=${d.scans || 0}`;
            const ofc = `ofc: entry=${d.ofcEntry || 0} hit=${d.ofcHit || 0}(raw/nfc=${d.ofcNfcHit || 0}/base=${d.ofcBasenameHit || 0}) miss=${d.ofcMiss || 0} pend=${d.ofcPending || 0} type=${d.lastMatchType || '-'}`;
            const rb = `rb: entry=${d.rbEntry || 0} ok=${d.rbCellOk || 0} stale=${d.rbStalePage || 0} noTr=${d.rbNoTr || 0} noPage=${d.rbNoPage || 0} badTds=${d.rbBadTds || 0} buildErr=${d.rbBuildErr || 0} cellErr=${d.rbCellErr || 0} throw=${d.rbThrow || 0}`;
            const forceLine = `force: read=${d.rbForceRead || 0}(err=${d.rbReadErr || 0}) reload=${d.rbForceReload || 0}(err=${d.rbReloadErr || 0}) kwSame=${d.lastKwSame === undefined ? '-' : (d.lastKwSame ? '✓' : '✗')}`;
            const succ = `success: rebuilds=${d.rebuilds || 0} scanRb=${d.scanRebuilds || 0}`;
            const last = [];
            if (d.lastFile) last.push(`f:${d.lastFile}`);
            if (d.lastRebuild) last.push(`rb:${d.lastRebuild}`);
            if (d.lastError) last.push(`err:${d.lastError.slice(0, 40)}`);
            if (d.lastBuildErr) last.push(`bErr:${d.lastBuildErr.slice(0, 40)}`);
            if (d.lastCellErr) last.push(`cErr:${d.lastCellErr.slice(0, 40)}`);
            const lastLine = last.length ? `last: ${last.join(' | ')}` : 'last: (none)';
            // sample 비교 줄: 등록된 path vs 발화한 path — 직접 비교로 형식 차이 파악
            const sampReg = (d.firstRegPath || '').slice(-60);
            const sampEvt = (d.lastMissPath || d.lastFile || '').slice(-60);
            const sampLine = `regSample:${sampReg}\nevtSample:${sampEvt} dvOk=${d.lastMissDvOk || '-'} dvP=${(d.lastMissDvPath || '').slice(-50)}`;
            const lastKwLine = d.lastKwChange ? `kwChg: ${d.lastKwChange}` : '';
            // miss 분석 줄: 같은 basename 등록 path 와 char-code diff
            let missAnalysis = '';
            if (d.lastSimReg !== undefined) {
                const simShort = (d.lastSimReg || '').length > 60 ? '…' + d.lastSimReg.slice(-60) : d.lastSimReg;
                missAnalysis = `simReg: ${simShort}\n  ${d.lastSimLen || ''} ${d.lastCharDiff || '(no-diff)'}`;
            }
            badge.textContent = [head, memLine, domLine, idx, evt, ofc, rb, forceLine, succ, lastLine, lastKwLine, sampLine, missAnalysis].filter(Boolean).join('\n');
        };
        renderBadgeText();
        const badgeTimer = setInterval(renderBadgeText, 1000);

        badge.onclick = () => { clearInterval(badgeTimer); badge.remove(); };
        document.body.appendChild(badge);
        cleanupHandlers.push(() => { clearInterval(badgeTimer); badge.remove(); });
    } catch (e) {
        console.warn('[Diag] 진단 배지 생성 실패:', e);
    }

    // 현재 노트가 통합노트인지 확인 (table이 DOM에 있는지로 판단)
    const updateButtonsVisibility = () => {
        const isIntegratedNoteOpen = document.body.contains(table);
        buttonContainer.style.display = isIntegratedNoteOpen ? 'block' : 'none';
    };

    // 초기 상태 설정 (항상 보이게 시작 - table은 이미 DOM에 있음)
    buttonContainer.style.display = 'block';

    // 2026-04-28: 진단 버튼(diagBtn) 제거 — 회귀 분석 완료, 운영 UI 단순화

    // QW2 (2026-05-08): 500ms 폴링 → active-leaf-change 이벤트로 교체
    // 모바일 영원 폴링 제거. 사용자가 다른 노트로 전환 시점에만 갱신.
    const updateButtonVisFromLeaf = () => {
        if (!buttonContainer || !document.body.contains(buttonContainer)) return;
        const currentTable = dvRef.container?.querySelector('.table-view-table');
        const isTablePresent = currentTable && document.body.contains(currentTable);
        buttonContainer.style.display = isTablePresent ? 'block' : 'none';
        if (isTablePresent) updateButtonsVisibility();
    };
    updateButtonVisFromLeaf();  // 초기 1회
    let _leafEventRef = null;
    try {
        _leafEventRef = app.workspace.on('active-leaf-change', updateButtonVisFromLeaf);
    } catch (e) {
        window.ttsLog?.('⚠️ [QW2] active-leaf-change 등록 실패:', e?.message);
    }
    cleanupHandlers.push(() => {
        try { if (_leafEventRef) app.workspace.offref(_leafEventRef); } catch (_) {}
    });

    // MutationObserver (정리용)
    const cleanupObserver = new MutationObserver(() => {
        if (!document.body.contains(table)) {
            buttonContainer.remove();
            // QW2: visibilityCheckInterval 제거됨 — cleanupHandlers 가 leaf event 정리
            // Manager 정리 (새로운 방식)
            if (autoMoveManager) {
                autoMoveManager.cleanup();
            }
            searchContainer.remove();
            cleanupObserver.disconnect();
            styleEl.remove();
            cleanupHandlers.forEach(fn => fn());
            clearTimeout(searchTimer);
            clearTimeout(resizeTimer);
            window.ttsLog('🧹 통합노트 정리 완료');
        }
    });
    cleanupObserver.observe(table.parentNode, { childList: true });

};

// ================================================================
// [3] 테이블 렌더링 대기
// ================================================================
const waitForTable = new MutationObserver(() => {
    const table = dvRef.container.querySelector('.table-view-table');
    if (!table) {
        return;
    }

    const tbody = table.querySelector('tbody');
    if (!tbody) {
        return;
    }

    const rows = tbody.querySelectorAll('tr');

    // Add row count validation - wait for actual data rows
    if (rows.length === 0) {
        return;
    }

    if (rows.length > 0) {
        waitForTable.disconnect();
        if (window.requestIdleCallback) {
            requestIdleCallback(() => initUI(), { timeout: 200 });
        } else {
            setTimeout(() => initUI(), 50);
        }
    }
});
waitForTable.observe(dvRef.container, { childList: true, subtree: true });

// 이미 렌더링된 경우 즉시 실행
const readyTable = dvRef.container.querySelector('.table-view-table');
if (readyTable) {
    const tbody = readyTable.querySelector('tbody');
    const rows = tbody?.querySelectorAll('tr') ?? [];

    // Add row count validation for pre-rendered table
    if (!tbody || rows.length === 0) {
        // 아직 데이터 없음 - MutationObserver가 처리
    } else if (tbody && rows.length > 0) {
        waitForTable.disconnect();
        initUI();
    }
}

// ================================================================
// [4] 상태 표시
// ================================================================
const layoutIcons = { desktop: '🖥️ Desktop (3 Column)', tablet: '📱 Tablet (2 Column)', mobile: '📱 Mobile (1 Column)' };
if (bookmarkIndex >= 0 && pages[bookmarkIndex]) {
    dvRef.paragraph(`> ✅ 마지막 위치: **${bookmarkIndex + 1}번째** - "${pages[bookmarkIndex].file.name}" (☁️ 서버 동기화됨)`);
} else if (savedNoteName) {
    dvRef.paragraph(`> ⚠️ "${savedNoteName}" 노트를 찾을 수 없음`);
} else {
    dvRef.paragraph(`> ℹ️ 저장된 위치 없음 - 📍 저장 버튼으로 수동 저장`);
}
dvRef.paragraph(`총 ${pages.length}개 항목${CONFIG.EXAM_RANGE ? ` | 기출 범위: ${CONFIG.EXAM_RANGE.start}~${CONFIG.EXAM_RANGE.end}회` : ''} | 현재 레이아웃: ${layoutIcons[currentLayoutMode]}`);

window.ttsLog('✅ [integrated-ui] 모듈 로드 완료');
}
