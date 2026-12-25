// ============================================
// integrated-styles: 통합 노트 반응형 CSS
// 의존성: 없음 (CONFIG, lowEndMode를 파라미터로 수신)
//
// 2026-08-20 (디자인 개편):
//   ① 색을 전부 옵시디언 표준 변수로. 테마를 바꾸면 같이 따라온다.
//   ② 한 셀에 <br><br> 로 뭉쳐 있던 리드문·정의·해시태그에 타이포 위계를 준다
//      (마크업은 note 본문 buildRowCells 가 한 줄짜리 인라인 div 로 감싼다 —
//       줄바꿈이 없어야 마크다운 블록으로 끊기지 않고 **굵게** 가 계속 렌더된다).
//   ③ 📍 텍스트 마커 → 배지 + 행 틴트.
// ============================================

if (!window._integratedStylesLoaded) {
    window._integratedStylesLoaded = true;

    /**
     * 통합 노트 스타일 생성 및 DOM 삽입
     * @param {Object} params - { styleId, breakpoints: { mobile, tablet }, lowEndMode }
     * @returns {HTMLStyleElement} 삽입된 style 요소
     */
    window.createIntegratedStyles = function({ styleId, breakpoints, lowEndMode }) {
        const existingStyle = document.getElementById(styleId);
        if (existingStyle) existingStyle.remove();

        const styleEl = document.createElement('style');
        styleEl.id = styleId;
        styleEl.textContent = `
    :root {
        --in-transition-speed: ${lowEndMode ? '0.15s' : '0.3s'};
        --in-bp-mobile: ${breakpoints.mobile}px;
        --in-bp-tablet: ${breakpoints.tablet}px;
        --in-tint: rgba(128,128,128,.16);
        --in-tint: color-mix(in srgb, var(--interactive-accent) 14%, transparent);
    }

    /* ============================================
       검색 / 필터 바
       ============================================ */
    .in-search-container {
        display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; align-items: center;
    }
    .in-search-input {
        flex: 1; min-width: 200px; height: 40px; padding: 0 12px 0 34px;
        border: 1px solid var(--background-modifier-border); border-radius: 10px;
        background: var(--background-primary); color: var(--text-normal);
        font-size: 14px; outline: none; transition: border-color 0.2s;
        background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cline x1='16.5' y1='16.5' x2='21' y2='21'/%3E%3C/svg%3E");
        background-repeat: no-repeat; background-position: left 10px center;
    }
    .in-search-input:focus { border-color: var(--interactive-accent); }
    .in-search-input::placeholder { color: var(--text-faint); }
    .in-domain-select {
        height: 40px; padding: 0 12px; border: 1px solid var(--background-modifier-border); border-radius: 10px;
        background: var(--background-primary); color: var(--text-normal);
        font-size: 14px; cursor: pointer; outline: none; min-width: 140px;
    }
    .in-domain-select:focus { border-color: var(--interactive-accent); }
    .in-filter-count {
        font-size: 12px; color: var(--text-muted); padding: 4px 8px; white-space: nowrap;
        font-variant-numeric: tabular-nums;
    }
    .in-filter-count strong { color: var(--text-normal); }

    /* 결과 0건: 오류가 아니라 의도된 초기 상태 */
    .in-empty {
        display: flex; flex-direction: column; align-items: center; gap: 10px;
        padding: 32px 24px; margin: 16px 0; text-align: center;
        border: 1px solid var(--background-modifier-border); border-radius: 14px;
        background: var(--background-secondary);
    }
    .in-empty-title { font-size: 16px; font-weight: 600; color: var(--text-normal); }
    .in-empty-desc { font-size: 13px; color: var(--text-muted); line-height: 1.65; max-width: 320px; }

    /* ============================================
       테이블
       ============================================ */
    .dataview.table-view-table {
        table-layout: fixed !important; width: 100% !important;
        ${!lowEndMode ? 'transform: translateZ(0); backface-visibility: hidden;' : ''}
    }
    .dataview.table-view-table thead th {
        font-size: 12px; font-weight: 600; color: var(--text-faint);
        border-bottom: 1px solid var(--background-modifier-border);
    }
    .dataview.table-view-table tbody tr {
        ${!lowEndMode ? 'content-visibility: auto;' : ''}
        contain-intrinsic-size: auto 150px;
    }
    .dataview.table-view-table tbody td {
        border-bottom: 1px solid var(--background-modifier-border);
        vertical-align: top; padding: 14px 12px;
    }
    .dataview.table-view-table tbody tr.in-hidden { display: none !important; }

    /* 마지막으로 읽던 행 */
    .dataview.table-view-table tbody tr.in-row-mark { background: var(--in-tint); }
    .in-bookmark-badge {
        display: inline-flex; align-items: center; gap: 4px;
        height: 21px; padding: 0 9px; margin-bottom: 6px;
        border-radius: 999px; font-size: 11px; font-weight: 600;
        background: var(--interactive-accent); color: var(--text-on-accent);
    }

    /* ── 셀 타이포 위계 ──
       토픽명은 Dataview 가 만드는 내부 링크를 그대로 쓴다 (마크다운 유지) */
    .dataview.table-view-table tbody td:nth-child(1) a.internal-link {
        font-size: 15px; font-weight: 600; letter-spacing: -0.01em;
    }
    .in-cell-lead {
        display: block; margin-top: 8px;
        font-size: 14px; line-height: 1.6; color: var(--text-normal);
    }
    /* 2026-08-20: 정의를 리드문보다 한 단계 낮춰 뒀었는데(13px/muted), 정의는 실제로
       읽어야 하는 본문이지 부가 설명이 아니다. 크기·톤을 리드문과 맞추고 위계는
       순서와 간격으로만 준다. */
    .in-cell-def {
        display: block; margin-top: 6px;
        font-size: 14px; line-height: 1.6; color: var(--text-normal);
    }
    /* 해시태그: 칩 하나가 통째로 움직이게 한다.
       볼트 스니펫이 셀에 word-break:break-word !important 를, a.tag 에
       white-space:pre-wrap !important 를 걸어 두어 태그 *안쪽* 에서 줄이 끊겼다.
       (#정보보안 → "#정보" / "보안" 으로 쪼개짐)
       → 컨테이너를 flex-wrap 으로 바꿔 칩 사이에서만 줄이 바뀌게 하고,
         칩 내부 줄바꿈은 더 높은 특이성으로 되돌린다. */
    .in-cell-tags {
        display: flex;
        flex-wrap: wrap;
        gap: 3px 4px;
        margin-top: 8px;
    }
    /* 해시태그는 이 셀에서 가장 아래 위계다. 코어 기본값(accent 색 + accent 틴트 배경)은
       리드문·정의보다 먼저 눈에 들어와 읽는 순서를 뒤집었다. 중립 회색으로 낮춘다.
       !important 는 볼트 스니펫이 !important 로 잡아 둔 속성에만 붙인다. */
    .in-cell-tags a.tag {
        flex: 0 1 auto;
        max-width: 100%;
        font-size: 9px;
        line-height: 1.7;
        font-weight: 400;
        padding: 0 6px;
        border: 0;
        background: var(--background-modifier-hover);
        color: var(--text-faint);
        white-space: nowrap !important;
        word-break: keep-all !important;
        overflow-wrap: normal !important;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .in-cell-tags a.tag:hover { color: var(--text-muted); }

    /* 이미지: 정의 아래 한 곳뿐이다 (3단 시절의 col2/col3 사본은 사라졌다) */
    .in-inline-media { display: block; margin-top: 10px; }

    /* 키워드 열 */
    .in-cell-kw {
        display: block;
        font-size: 13.5px; line-height: 1.6; color: var(--text-normal);
    }

    /* 이미지 Lazy Loading */
    .dataview.table-view-table img.lazy-image {
        ${!lowEndMode ? 'will-change: opacity;' : ''}
        opacity: 0; transition: opacity var(--in-transition-speed) ease-in;
        border-radius: 8px;
    }
    .dataview.table-view-table img.lazy-image.loaded { opacity: 1; }

    @keyframes fadeInOut {
        0% { opacity: 0; transform: translateX(-50%) translateY(-20px); }
        10% { opacity: 1; transform: translateX(-50%) translateY(0); }
        90% { opacity: 1; transform: translateX(-50%) translateY(0); }
        100% { opacity: 0; transform: translateX(-50%) translateY(-20px); }
    }

    /* ============================================
       BUG-17 (2026-07-31): 화면 고정 TTS 위젯(.integrated-ui-buttons-container,
       .in-right-group, .in-playback-*, .in-tts-toggle-*, .in-action-btn) 관련 CSS 는
       common/floating-tts-controls.js 로 이전했다.
       이 스타일시트는 통합노트 teardown 시 제거되는데(styleEl.remove()), 위젯은
       노트 수명주기와 분리된 전역 싱글톤이라 여기 남아 있으면 무스타일이 된다.
       ============================================ */

    /* ── 넓은 화면: 토픽 | 키워드 2단 ── */
    @media (min-width: ${breakpoints.mobile}px) {
        .dataview.table-view-table thead th:nth-child(1),
        .dataview.table-view-table tbody td:nth-child(1) { width: 46% !important; }
        .dataview.table-view-table thead th:nth-child(2),
        .dataview.table-view-table tbody td:nth-child(2) { width: 54% !important; }
    }

    @media (min-width: ${breakpoints.mobile}px) and (max-width: ${breakpoints.tablet - 1}px) {
        /* 태블릿은 열이 좁아 이미지가 들어간 행이 더 길어진다 */
        .dataview.table-view-table tbody tr { contain-intrinsic-size: auto 380px; }
    }
    @media (min-width: ${breakpoints.tablet}px) {
        .dataview.table-view-table tbody tr { contain-intrinsic-size: auto 320px; }
    }

    /* ── 모바일: 열을 숨기지 않고 두 셀을 세로로 쌓아 한 장의 카드로 ──
       숨기던 시절에는 키워드를 col1 에 한 벌 더 복제해야 했다. 쌓으면 그 사본이 필요 없다. */
    @media (max-width: ${breakpoints.mobile - 1}px) {
        .dataview.table-view-table,
        .dataview.table-view-table tbody,
        .dataview.table-view-table tr,
        .dataview.table-view-table td {
            display: block;
            width: 100% !important;
        }
        .dataview.table-view-table thead { display: none; }
        /* display:block 이 되는 순간 옵시디언 기본 셀 테두리가 border-collapse 의
           병합에서 벗어나 셀마다 사방 테두리를 그린다 → 카드 안에 카드가 생겼다.
           행/셀 테두리를 전부 끄고, 구분선은 행 바닥 하나만 남긴다. */
        .dataview.table-view-table,
        .dataview.table-view-table tbody,
        .dataview.table-view-table tbody td { border: 0 !important; }
        .dataview.table-view-table tbody tr {
            contain-intrinsic-size: auto 480px;
            padding: 14px 2px;
            border: 0 !important;
            border-bottom: 1px solid var(--background-modifier-border) !important;
        }
        .dataview.table-view-table tbody td { padding: 0; }
        .in-cell-kw {
            margin-top: 10px; padding-top: 10px;
            border-top: 1px solid var(--background-modifier-border);
            font-size: 13px;
        }
        .in-search-container { flex-direction: column; align-items: stretch; }
        .in-search-input { min-width: unset; }
        .in-domain-select { width: 100%; }
    }
`;
        document.head.appendChild(styleEl);
        return styleEl;
    };

    window.ttsLog?.('✅ [integrated-ui/integrated-styles] 모듈 로드 완료');
}
