// ============================================
// position-helpers: 통합 노트 위치 관리 유틸리티
// scrollToRow, findCenterRow, getTTSPosition
// 의존성: tts-core, scroll-manager (선택적)
// ============================================

if (!window._integratedPositionHelpers) {
    window._integratedPositionHelpers = true;

    /**
     * 팩토리: 위치 관리 함수 세트 생성
     * @param {Object} deps - { rows, getPageNames, getPageFolders, scrollPositionManager 등 }
     * @returns {Object} { scrollToRow, findCenterRow, getTTSPosition }
     */
    window.createPositionHelpers = function(deps) {
        const { rows } = deps;

        const scrollToRow = (row) => {
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 800);
        };

        const findCenterRow = () => {
            const mid = window.innerHeight / 2;
            let closest = -1, minDist = Infinity;
            for (let i = 0; i < rows.length; i++) {
                if (rows[i].classList.contains('in-hidden')) continue;
                const rect = rows[i].getBoundingClientRect();
                if (rect.top > window.innerHeight || rect.bottom < 0) continue;
                const dist = Math.abs(mid - (rect.top + rect.height / 2));
                if (dist < minDist) { minDist = dist; closest = i; }
            }
            return closest;
        };

        // SMELL-08 (2026-07-31): savePosition / gotoPosition 제거.
        // 수동 위치 저장 버튼이 2026-04-28 에 사라진 뒤 어떤 호출부도 없었다
        // (integrated-ui 는 scrollToRow / findCenterRow / getTTSPosition 만 구조분해).
        // 스크롤 위치 저장/복원은 scroll-manager 가 담당한다.

        const getTTSPosition = async () => {
            // BUG-09: Edge URL 은 common/constants.js SSOT 참조
            // BUG-06: Azure fallback 제거 — azureBase 가 빈 문자열이라 상대경로
            //         '/api/playback-position' 로 무의미한 2차 요청 + 10초 대기만 발생시켰다.
            const edgeUrl = window.TTS_CONSTANTS?.edgeUrl?.('playbackPosition')
                || 'http://100.107.208.106:5051/api/playback-position';

            const fetchPosition = async (label, url, timeout) => {
                try {
                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), timeout);
                    const response = await fetch(url, {
                        method: 'GET', headers: { 'Content-Type': 'application/json' }, signal: controller.signal
                    });
                    clearTimeout(timeoutId);
                    if (response.ok) {
                        const data = await response.json();
                        if (data?.timestamp) return { ...data, _source: label };
                    }
                } catch (e) {
                    window.ttsLog?.(`⚠️ [getTTSPosition] ${label} 실패: ${e.message}`);
                }
                return null;
            };

            // Edge 서버 단일 경로
            const edgeData = await fetchPosition('Edge', edgeUrl, window.TTS_CONSTANTS?.TIMEOUTS?.POSITION_MS ?? 5000);
            if (edgeData) {
                window.ttsLog?.(`📍 [getTTSPosition] Edge 성공: "${edgeData.noteTitle}" index=${edgeData.lastPlayedIndex}`);
                const localTimestamp = parseInt(localStorage.getItem('ttsPlayer_lastPlayedTimestamp') || '0', 10);
                if (edgeData.timestamp > localTimestamp) {
                    localStorage.setItem('ttsPlayer_lastPlayedIndex', edgeData.lastPlayedIndex.toString());
                    localStorage.setItem('ttsPlayer_lastPlayedTimestamp', edgeData.timestamp.toString());
                    if (edgeData.noteTitle) localStorage.setItem('ttsPlayer_lastPlayedTitle', edgeData.noteTitle);
                }
                return { index: edgeData.lastPlayedIndex, noteTitle: edgeData.noteTitle || '', notePath: edgeData.notePath || '' };
            }

            // Edge 실패: localStorage 폴백
            return {
                index: parseInt(localStorage.getItem('ttsPlayer_lastPlayedIndex') || '-1', 10),
                noteTitle: localStorage.getItem('ttsPlayer_lastPlayedTitle') || '',
                notePath: localStorage.getItem('ttsPlayer_lastPlayedNotePath') || ''
            };
        };

        return { scrollToRow, findCenterRow, getTTSPosition };
    };

    window.ttsLog?.('✅ [integrated-ui/position-helpers] 모듈 로드 완료');
}
