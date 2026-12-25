// ============================================
// 공통 상수 (Single Source of Truth)
// 모든 TTS 모듈에서 참조하는 하드코딩 값을 중앙 관리
//
// [BUG-09 수정 2026-07-31] Edge 서버 URL 이 5곳(통합노트 본문 / constants /
// tts-config / sse-sync / position-helpers)에 흩어져 있어 "TTS 노트를 먼저
// 열었는지" 에 따라 접속 대상이 달라지던 문제 → 이 파일이 유일한 진실원.
// 모든 모듈은 window.TTS_CONSTANTS.getEdgeServerUrl() 만 참조한다.
// ============================================

if (!window.TTS_CONSTANTS) {
    window.TTS_CONSTANTS = {
        // ============================================
        // 엔드포인트
        // ============================================
        // Tailscale 직결 — 기본 경로.
        // Cloudflare Tunnel 은 100s 응답 제한이 있어 CosyVoice 등 긴 추론에서 524 발생 (2026-05-04).
        EDGE_SERVER_URL: 'http://100.107.208.106:5051',

        // Cloudflare Tunnel — Tailscale 미연결 환경(외부망)용 대체 경로.
        // 전환 방법: localStorage.setItem('tts_edgeServerUrl', 'https://tts.tech-insight.org')
        EDGE_SERVER_URL_TUNNEL: 'https://tts.tech-insight.org',

        // Azure 의존성 제거 (2026-04-24) — 레거시 참조가 빈 문자열을 보고 스킵하도록 유지
        AZURE_FUNCTION_URL: '',

        // API 경로 (Edge 서버 base 에 붙임)
        PATHS: {
            tts: '/api/tts',
            ttsStream: '/api/tts-stream',
            cache: '/api/cache',
            playbackPosition: '/api/playback-position',
            scrollPosition: '/api/scroll-position',
            events: '/api/events/playback',
            health: '/health',
            version: '/api/version'
        },

        // ============================================
        // 타임아웃 / 주기 (SMELL-09: 매직 넘버 중앙화)
        // ============================================
        TIMEOUTS: {
            HEALTH_CHECK_MS: 3000,      // Edge 서버 health probe
            POSITION_MS: 5000,          // 위치 조회/저장
            SSE_CONNECT_MS: 5000,       // SSE 최초 연결 대기
            RECOVERY_MS: 5000,          // 오디오 복구 1회 시도 제한
            CACHE_FETCH_MS: 15000,      // 서버 캐시 조회
            VERSION_FETCH_MS: 10000,    // 발음 프로파일 버전 조회
            TTS_SYNTHESIZE_MS: 180000   // TTS 합성 (CosyVoice 로컬 추론 대응)
        },

        INTERVALS: {
            WATCHDOG_CHECK_MS: 10000,       // 재생 상태 감시 주기
            WATCHDOG_GRACE_MS: 5000,        // 불일치 감지 후 유예
            PLAY_STATE_POLL_MS: 2000,       // 통합노트 ▶/⏸ 보조 폴링
            SSE_RECOVERY_CHECK_MS: 60000,   // Edge 서버 복구 확인
            SSE_HEALTH_TIMEOUT_MS: 30000,   // SSE 이벤트 미수신 경고
            SERVER_CACHE_SKIP_MS: 60000,    // 캐시 삭제 후 서버 조회 스킵
            SCROLL_POSITION_CACHE_MS: 60000 // 스크롤 위치 서버 조회 결과 캐시
        },

        // ============================================
        // 재생 / UI 튜닝 값
        // ============================================
        PLAYBACK: {
            AUTO_NEXT_LEAD_SEC: 0.3,    // 트랙 끝 N초 전 다음 트랙 전환 (iOS 백그라운드 연속 재생)
            INTERRUPT_SUPPRESS_MS: 1500 // 의도적 src 교체/pause 후 인터럽트 오탐 억제 구간
        },

        UI: {
            LAZY_MARGIN_PX: 300,        // IntersectionObserver rootMargin (고사양)
            LAZY_MARGIN_LOW_END_PX: 600 // 저사양 디바이스
        },

        /**
         * 실제 사용할 Edge 서버 base URL.
         * 우선순위: localStorage 오버라이드 → Tailscale 직결
         * (뒤에 '/' 없이 반환 — 호출부에서 PATHS 를 그대로 붙일 수 있도록)
         */
        getEdgeServerUrl() {
            let url;
            try {
                url = localStorage.getItem('tts_edgeServerUrl');
            } catch (_) { /* localStorage 접근 불가 환경 */ }
            return String(url || this.EDGE_SERVER_URL).replace(/\/$/, '');
        },

        /** Edge 서버 base + 경로 조합 헬퍼 */
        edgeUrl(pathKey) {
            return this.getEdgeServerUrl() + (this.PATHS[pathKey] || pathKey);
        }
    };

    window.ttsLog?.('✅ [common/constants] 공통 상수 로드 완료:', window.TTS_CONSTANTS.getEdgeServerUrl());
}
