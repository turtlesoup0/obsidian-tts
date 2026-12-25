// ============================================
// kwimg-styles: 토픽 카드 CSS (통합노트 2컬럼과 동일한 타이포 위계)
// 의존성: 없음
//
// 2026-08-20: 통합노트가 쓰는 클래스명(.in-cell-*)을 그대로 쓰되 .kwimg 로 스코프한다.
//   integrated-styles.js 는 같은 클래스를 *스코프 없이* 정의하는데, 그 스타일시트는
//   통합노트 teardown 시 제거된다. 스코프 규칙이 특이성에서 이기므로 통합노트를
//   열었든 안 열었든 카드 모양이 같다.
// 폭(40/60)은 사용자 스니펫 obsidian-kwimg.css 가 정하므로 여기서 건드리지 않는다.
// ============================================

if (!document.getElementById('kwimg-card-styles')) {
    const el = document.createElement('style');
    el.id = 'kwimg-card-styles';
    el.textContent = `
    .kwimg .dataview.table-view-table thead th {
        font-size: 12px; font-weight: 600; color: var(--text-faint);
    }
    .kwimg .dataview.table-view-table tbody td { vertical-align: top; padding: 14px 12px; }

    .kwimg .in-cell-lead {
        display: block; font-size: 14px; line-height: 1.6; color: var(--text-normal);
    }
    .kwimg .in-cell-def {
        display: block; margin-top: 6px;
        font-size: 14px; line-height: 1.6; color: var(--text-normal);
    }

    /* 해시태그: 칩 하나가 통째로 움직이게 한다 (볼트 스니펫이 셀에 걸어둔
       word-break/pre-wrap !important 를 더 높은 특이성으로 되돌린다) */
    .kwimg .in-cell-tags {
        display: flex; flex-wrap: wrap; gap: 3px 4px; margin-top: 8px;
    }
    .kwimg .in-cell-tags a.tag {
        flex: 0 1 auto; max-width: 100%;
        font-size: 9px; line-height: 1.7; font-weight: 400;
        padding: 0 6px; border: 0;
        background: var(--background-modifier-hover);
        color: var(--text-faint);
        white-space: nowrap !important;
        word-break: keep-all !important;
        overflow-wrap: normal !important;
        overflow: hidden; text-overflow: ellipsis;
    }
    .kwimg .in-cell-tags a.tag:hover { color: var(--text-muted); }

    .kwimg .in-inline-media { display: block; margin-top: 10px; }
    .kwimg .in-inline-media img { max-width: 100%; height: auto; border-radius: 8px; }

    .kwimg .in-cell-kw {
        display: block; font-size: 13.5px; line-height: 1.6; color: var(--text-normal);
    }

    /* 값이 없는 필드는 자리(여백)까지 없앤다 */
    .kwimg .in-slot-empty { display: none !important; }

    /* 모바일: 통합노트와 같이 두 셀을 세로로 쌓는다.
       display:block 이 되면 옵시디언 기본 셀 테두리가 병합에서 벗어나
       셀마다 상자를 그리므로 테두리를 전부 끈다. */
    @media (max-width: 767px) {
        .kwimg .dataview.table-view-table,
        .kwimg .dataview.table-view-table tbody,
        .kwimg .dataview.table-view-table tr,
        .kwimg .dataview.table-view-table td {
            display: block;
            width: 100% !important;
            border: 0 !important;
        }
        .kwimg .dataview.table-view-table thead { display: none; }
        .kwimg .dataview.table-view-table tbody td { padding: 0; }
        .kwimg .in-cell-kw {
            margin-top: 10px; padding-top: 10px;
            border-top: 1px solid var(--background-modifier-border);
            font-size: 13px;
        }
    }
`;
    document.head.appendChild(el);
}

window.ttsLog?.('✅ [kwimg-card/kwimg-styles] 모듈 로드 완료');
