// ============================================
// note-bootstrap: 노트 본문 공통 부트스트랩
//
// SMELL-02 (2026-07-31): TTS 노트 / 통합 노트 본문에 거의 동일하게 복사돼 있던
//   (1) iOS 콜드스타트 가드 폴링 루프
//   (2) CategoryFilter 모듈 로드 + 위젯 생성
//   (3) 카테고리 기반 쿼리 문자열 빌드
// 세 블록을 여기로 추출. 노트 본문은 호출만 한다.
//
// ⚠️ 이 파일은 dv.view 모듈이 아니라 `new Function(...)` 로 직접 실행되는
//    plain 스크립트다 (tts-core 보다도 먼저 필요할 수 있으므로).
// ============================================

if (!window.TTSNoteBootstrap) {
    window.TTSNoteBootstrap = {

        /**
         * iOS 콜드 스타트 가드.
         * metadata cache 인덱싱이 끝나기 전에 dv.view() 를 호출하면
         * "custom view not found" 로 실패하고 Dataview 재시도까지 로드가 늦어진다.
         * 필요한 view 파일이 전부 인덱싱될 때까지 명시적으로 폴링한다.
         *
         * @param {string[]} requiredViews - vault 상대 경로 목록
         * @param {number} timeoutMs
         * @returns {Promise<boolean>} 전부 준비됐으면 true, 타임아웃이면 false
         */
        async waitForViews(requiredViews, timeoutMs = 5000) {
            const waitStart = Date.now();
            while (Date.now() - waitStart < timeoutMs) {
                if (requiredViews.every(p => app.vault.getAbstractFileByPath(p))) return true;
                await new Promise(r => setTimeout(r, 50));
            }
            console.warn('[note-bootstrap] view 인덱싱 대기 타임아웃 - 그대로 진행합니다');
            return false;
        },

        /** CategoryFilter 모듈을 (아직 없으면) 로드한다. */
        async ensureCategoryFilter() {
            if (window.CategoryFilter) return true;
            const path = '3_Resource/obsidian/views/common/category-filter.js';
            try {
                if (window.TTS?.loadVaultModule) {
                    await window.TTS.loadVaultModule(path, 'note-bootstrap');
                } else {
                    const file = app.vault.getAbstractFileByPath(path);
                    if (file) new Function(await app.vault.read(file))();
                }
            } catch (e) {
                console.warn('[note-bootstrap] category-filter 로드 실패:', e.message);
            }
            return !!window.CategoryFilter;
        },

        /**
         * 카테고리 필터 위젯을 생성한다 (기존 위젯은 제거 후 재생성).
         * @param {object} dv        - dataview 객체
         * @param {string} cls       - 컨테이너 클래스명 (노트마다 다름)
         * @param {Function} onApply - [✓ 적용] 콜백
         */
        createWidget(dv, cls, onApply) {
            try {
                if (!window.CategoryFilter?.createWidget) return false;
                // 잔존 위젯 제거 (재진입 / 모바일 unmount 잔존 대응)
                document.querySelectorAll('.' + cls).forEach(el => el.remove());
                const container = dv.container.createEl('div', { cls });
                window.CategoryFilter.createWidget(container, onApply);
                return true;
            } catch (e) {
                console.warn('[note-bootstrap] CategoryFilter 위젯 생성 실패:', e.message);
                return false;
            }
        },

        /**
         * 카테고리 선택에 따른 dv.pages 쿼리 문자열.
         * @returns {string|null} null 이면 "선택 없음 → 빈 결과" (모바일 성능 보호)
         */
        buildQuery(rootFolder = '1_Project/정보 관리 기술사') {
            const cfg = window.CategoryFilter?.load();
            const query = window.CategoryFilter
                ? window.CategoryFilter.buildQueryString(cfg, rootFolder)
                : `"${rootFolder}" and -#검색제외`;
            window.ttsLog?.('🏷️ [note-bootstrap] 쿼리:', query ?? '(none — 빈 결과)');
            return query;
        },

        /**
         * 쿼리 실행 + **Dataview 인덱스가 안정될 때까지 대기**.
         *
         * 실기기 검증(2026-07-31)에서 드러난 문제 — 기존 콜드스타트 가드
         * (`waitForViews`)는 *view.js 파일* 이 vault 에 인덱싱됐는지만 확인한다.
         * 정작 `dv.pages()` 가 쓰는 **Dataview 페이지 인덱스**는 앱 재시작 후
         * 완성까지 10초 이상 걸린다 (콘솔: "Indexing total time: 13356ms").
         * 그 사이에 블록이 실행되면 *부분 인덱스* 로 조회돼
         *   - 앱 재기동 직후: 716건이어야 할 표가 **478건** 으로 렌더
         *   - 소프트 리로드 직후: 일시적으로 **0건** ("총 0개의 노트")
         * 이 되고, tts-engine 도 그 잘못된 pages 로 초기화된다.
         *
         * 대응: 결과 건수와 인덱스 revision 이 *둘 다* 한 틱 동안 변하지 않을 때까지
         * 짧게 폴링한다. 인덱스가 이미 유휴 상태면 1회 대기(≈200ms)로 즉시 빠져나온다.
         *
         * ⚠️ "카테고리 미선택(=queryStr null)" 은 *의도된* 빈 결과이므로 조회하지 않는다.
         *    안정화 판정은 건수 0 도 정상 결과로 인정한다(무한 대기 방지).
         *
         * @param {object} dv             dataview 객체
         * @param {string|null} queryStr  buildQuery() 결과
         * @returns {object|null} dv.pages 결과. queryStr 이 null 이면 null.
         */
        async queryPages(dv, queryStr, { timeoutMs = 15000, settleMs = 200 } = {}) {
            if (queryStr === null) return null;

            const getRevision = () => {
                try { return app.plugins?.plugins?.dataview?.index?.revision ?? -1; }
                catch (_) { return -1; }
            };

            let pages = dv.pages(queryStr);
            let prevCount = -1;
            let prevRevision = -2;
            const deadline = Date.now() + timeoutMs;
            let waited = 0;

            while (Date.now() < deadline) {
                const revision = getRevision();
                // 건수와 revision 이 모두 직전 샘플과 같으면 인덱스가 멈춘 것으로 본다
                if (pages.length === prevCount && revision === prevRevision) break;

                prevCount = pages.length;
                prevRevision = revision;
                await new Promise(r => setTimeout(r, settleMs));
                waited += settleMs;
                pages = dv.pages(queryStr);
            }

            if (waited > settleMs) {
                window.ttsLog?.(`🔁 [note-bootstrap] 인덱스 안정화 대기 ${waited}ms → ${pages.length}건`);
            }
            return pages;
        },

        /**
         * 노트별 리로드 훅 레지스트리.
         * BUG-16 (2026-07-31): 전역 훅 하나로 모든 노트의 리로드를 처리하면 안 된다.
         *   scope 를 키로 각 노트가 자기 리로드 방법을 등록한다.
         * @param {string} scope   'integrated' | 'tts' 등
         * @param {Function} fn
         */
        registerReloadHook(scope, fn) {
            window.__noteReloadHooks = window.__noteReloadHooks || {};
            window.__noteReloadHooks[scope] = fn;
            window.ttsLog?.(`🔗 [note-bootstrap] 리로드 훅 등록: ${scope}`);
        },

        unregisterReloadHook(scope) {
            if (window.__noteReloadHooks) delete window.__noteReloadHooks[scope];
        },

        /**
         * SMELL-11 (2026-07-31): 카테고리 적용 시 전체 리로드 대신 소프트 리로드.
         * location.reload() 는 Obsidian webview 전체를 다시 띄우는 무거운 동작이다.
         *
         * BUG-16 (2026-07-31, 신규 회귀 수정): **반드시 scope 를 넘길 것.**
         *   이전 구현은 scope 없이 `window.__integratedForceFullReload()` 를 1순위로 호출했다.
         *   이 훅은 *통합노트 PartialUpdate 소유* 라서, TTS 읽기 노트의 [✓ 적용] 이
         *   호출하면
         *     (1) TTS 노트 자신의 쿼리는 갱신되지 않고
         *     (2) 통합노트가 백그라운드에서 재렌더 → 위젯 재생성
         *   → BUG-15(DOM-존재 기준 표시 판정)와 결합해 "읽기 노트 화면에 통합노트
         *     위젯이 나타난다" 는 증상이 완성됐다.
         *
         * 우선순위:
         *   1) 해당 scope 가 등록한 리로드 훅 (자기 노트만 갱신)
         *   2) location.reload()
         *
         * ── 소프트 리로드(SMELL-11)는 보류 상태다 (실기기 검증 2026-07-31) ──
         * 훅이 없는 노트(= TTS 읽기 노트)에서 아래 두 경로를 모두 시도했고, 둘 다
         * **정상 쿼리인데 `dv.pages()` 가 0건**을 반환했다 ("총 0개의 노트" 표시 +
         * tts-engine 이 0페이지로 초기화):
         *   - `app.metadataCache.trigger('dataview:refresh-views')`
         *     → Dataview 인덱스 재구축을 유발, 재구축 중 렌더가 0건을 받음.
         *   - `activeLeaf.rebuildView()` (즉시 호출 / setTimeout 0 둘 다)
         *     → 인덱스는 정상(revision 안정, 콘솔에서 같은 쿼리 실행 시 716건)인데도 0건.
         *       흥미롭게도 *콘솔에서 직접* rebuildView() 를 부르면 716건으로 정상 렌더된다.
         *       원인 미확정 — Dataview 컴포넌트 해제/재등록 타이밍으로 추정.
         *
         * 재현 조건이 특정되기 전까지는 확실히 올바른 location.reload() 를 쓴다.
         * (BUG-16 의 본질인 "TTS 노트의 [✓ 적용]이 통합노트를 재렌더시키는 문제" 는
         *  scope 분리로 이미 해결됨 — 이 폴백은 자기 노트만 다시 그린다.)
         *
         * @param {string} scope 호출한 노트 식별자. 생략 시 1)을 건너뛴다(교차 오염 방지).
         */
        softReload(scope) {
            if (!scope) {
                console.warn('[note-bootstrap] softReload(scope) 에 scope 가 없습니다 - 노트별 훅을 건너뜁니다');
            }

            const hook = scope && window.__noteReloadHooks?.[scope];
            if (typeof hook === 'function') {
                try {
                    window.ttsLog?.(`🔄 [note-bootstrap] '${scope}' 전용 리로드 훅 실행`);
                    hook();
                    return;
                } catch (e) {
                    console.warn(`[note-bootstrap] '${scope}' 리로드 훅 실패:`, e.message);
                }
            }

            window.ttsLog?.(`🔄 [note-bootstrap] '${scope ?? '?'}' 전용 훅 없음 - 전체 리로드`);
            location.reload();
        }
    };

    window.ttsLog?.('✅ [common/note-bootstrap] 모듈 로드 완료');
}
