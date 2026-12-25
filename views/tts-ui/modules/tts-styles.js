// ============================================
// tts-styles: TTS UI CSS 디자인 토큰 및 스타일
// 의존성: 없음
//
// 2026-08-20 (디자인 개편):
//   토큰의 *값* 을 옵시디언 표준 변수로 갈아끼웠다. 이전에는 보라 그라데이션
//   (#667eea→#764ba2) 패널 위에 `color: white` 를 고정으로 얹는 구조여서
//     ① 라이트 테마에서 흰 글자가 배경에 묻혔고
//     ② 테마(AnuPpuccin 등)를 바꿔도 이 패널만 따로 놀았다.
//   토큰 이름은 그대로 두었으므로 view.js 의 var(--tts-*) 사용처는 손대지 않아도
//   테마를 따라간다. 색 자체를 쓰는 몇 군데만 view.js 에서 별도 수정.
//
//   버튼 위계: 이전/재생/정지/다음이 전부 같은 무게의 색 버튼으로 경쟁했다.
//   재생만 accent 로 올리고(.tts-btn-primary) 나머지는 중립/조용한 톤으로 낮춘다.
// ============================================

if (!document.getElementById('tts-ui-styles')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'tts-ui-styles';
    styleEl.textContent = `
        :root {
            /* ── 색: 전부 옵시디언 변수 경유. 폴백은 변수 미정의 테마 대비용 ── */
            --tts-accent: var(--interactive-accent, #9C27B0);
            --tts-accent-hover: var(--interactive-accent-hover, #b4befe);
            --tts-on-accent: var(--text-on-accent, #fff);
            --tts-success: var(--color-green, #4CAF50);
            --tts-warning: var(--color-orange, #FF9800);
            --tts-danger: var(--color-red, #F44336);
            --tts-info: var(--color-blue, #2196F3);
            --tts-gold: var(--color-yellow, #FFD700);

            --tts-surface: var(--background-secondary, #1e1e1e);
            --tts-surface-2: var(--background-primary, #2a2a2a);
            --tts-border: var(--background-modifier-border, #333);
            --tts-border-hover: var(--background-modifier-border-hover, #444);
            --tts-hover: var(--background-modifier-hover, rgba(128,128,128,.15));
            --tts-tint: rgba(128,128,128,.16);
            --tts-tint: color-mix(in srgb, var(--interactive-accent) 14%, transparent);

            --tts-text: var(--text-normal, #e0e0e0);
            --tts-text-muted: var(--text-muted, #a0a0a0);
            --tts-text-dim: var(--text-faint, #707070);

            /* 하위 호환: 구버전이 참조하던 이름들 (그라데이션은 더 이상 쓰지 않는다) */
            --tts-accent-end: var(--tts-accent);
            --tts-glass: var(--tts-surface-2);
            --tts-glass-hover: var(--tts-hover);

            --tts-radius: 14px;
            --tts-radius-sm: 8px;
            --tts-space-xs: 4px;
            --tts-space-sm: 8px;
            --tts-space-md: 12px;
            --tts-space-lg: 16px;
            --tts-space-xl: 20px;
            --tts-font-sm: 12px;
            --tts-font-md: 14px;
            --tts-font-lg: 16px;
            --tts-font-xl: 18px;
            --tts-touch-min: 44px;
        }

        .tts-container {
            display: flex;
            flex-direction: column;
            gap: var(--tts-space-lg);
        }

        /* ── 패널: 그라데이션 대신 옵시디언 표면 + 1px 테두리 ── */
        .tts-panel {
            background: var(--tts-surface);
            border: 1px solid var(--tts-border);
            border-radius: var(--tts-radius);
            padding: var(--tts-space-xl);
        }

        .tts-panel-header {
            color: var(--tts-text);
            font-size: var(--tts-font-lg);
            font-weight: 600;
            margin: 0 0 var(--tts-space-md) 0;
        }

        /* 이전 이름 유지 — 반투명 유리가 아니라 한 단계 안쪽 표면이다 */
        .tts-glass-box {
            background: var(--tts-surface-2);
            border: 1px solid var(--tts-border);
            border-radius: var(--tts-radius-sm);
            padding: var(--tts-space-md);
            color: var(--tts-text);
        }

        /* ── 버튼 ──
           기본(.tts-btn)은 중립. 주 동작만 .tts-btn-primary 로 올린다. */
        .tts-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            border: 1px solid var(--tts-border);
            border-radius: var(--tts-radius-sm);
            cursor: pointer;
            background: var(--tts-surface-2);
            color: var(--tts-text);
            font-family: inherit;
            font-weight: 500;
            transition: background-color 0.15s ease, border-color 0.15s ease;
            min-height: var(--tts-touch-min);
            min-width: var(--tts-touch-min);
            padding: var(--tts-space-sm) var(--tts-space-lg);
            font-size: var(--tts-font-md);
        }
        .tts-btn:hover { background: var(--tts-hover); border-color: var(--tts-border-hover); }
        .tts-btn:active { transform: translateY(1px); }

        .tts-btn-primary {
            background: var(--tts-accent);
            border-color: var(--tts-accent);
            color: var(--tts-on-accent);
            font-weight: 600;
        }
        .tts-btn-primary:hover { background: var(--tts-accent-hover); border-color: var(--tts-accent-hover); }


        /* 정지: 파괴적이지 않지만 되돌리기 번거로운 동작 → 조용한 경고색 */
        .tts-btn-danger {
            background: transparent;
            border-color: transparent;
            color: var(--tts-danger);
        }
        .tts-btn-danger:hover {
            background: var(--tts-hover);
            border-color: var(--tts-border);
        }

        /* 보조 동작: 테두리 없이 배경에 얹힌다 (정속 되돌리기 등) */
        .tts-btn-quiet {
            background: transparent;
            border-color: transparent;
            color: var(--tts-text-muted);
        }
        .tts-btn-quiet:hover { background: var(--tts-hover); border-color: var(--tts-border); }

        /* 이전/다음은 중립. 구버전 클래스명을 별칭으로 남겨 마크업 호환 유지 */
        .tts-btn-info, .tts-btn-purple { }
        .tts-btn-warning { color: var(--tts-warning); }

        /* 플레이어 컨트롤 영역 */
        .tts-player-controls {
            display: flex;
            align-items: center;
            gap: var(--tts-space-sm);
            flex-wrap: wrap;
            margin: var(--tts-space-md) 0;
        }

        .tts-play-main {
            min-width: 128px;
            min-height: 52px;
            font-size: var(--tts-font-lg);
            padding: var(--tts-space-md) var(--tts-space-xl);
        }

        /* ── 진행 바 ── */
        .tts-progress {
            height: 4px;
            border-radius: 2px;
            background: var(--tts-border);
            overflow: hidden;
            margin-top: var(--tts-space-sm);
        }
        .tts-progress > span {
            display: block;
            height: 100%;
            width: 0%;
            background: var(--tts-accent);
            transition: width 0.25s linear;
        }
        .tts-progress-times {
            display: flex;
            justify-content: space-between;
            font-size: 11px;
            color: var(--tts-text-dim);
            font-variant-numeric: tabular-nums;
            margin-top: var(--tts-space-xs);
        }

        /* ── 속도 컨트롤: 3버튼 나열 → 스텝퍼 + 프리셋 칩 ── */
        .tts-rate-controls {
            display: flex;
            align-items: center;
            gap: var(--tts-space-sm);
            flex-wrap: wrap;
            margin-top: var(--tts-space-sm);
        }

        .tts-rate-label {
            color: var(--tts-text-muted);
            font-weight: 500;
            font-size: var(--tts-font-md);
        }

        .tts-rate-value {
            color: var(--tts-text);
            font-size: var(--tts-font-lg);
            font-weight: 600;
            min-width: 48px;
            text-align: center;
            font-variant-numeric: tabular-nums;
        }

        .tts-rate-btn {
            min-height: 36px;
            min-width: 36px;
            padding: var(--tts-space-xs) var(--tts-space-md);
            font-size: var(--tts-font-sm);
        }

        /* ── 상태 표시: 배경색 블록 대신 점 하나 ── */
        .tts-status-row {
            display: flex;
            align-items: center;
            gap: var(--tts-space-sm);
            margin-bottom: var(--tts-space-md);
            font-size: var(--tts-font-sm);
            color: var(--tts-text-muted);
        }
        .tts-dot {
            width: 7px; height: 7px; border-radius: 50%;
            background: var(--tts-text-dim);
            flex: none;
        }
        .tts-dot-ok { background: var(--tts-success); }
        .tts-dot-busy { background: var(--tts-warning); }
        .tts-dot-error { background: var(--tts-danger); }

        /* ── 접이식 섹션 ── */
        .tts-collapsible {
            border: 1px solid var(--tts-border);
            border-radius: var(--tts-radius);
            overflow: hidden;
            background: var(--tts-surface);
        }

        .tts-collapsible summary {
            background: var(--tts-surface);
            color: var(--tts-text);
            padding: var(--tts-space-md) var(--tts-space-lg);
            font-weight: 600;
            font-size: var(--tts-font-md);
            cursor: pointer;
            list-style: none;
            display: flex;
            align-items: center;
            justify-content: space-between;
            min-height: var(--tts-touch-min);
            user-select: none;
        }
        .tts-collapsible summary:hover { background: var(--tts-hover); }

        .tts-collapsible summary::-webkit-details-marker { display: none; }

        .tts-collapsible summary::after {
            content: '\\203A';
            font-size: 18px;
            line-height: 1;
            color: var(--tts-text-dim);
            transition: transform 0.2s ease;
        }

        .tts-collapsible[open] summary::after {
            transform: rotate(90deg);
        }

        .tts-collapsible[open] summary {
            border-bottom: 1px solid var(--tts-border);
        }

        .tts-collapsible-content {
            background: var(--tts-surface);
            padding: var(--tts-space-lg) var(--tts-space-xl) var(--tts-space-xl);
        }

        /* ── 캐시 통계 타일 ── */
        .tts-stat-grid {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: var(--tts-space-sm);
        }
        .tts-stat {
            background: var(--tts-surface-2);
            border: 1px solid var(--tts-border);
            border-radius: var(--tts-radius-sm);
            padding: var(--tts-space-md) var(--tts-space-lg);
        }
        .tts-stat-label {
            font-size: 11px;
            font-weight: 600;
            letter-spacing: .05em;
            text-transform: uppercase;
            color: var(--tts-text-dim);
        }
        .tts-stat-value {
            font-size: 20px;
            font-weight: 600;
            color: var(--tts-text);
            margin-top: 2px;
            font-variant-numeric: tabular-nums;
        }
        .tts-stat-value small {
            font-size: var(--tts-font-sm);
            font-weight: 400;
            color: var(--tts-text-dim);
        }

        /* ── 노트 목록 테이블 ── */
        .tts-note-table {
            width: 100%;
            border-collapse: collapse;
            margin-top: var(--tts-space-sm);
        }

        .tts-note-table th {
            padding: var(--tts-space-sm);
            background: var(--tts-surface);
            color: var(--tts-text-dim);
            text-align: left;
            font-size: var(--tts-font-sm);
            font-weight: 600;
            border: 0;
            border-bottom: 1px solid var(--tts-border);
            position: sticky;
            top: 0;
            z-index: 1;
        }

        .tts-note-table td {
            padding: var(--tts-space-sm);
            border: 0;
            border-bottom: 1px solid var(--tts-border);
            font-size: 13px;
            color: var(--tts-text);
            vertical-align: middle;
        }

        .tts-note-table tr:hover { background: var(--tts-hover); }

        .tts-note-table .tts-note-play-btn {
            padding: var(--tts-space-xs) var(--tts-space-sm);
            min-height: 32px;
            min-width: 32px;
            font-size: var(--tts-font-md);
        }

        /* 재생 중인 행: 초록 그라데이션 → accent 틴트 + 굵기 */
        .tts-note-playing {
            background: var(--tts-tint) !important;
        }

        /* 캐시 관리 버튼 그룹 */
        .tts-cache-actions {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: var(--tts-space-sm);
            margin-top: var(--tts-space-md);
        }
        /* 위험 동작은 우측 끝으로 밀어 다른 버튼과 섞이지 않게 한다 */
        .tts-cache-actions .tts-btn-danger { margin-left: auto; }

        .tts-badge {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            padding: 3px 10px;
            border: 1px solid var(--tts-border);
            border-radius: 999px;
            background: var(--tts-surface-2);
            color: var(--tts-text-muted);
            font-size: var(--tts-font-sm);
            font-weight: 500;
        }

        /* 설정 토글 */
        .tts-toggle-row {
            display: flex;
            align-items: center;
            gap: var(--tts-space-sm);
            padding: var(--tts-space-sm) 0;
            cursor: pointer;
            color: var(--tts-text);
            font-size: var(--tts-font-md);
        }

        .tts-toggle-row input[type="checkbox"] {
            width: 18px;
            height: 18px;
            cursor: pointer;
            accent-color: var(--tts-accent);
        }

        /* 반응형: 태블릿 이하 */
        @media (max-width: 768px) {
            .tts-panel { padding: var(--tts-space-lg); }
            .tts-player-controls { gap: var(--tts-space-xs); justify-content: center; }
            .tts-play-main { min-width: 108px; font-size: var(--tts-font-md); }
            .tts-note-table .tts-col-preview { display: none; }
            .tts-note-table .tts-col-actions { width: 70px; }
            .tts-rate-controls { justify-content: center; }
            .tts-stat-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--tts-space-xs); }
            .tts-stat { padding: var(--tts-space-sm); }
            .tts-stat-value { font-size: var(--tts-font-lg); }
            .tts-cache-actions .tts-btn-danger { margin-left: 0; }
        }

        /* 반응형: 데스크톱 넓은 화면 */
        @media (min-width: 1200px) {
            .tts-note-table .tts-col-topic { max-width: 300px; }
        }
    `;
    document.head.appendChild(styleEl);
}

window.ttsLog?.('✅ [tts-ui/tts-styles] 모듈 로드 완료');
