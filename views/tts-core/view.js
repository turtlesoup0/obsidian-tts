// ============================================
// tts-core: 공유 유틸리티 모듈
// TTS 노트, 통합 노트 모두 첫 번째로 로드
// ============================================

// TTS 네임스페이스: 가드 밖에서 항상 보장 (Dataview 리렌더링 시 소실 방지)
if (!window.TTS) {
    window.TTS = {
        version: '5.0',
        modules: {},  // 로드된 모듈 추적
        registerModule(name, ref) {
            this.modules[name] = ref;
            if (window.TTS_DEBUG) console.log(`[TTS] Module registered: ${name}`);
        }
    };
}

// ============================================
// SMELL-01 (2026-07-31): Vault 모듈 로더 단일화
// `new Function(await app.vault.read(file))()` 패턴이 5곳에 복제돼 있던 것을
// 여기 한 곳으로 모음. tts-core 는 모든 노트에서 가장 먼저 로드되므로
// 이후 모듈은 window.TTS.loadVaultModule 을 그대로 쓴다.
// (tts-core 미로드 상황 대비 각 소비처에 인라인 폴백 유지)
// ============================================
if (!window.TTS.loadVaultModule) {
    window.TTS.loadVaultModule = async function(path, label = 'TTS') {
        try {
            const file = app.vault.getAbstractFileByPath(path);
            if (!file) {
                console.warn(`⚠️ [${label}] 모듈 파일 없음 (무시): ${path}`);
                return false;
            }
            const content = await app.vault.read(file);
            new Function(content)();
            return true;
        } catch (e) {
            console.warn(`⚠️ [${label}] 모듈 로드 실패 (무시): ${path}`, e.message);
            return false;
        }
    };
}

// 가드 패턴: 중복 로드 방지
if (!window.ttsLog) {

    // 디버그 플래그 (localStorage 기반)
    window.TTS_DEBUG = localStorage.getItem('tts_debug') === 'true';

    // 조건부 로깅 함수
    window.ttsLog = function(...args) {
        if (window.TTS_DEBUG) console.log(...args);
    };

    // ============================================
    // BUG-01 (2026-07-31): Dual Audio 제거 시 함께 사라진 헬퍼 재정의
    // 참조만 남고 정의가 없어서
    //   - audio-state-machine 의 비정상 pause 감지가 항상 skip (InterruptDetector 사망)
    //   - tts-ui 의 "재생 중" 초기 표시 / DOM 재빌드 후 재개 로직 미동작
    //   - 파일명 HTML 이스케이프가 무효 (항상 raw 삽입)
    // 이제 단일 audioElement 전제로 정의한다.
    // ============================================
    window._ttsGetActiveAudio = function() {
        return window.ttsPlayer?.state?.audioElement ?? null;
    };

    const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    window._ttsEscapeHtml = function(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);
    };

    // 네임스페이스에 core 유틸리티 등록
    window.TTS.log = window.ttsLog;
    window.TTS.getActiveAudio = window._ttsGetActiveAudio;
    window.TTS.escapeHtml = window._ttsEscapeHtml;

    window.ttsLog('✅ [tts-core] 모듈 로드 완료');
}

// ============================================
// 공통 모듈 로드 (SSOT)
// - constants: Edge 서버 URL / 타임아웃 (BUG-09)
// - fetch-helpers: fetchWithTimeout 유일 정의 (SMELL-03, 인라인 중복 제거)
// - device-id: 디바이스 식별자
// 통합노트/TTS노트 어느 쪽에서 진입해도 동일한 상수를 보게 하려면
// 반드시 tts-core 단계에서 로드해야 한다 (tts-config 는 통합노트에서 미로드).
// ============================================
await window.TTS.loadVaultModule('3_Resource/obsidian/views/common/constants.js', 'tts-core');
await window.TTS.loadVaultModule('3_Resource/obsidian/views/common/fetch-helpers.js', 'tts-core');
await window.TTS.loadVaultModule('3_Resource/obsidian/views/common/device-id.js', 'tts-core');

if (!window.fetchWithTimeout) {
    // fetch-helpers 로드 실패 시에도 최소 동작 보장 (네트워크 호출 전면 실패 방지)
    console.warn('⚠️ [tts-core] fetch-helpers 로드 실패 - 인라인 폴백 사용');
    window.fetchWithTimeout = async function(url, options = {}, timeoutMs = 10000) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            clearTimeout(timeoutId);
            return response;
        } catch (error) {
            clearTimeout(timeoutId);
            if (error.name === 'AbortError') throw new Error(`Request timeout after ${timeoutMs}ms`);
            throw error;
        }
    };
}

window.TTS.fetchWithTimeout = window.fetchWithTimeout;
window.TTS.constants = window.TTS_CONSTANTS;
window.TTS.registerModule('core', {
    log: window.ttsLog,
    fetchWithTimeout: window.fetchWithTimeout,
    loadVaultModule: window.TTS.loadVaultModule,
    constants: window.TTS_CONSTANTS
});
