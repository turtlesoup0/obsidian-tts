// ============================================
// integrated-ui: 통합 노트 UI 컴포넌트
// 의존성: tts-core, scroll-manager
// input: { config, domains, lowEndMode, getLayoutMode, TTS_POSITION_READ_ENDPOINT, bookmarkIndex, pages, savedNoteName, dv }
// ============================================

// Load modules (app.vault.read 사용 - Obsidian app:// 프로토콜에서 <script src> 불가)
(async () => {
    // SMELL-01: tts-core 의 단일 로더 사용 (미로드 시 인라인 폴백)
    const loadVaultModule = window.TTS?.loadVaultModule
        ? (path) => window.TTS.loadVaultModule(path, 'integrated-ui')
        : async (path) => {
            try {
                const file = app.vault.getAbstractFileByPath(path);
                if (file) new Function(await app.vault.read(file))();
                else console.warn(`⚠️ [integrated-ui] 모듈 파일 없음 (무시): ${path}`);
            } catch(e) {
                console.warn(`⚠️ [integrated-ui] 모듈 로드 실패 (무시): ${path}`, e.message);
            }
        };

    await loadVaultModule('3_Resource/obsidian/views/common/floating-tts-controls.js');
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
// SMELL-08 (2026-07-31): window.ttsAutoMoveStates 제거 — set/delete 만 있고
// 읽는 곳이 어디에도 없었다. 토글 상태의 실제 진실원은
// localStorage('ttsAutoMoveEnabled') + TTSAutoMoveManager.enabled 다.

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

// 위치 버튼은 통합노트에서만 표시.
// TTS_POSITION_READ_ENDPOINT 는 "통합노트에서 호출됐는가" 판별용 플래그로만 쓴다
// (실제 조회 URL 은 common/constants.js SSOT 에서 계산 — BUG-09)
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

// ================================================================
// BUG-17 (2026-07-31): 화면 고정 TTS 위젯을 initUI 밖에서 생성/등록한다.
//   이전엔 initUI 안(= 테이블 렌더 성공 + rows > 0 통과 이후)에서 만들었기 때문에
//     - 카테고리 0건이면 위젯이 아예 없었고
//     - teardown 후 재생성이 dataviewjs 재실행에 의존했는데 PartialUpdate 가
//       renderer.render 를 no-op 으로 막아 위젯이 영구 소실됐다.
//   이제 위젯은 전역 싱글톤이 소유하고, 통합노트는 "호스트" 로만 참여한다.
//   여기서는 컨테이너만 등록(표시 판정용)하고, 테이블 종속 핸들러는
//   initUI 안에서 같은 id 로 다시 mount 해 갱신한다.
// ================================================================
const FLOATING_HOST_ID = 'integrated-note';

// 표시 판정 기준이 되는 이 노트의 경로.
// DOM 노드가 아니라 경로로 식별해야 프리뷰 재생성/탭 전환에도 호스트가 살아남는다.
const INTEGRATED_NOTE_PATH =
    dvRef.currentFilePath
    ?? dvRef.current?.()?.file?.path
    ?? app.workspace.getActiveFile?.()?.path
    ?? null;

if (!INTEGRATED_NOTE_PATH) {
    console.warn('[integrated-ui] 노트 경로를 확인하지 못했습니다 - 위젯 표시 판정이 DOM 폴백으로 동작합니다');
} else {
    window.ttsLog?.(`📄 [integrated-ui] 호스트 노트 경로: ${INTEGRATED_NOTE_PATH}`);
}

// ================================================================
// TTS 엔진 지연 로드 (재생 버튼 최초 클릭 시)
// 통합노트는 TTS 스택을 로드하지 않으므로, TTS 읽기 노트를 한 번도 열지 않은
// 세션에서는 window.ttsPlayer 가 없어 재생 버튼이 동작하지 않았다.
// 시작 비용(모바일 진입 속도)을 지키기 위해 *클릭 시점에만* 로드한다.
// ================================================================
let _engineLoadPromise = null;
const ensureTTSEngine = () => {
    if (window.ttsPlayer?.state) return Promise.resolve();
    if (_engineLoadPromise) return _engineLoadPromise;

    _engineLoadPromise = (async () => {
        window.ttsLog?.('⏳ [integrated-ui] TTS 엔진 지연 로드 시작');
        const base = '3_Resource/obsidian/views/';
        await Promise.all([
            dvRef.view(base + 'tts-cache'),
            dvRef.view(base + 'tts-config'),
            dvRef.view(base + 'tts-text')
        ]);
        await dvRef.view(base + 'tts-position');
        await dvRef.view(base + 'tts-engine', { pages });
        // tts-engine 은 비동기 IIFE 로 초기화되므로 ready 를 기다린다
        if (window._ttsPlayerReady?.then) {
            await Promise.race([
                window._ttsPlayerReady,
                new Promise(r => setTimeout(r, 5000))
            ]);
        }
        window.ttsLog?.(`✅ [integrated-ui] TTS 엔진 지연 로드 완료 (pages=${pages.length})`);
    })().catch(e => {
        _engineLoadPromise = null;   // 실패 시 재시도 허용
        throw e;
    });

    return _engineLoadPromise;
};

if (showPositionButtons) {
    window.FloatingTTSControls?.ensure({ lowEndMode, breakpoints: CONFIG.BREAKPOINTS });
    window.FloatingTTSControls?.mount({
        id: FLOATING_HOST_ID,
        filePath: INTEGRATED_NOTE_PATH,
        containerEl: dvRef.container,
        onEnsureEngine: ensureTTSEngine
    });
}

// SPEC-CATEGORY-FILTER-001: 위젯은 통합노트 본문이 *직접* 생성 (race / 빈 결과 회귀 차단)
// integrated-ui 는 위젯 생성에 관여하지 않음 — 본문이 항상 평가되니 확실.

const initUI = () => {
    // BUG-09 (2026-07-31): 엔드포인트 일치 "검증" 로그 제거.
    // 실제 위치 조회는 position-helpers 가 common/constants.js SSOT 로 직접 계산하므로
    // TTS_POSITION_READ_ENDPOINT 와 비교해봐야 의미가 없었다 (죽은 파라미터).
    // 이 값은 이제 "통합노트인가?" 판별 플래그로만 쓴다 (showPositionButtons).
    window.ttsLog('📍 [integrated-ui] Edge 위치 엔드포인트:',
        window.TTS_CONSTANTS?.edgeUrl?.('playbackPosition') ?? '(constants 미로드)');

    const table = dvRef.container.querySelector('.table-view-table');
    if (!table) {
        // BUG-17: 위젯은 더 이상 initUI 소유가 아니다 — 여기서 제거하지 않는다.
        // (구버전은 여기서 .integrated-ui-buttons-container 를 지웠고, 그게 곧
        //  "테이블이 아직 없으면 위젯이 사라지고 다시 안 돌아온다" 회귀였다)
        return;
    }
    const rows = table.querySelectorAll('tbody tr');
    if (rows.length === 0) {
        return;
    }

    // ================================================================
    // BUG-17 (2026-07-31): 버튼 sweep 제거.
    //
    // 이전 구조에서는 initUI 가 재진입할 때마다 위젯을 새로 만들었기 때문에,
    // 잔존물 중첩을 막으려면 무조건 sweep 이 필요했다. 그리고 sweep 이 테이블
    // 가드보다 앞서면 "지우고 early-return" 해서 버튼이 사라지는 회귀가 났다
    // (button-sweep-ordering.test.js 가 그 순서를 지키던 이유).
    //
    // 이제 위젯은 전역 싱글톤이 1회만 만들고 initUI 는 재생성하지 않는다.
    // → 중첩이 구조적으로 발생하지 않으므로 sweep 자체가 불필요하고,
    //   sweep 이 남아 있으면 오히려 싱글톤 DOM 을 파괴한다.
    // ================================================================

    // ================================================================
    // BUG-08 (2026-07-31): cleanupHandlers 수명주기 정리
    // cleanupHandlers 는 모듈 실행당 1개 배열인데 initUI() 는 재진입 가능하다
    // (바로 위 중복 호출 가드의 존재가 곧 재진입이 실제로 일어난다는 뜻).
    //   - 이전엔 재진입 시 옛 핸들러를 해제하지 않고 계속 push → resize 리스너,
    //     playStateInterval(2초) 등이 중복 등록됐다.
    //   - 그리고 첫 teardown 이 *새 initUI 가 등록한 핸들러까지* 함께 해제한 뒤
    //     배열을 비우지 않아, 다음 teardown 에서 같은 핸들러가 또 실행됐다.
    // → 재빌드가 확정된 이 지점(테이블 가드 통과 직후)에서 flush 하고 시작한다.
    // ================================================================
    const flushed = cleanupHandlers.splice(0);
    if (flushed.length > 0) {
        window.ttsLog?.(`🧹 [initUI] 이전 실행의 cleanup 핸들러 ${flushed.length}개 해제 후 재초기화`);
        flushed.forEach(fn => {
            try { fn(); } catch (e) { window.ttsLog?.('⚠️ [initUI] cleanup 핸들러 실패:', e?.message); }
        });
    }

    // 가드: 이미 초기화된 경우 initUI 가 *소유한* UI 만 제거 후 재생성.
    // BUG-17: 위젯(.integrated-ui-buttons-container 이하)은 전역 싱글톤 소유이므로
    // 여기서 건드리지 않는다. initUI 가 소유하는 건 검색/필터 컨테이너뿐이다.
    const existingContainer = table.parentNode.querySelector('.in-search-container');
    if (existingContainer) {
        window.ttsLog('⚠️ initUI 중복 호출 - 검색 컨테이너 재생성');
        existingContainer.remove();
    }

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
    filterCount.innerHTML = `<strong>${rows.length}</strong>개 표시`;

    searchContainer.append(searchInput, domainSelect, filterCount);
    table.parentNode.insertBefore(searchContainer, table);

    // 2026-08-20: 마지막으로 읽던 행에 틴트를 준다.
    // 셀 내용(📍 배지)만으로는 행 전체가 눈에 들어오지 않아 스크롤 중 놓치기 쉬웠다.
    if (bookmarkIndex >= 0 && rows[bookmarkIndex]) {
        rows[bookmarkIndex].classList.add('in-row-mark');
    }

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
        filterCount.innerHTML = `<strong>${visibleCount}</strong>/${rows.length}개 표시`;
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
        rootMargin: (lowEndMode
            ? (window.TTS_CONSTANTS?.UI?.LAZY_MARGIN_LOW_END_PX ?? 600)
            : (window.TTS_CONSTANTS?.UI?.LAZY_MARGIN_PX ?? 300)) + 'px 0px',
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

    // 위치 버튼: 통합노트(TTS_POSITION_READ_ENDPOINT 있는 경우)에서만 사용
    if (!showPositionButtons) return;

    // BUG-17: 위젯 DOM 은 전역 싱글톤 소유. 여기서는 참조만 빌려 쓴다.
    const floating = window.FloatingTTSControls;
    const floatingEls = floating?.els;
    if (!floatingEls) {
        window.ttsLog?.('⚠️ [integrated-ui] FloatingTTSControls 미로드 - 위치/자동이동 UI 스킵');
        return;
    }
    // 자동이동 상태 점(SSE 헬스 표시)만 직접 참조. 버튼 라벨/토글 상태는 싱글톤 API 사용.
    const ttsStatusSpan = floatingEls.statusSpan;

    // 리사이즈 핸들러
    let resizeTimer = null;
    const handleResize = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            const newMode = getLayoutMode();
            if (newMode !== currentLayoutMode) {
                currentLayoutMode = newMode;
                window.ttsLog(`🔄 레이아웃 변경: ${currentLayoutMode}`);
                floating.resetTTSButtonLabel();
            }
        }, CONFIG.RESIZE_DEBOUNCE_MS);
    };
    window.addEventListener('resize', handleResize);
    cleanupHandlers.push(() => window.removeEventListener('resize', handleResize));

    // 유틸리티
    const getDisplayName = (name) => name && name.length > 10 ? name.slice(0, 10) + '…' : (name || '없음');
    const isMobile = () => floating.isMobile();

    // 위치 관리 함수 (modules/position-helpers.js)
    // 2026-04-28: savePosition/gotoPosition 미사용 (수동 위치 저장 버튼 제거됨)
    const { scrollToRow, findCenterRow, getTTSPosition } = window.createPositionHelpers({ rows });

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
        floating.setTTSButtonLabel(isMobile() ? '🎙️' : '🎙️ ⏳');
        floating.setTTSButtonOpacity('0.7');

        // StateLock이 있고, skipLock이 아니면 lock 획득
        const hasStateLock = !skipLock && !!window.ttsAutoMoveStateLock;
        let lockToken;   // BUG-14: 세대 토큰 — 강제 해제(선점/타임아웃) 감지용

        try {
            if (hasStateLock) {
                lockToken = await window.ttsAutoMoveStateLock.acquire('manual-click');
            }

            try {
                const ttsData = await getTTSPosition();

                // BUG-14: await 사이에 다른 소유자가 락을 선점했으면 이 결과는 폐기.
                // (StateLock 은 fail-open 이라 상호배제를 보장하지 않는다)
                if (hasStateLock && window.ttsAutoMoveStateLock.isStale(lockToken)) {
                    window.ttsLog?.('⚠️ [StateLock] 선점됨 - TTS 위치 조회 결과 폐기');
                    floating.setTTSButtonOpacity('1');
                    floating.resetTTSButtonLabel();
                    return;
                }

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
                    floating.setTTSButtonOpacity('1');
                    floating.resetTTSButtonLabel();
                    window.ttsLog(`⚠️ TTS 위치 인덱스 범위 벗어남: ${ttsIndex}, 전체: ${rows.length}`);
                    return;
                }

                // R3.4: Use debounced scroll
                debouncedScrollToRow(rows[ttsIndex]);
                rows[ttsIndex].style.backgroundColor = '#9C27B033';
                const name = getDisplayName(window.currentPageNames[ttsIndex]);
                floating.setTTSButtonOpacity('1');
                floating.setTTSButtonLabel(`🎙️ ${name}`);
                setTimeout(() => floating.resetTTSButtonLabel(), 8000);
                setTimeout(() => { rows[ttsIndex].style.backgroundColor = ''; }, 3000);

                // lastPosition 동기화: 이후 SSE 이벤트와 중복 스크롤 방지
                if (autoMoveManager) {
                    autoMoveManager.lastPosition = { index: ttsIndex, name: ttsData.noteTitle || '' };
                }

                // R3.5: Race condition prevention logging
                window.ttsLog(`✅ [StateLock] Manual click → Edge 1회 조회 완료, lastPosition 동기화`);
            } catch (error) {
                window.ttsLog(`❌ [StateLock] Manual click operation failed: ${error.message}`);
                floating.setTTSButtonOpacity('1');
                if (error.message.includes('timeout') || error.message.includes('Timeout')) {
                    floating.setTTSButtonLabel(isMobile() ? '🎙️' : '🎙️ 서버 응답 없음');
                } else if (error.message.includes('network') || error.message.includes('fetch')) {
                    floating.setTTSButtonLabel(isMobile() ? '🎙️' : '🎙️ 네트워크 오류');
                } else {
                    floating.setTTSButtonLabel(isMobile() ? '🎙️' : '🎙️ 위치 확인 실패');
                }
                setTimeout(() => floating.resetTTSButtonLabel(), 5000);
            }
        } catch (error) {
            // StateLock acquire 실패 등 외부 에러 처리
            window.ttsLog(`❌ [StateLock] Lock acquisition failed: ${error.message}`);
            floating.setTTSButtonOpacity('1');
            floating.resetTTSButtonLabel();
        } finally {
            if (hasStateLock && window.ttsAutoMoveStateLock) {
                window.ttsAutoMoveStateLock.release(lockToken);
            }
        }
    };

    // ================================================================
    // BUG-17 (2026-07-31): 위젯 DOM 생성 블록 전체 제거.
    //   ttsBtn / 자동이동 토글 / 재생 컨트롤(⏮ ▶ ⏭) 생성, 재생상태 폴링,
    //   audio 이벤트 wiring, buttonContainer 의 document.body 부착은 모두
    //   common/floating-tts-controls.js 전역 싱글톤이 담당한다.
    //   여기서는 "이 노트가 활성일 때 무엇을 할지"(핸들러)만 등록한다.
    //
    //   재생 컨트롤은 window.ttsPlayer 만 있으면 동작하므로 테이블/rows 와 무관하게
    //   싱글톤이 항상 살아 있고, 통합노트 teardown 이 나도 사라지지 않는다.
    // ================================================================

    // ================================================================
    // TTS 연속 자동 이동 (리팩토링: SPEC-TTS-AUTOMOVE-001)
    // - 노트별 타이머 격리 (TTSAutoMoveManager)
    // - Race Condition 방지 (StateLock)
    // - 다중 레이어 정리 메커니즘
    // ================================================================
    let autoMoveManager = null;
    let handleAutoMoveToggle = null;   // BUG-17: try 블록 밖의 mount 에서 참조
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

        // 정리 핸들러 설정
        // BUG-17: 토글 컨테이너는 전역 싱글톤 소유 — 참조만 전달 (remove 훅 미사용)
        autoMoveManager.setupCleanupHandlers(floatingEls.toggleContainer);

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
                ttsStatusSpan.title = 'SSE 이벤트 장시간 미수신';
            }
        }, window.TTS_CONSTANTS?.INTERVALS?.SSE_HEALTH_TIMEOUT_MS ?? 30000);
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

    // 토글 동작 (StateLock으로 Race Condition 방지)
    // BUG-17: 클릭 리스너는 싱글톤이 소유하고, 여기서는 *동작* 만 제공한다.
    // (이전엔 initUI 가 매번 onclick 을 재할당했고, 위젯이 재생성되면 핸들러가 유실됐다)
    handleAutoMoveToggle = async (newState) => {
        // StateLock 으로 상태 변경 직렬화 (BUG-14: 상호배제 보장은 아님 — fail-open)
        let toggleToken;
        if (window.ttsAutoMoveStateLock) toggleToken = await window.ttsAutoMoveStateLock.acquire('toggle');
        try {
            if (newState) {
                // 토글 ON
                floating.setAutoMoveState(true);
                localStorage.setItem('ttsAutoMoveEnabled', 'true');

                // 즉시 TTS 위치로 이동 (skipLock=true: 이미 토글에서 lock 보유)
                await gotoTTSPosition(true);

                // SSE 전용 모드 활성화 (폴링 없음)
                if (autoMoveManager) {
                    autoMoveManager.enable();
                    window.ttsLog?.('🎬 [AutoMove] 토글 ON: SSE 전용 모드 활성화');
                }
            } else {
                // 토글 OFF
                floating.setAutoMoveState(false);
                localStorage.setItem('ttsAutoMoveEnabled', 'false');

                // Manager 비활성화
                if (autoMoveManager) {
                    autoMoveManager.disable();
                }
            }
        } finally {
            if (window.ttsAutoMoveStateLock) window.ttsAutoMoveStateLock.release(toggleToken);
        }
    };

    } catch (autoMoveError) {
        window.ttsLog?.(`⚠️ [TTS Auto-Move] 초기화 실패 (버튼 표시는 정상): ${autoMoveError.message}`);
        console.warn('[TTS Auto-Move] Init error:', autoMoveError);
    }

    // ================================================================
    // BUG-17: 테이블 종속 핸들러를 싱글톤에 주입 (같은 id → 호스트 재생성 아님, 갱신)
    // auto-move 초기화가 실패해도 🎙️ 위치 이동은 살아 있어야 하므로 try 블록 *밖* 에서 실행.
    // (위 catch 주석의 "버튼 표시는 정상" 을 실제로 보장)
    // ================================================================
    floating.mount({
        id: FLOATING_HOST_ID,
        filePath: INTEGRATED_NOTE_PATH,
        containerEl: dvRef.container,
        onEnsureEngine: ensureTTSEngine,
        onGotoPosition: () => gotoTTSPosition(),
        onToggleAutoMove: handleAutoMoveToggle
            ? (next) => handleAutoMoveToggle(next)
            : undefined,
        getAutoMoveEnabled: () => localStorage.getItem('ttsAutoMoveEnabled') !== 'false'
    });

    // teardown 시 테이블 종속 핸들러만 회수 — 호스트/위젯/재생 컨트롤은 유지.
    // (호스트를 unmount 하면, 재-mount 기회가 없을 때 위젯이 영구히 숨는다.
    //  표시 여부는 "지금 활성 파일이 이 노트인가" 로만 판단하면 충분하다)
    cleanupHandlers.push(() => {
        floating.releaseHandlers(FLOATING_HOST_ID);
    });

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

    // ================================================================
    // BUG-15 (2026-07-31): 위젯 표시 판정을 싱글톤에 위임.
    //
    // 이전 구현은 `document.body.contains(table)` / `document.body.contains(currentTable)`
    // 로 판정했다. Obsidian 데스크톱은 **백그라운드 탭·스플릿의 뷰 DOM 을 유지**하므로,
    // 통합노트가 어느 탭에든 열려 있으면 이 조건이 항상 참이었다.
    // → TTS 읽기 노트를 보고 있어도 position:fixed 위젯이 화면에 계속 떠 있었다
    //   ("읽기 노트에 통합노트 위젯이 나타난다" 증상의 직접 원인).
    //
    // 싱글톤은 `activeLeaf.view.containerEl.contains(host.containerEl)` 로 판정하고,
    // active-leaf-change 외에 file-open / layout-change 도 구독해
    // 같은 leaf 안에서 파일만 바뀌는 전환까지 커버한다.
    // ================================================================
    floating.refreshVisibility();

    // 2026-04-28: 진단 버튼(diagBtn) 제거 — 회귀 분석 완료, 운영 UI 단순화

    // MutationObserver (정리용)
    const cleanupObserver = new MutationObserver(() => {
        if (!document.body.contains(table)) {
            // BUG-17: 위젯은 제거하지 않는다 (전역 싱글톤 소유).
            // 표시 여부는 싱글톤의 활성-leaf 판정이 알아서 처리한다.
            if (autoMoveManager) {
                autoMoveManager.cleanup();
            }
            searchContainer.remove();
            cleanupObserver.disconnect();
            styleEl.remove();
            // BUG-08: 실행 후 배열을 비운다 (이중 실행 방지)
            cleanupHandlers.splice(0).forEach(fn => {
                try { fn(); } catch (e) { window.ttsLog?.('⚠️ [teardown] cleanup 핸들러 실패:', e?.message); }
            });
            clearTimeout(searchTimer);
            clearTimeout(resizeTimer);
            // 위젯 표시 재판정 (뷰가 실제로 닫혔으면 싱글톤이 숨긴다)
            floating.refreshVisibility();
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
