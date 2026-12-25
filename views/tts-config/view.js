// ============================================
// tts-config: 설정 로딩 + 시크릿 + 엔드포인트
// 의존성: tts-core (window.TTS_CONSTANTS, window.fetchWithTimeout)
// ============================================

// ============================================
// 기본 설정 (설정 파일이 없거나 일부 키만 있을 때의 베이스)
// Edge 서버 주소는 common/constants.js SSOT 에서 유도 (BUG-09)
// ============================================
const EDGE_BASE = window.TTS_CONSTANTS?.getEdgeServerUrl?.() || 'http://100.107.208.106:5051';

const DEFAULT_CONFIG = {
    operationMode: 'hybrid',
    // Azure 의존성 제거 (2026-04-24) — 레거시 참조가 빈 값을 보고 스킵하도록 유지
    azureFunctionUrl: '',
    edgeServerUrl: EDGE_BASE,
    localEdgeTtsUrl: EDGE_BASE + '/api/tts',
    ttsEndpoint: '/api/tts-stream',
    cacheEndpoint: '/api/cache',
    playbackPositionEndpoint: '/api/playback-position',
    scrollPositionEndpoint: '/api/scroll-position',
    azureFreeApiKey: '',
    azurePaidApiKey: '',
    usePaidApi: false,
    defaultVoice: 'ko-KR-SunHiNeural',
    defaultRate: 1.0,
    enableOfflineCache: true,
    cacheTtlDays: 30,
    debugMode: false
};

// ============================================
// BUG-04 (2026-07-31): 설정 파일을 *동기 흐름보다 먼저* 읽는다.
//
// 이전 구조: 비동기 IIFE 가 설정 파일의 dataviewjs 를 new Function 으로 실행 →
//   window.ObsidianTTSConfig 를 *새 객체로 교체*. 그런데 아래 파생 계산은 이미
//   기본 객체를 캡처한 뒤라 voice/rate/endpoint/cacheTtl 등이 전혀 반영되지 않았고
//   (edgeServerUrl 만 수동 전파), `if (!window.ObsidianTTSConfig)` 분기도 죽어 있었다.
//
// SMELL-07: 설정 파일은 이제 JSON 데이터다. 코드 실행이 없으니 우회 가능한
//   블랙리스트 정규식 "보안 검증" 도 제거했다.
// ============================================
async function loadConfigFromFile() {
    const CONFIG_PATH = '3_Resource/obsidian/views/obsidian-tts-config.md';
    try {
        const configFile = app.vault.getAbstractFileByPath(CONFIG_PATH);
        if (!configFile) {
            window.ttsLog?.('⚠️ obsidian-tts-config.md 없음 - 기본 설정 사용');
            return null;
        }

        const content = await app.vault.read(configFile);
        const codeMatch = content.match(/```json\s*\n([\s\S]*?)```/);
        if (!codeMatch) {
            console.warn('⚠️ [tts-config] 설정 파일에 ```json 블록이 없습니다 - 기본 설정 사용');
            return null;
        }

        const parsed = JSON.parse(codeMatch[1]);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            console.warn('⚠️ [tts-config] 설정 JSON 이 객체가 아닙니다 - 기본 설정 사용');
            return null;
        }
        return parsed;
    } catch (error) {
        console.error('❌ [tts-config] 설정 파일 로드 실패 (기본 설정 사용):', error.message);
        return null;
    }
}

const fileConfig = await loadConfigFromFile();

// 기본값 위에 파일 설정을 merge (교체 아님 — 파일에 없는 키는 기본값 유지)
// window.ObsidianTTSConfig 는 *동일 객체 참조를 유지* 해야 한다.
// 다른 모듈들이 이 객체를 직접 붙잡고 있기 때문 (교체 시 stale 참조 발생).
if (!window.ObsidianTTSConfig) {
    window.ObsidianTTSConfig = { ...DEFAULT_CONFIG };
} else {
    Object.assign(window.ObsidianTTSConfig, DEFAULT_CONFIG);
}
if (fileConfig) {
    Object.assign(window.ObsidianTTSConfig, fileConfig);
    window.ttsLog?.('✅ obsidian-tts-config.md 에서 설정을 로드했습니다 (merge)');
} else {
    window.ttsLog?.('⚠️ 설정 파일 미적용 - 기본 설정을 사용합니다');
}

const config = window.ObsidianTTSConfig;

// operationMode 유효성 검사 (이전엔 설정 파일 안에서만 하던 검증)
if (!['local', 'server', 'hybrid'].includes(config.operationMode)) {
    console.warn(`⚠️ [tts-config] 잘못된 operationMode: "${config.operationMode}" → "hybrid" 로 대체`);
    config.operationMode = 'hybrid';
}

// ============================================
// 민감정보 로드 (config → localStorage 폴백)
// ============================================
const secrets = {
    functionUrl: config.azureFunctionUrl || localStorage.getItem('tts_azureFunctionUrl') || '',
    freeKey: config.azureFreeApiKey || '',
    paidKey: config.azurePaidApiKey || '',
    localEdgeTtsUrl: localStorage.getItem('tts_localEdgeTtsUrl') || ''
};

if (secrets.functionUrl) {
    config.azureFunctionUrl = secrets.functionUrl;
}

// ============================================
// API 키 설정 (무료 F0 / 유료 S0)
// ============================================
if (!window.apiKeyConfig) {
    window.apiKeyConfig = {
        freeKey: secrets.freeKey,
        paidKey: secrets.paidKey,
        usePaidApi: config.usePaidApi || false
    };
}

// localStorage에서 API 키 선택 복원
const savedApiMode = localStorage.getItem('ttsPlayer_usePaidApi');
if (savedApiMode !== null) {
    window.apiKeyConfig.usePaidApi = (savedApiMode === 'true');
}

// ============================================
// TTS 동작 모드 정의 — 이 파일이 유일한 정의처
// BUG-12 (2026-07-31): usageTracking 키 추가.
//   tts-usage.js 가 features.usageTracking === 'local' 로 사용량 조회를 스킵하려 했는데
//   여기 정의에 그 키가 아예 없어 조건이 항상 false → 상대 URL fetch 시도 후 실패했다.
//   (설정 파일 쪽 모드 정의에는 있었지만, 비동기 실행이라 캡처 시점엔 반영 안 됨)
// ============================================
window.TTS_OPERATION_MODES = {
    local: {
        name: '로컬 모드',
        features: {
            tts: 'local',
            cache: 'local',
            positionSync: 'local',   // localStorage only
            usageTracking: 'local'   // 로컬 카운터
        }
    },
    server: {
        name: '서버 모드',
        features: {
            tts: 'azure',
            cache: 'azure',
            positionSync: 'azure',
            usageTracking: 'azure'
        }
    },
    hybrid: {
        name: '하이브리드 모드',
        features: {
            tts: 'local',
            cache: 'hybrid',
            // Azure 의존성 제거 (2026-04-24) — 조회는 로컬, 저장(PUT)은 Edge →
            // Edge 가 SSE 로 브로드캐스트하므로 다기기 동기화는 SSE 가 담당한다.
            positionSync: 'local',
            usageTracking: 'local'   // 로컬 카운터
        }
    }
};

// ============================================
// TTS 동작 모드 전역 설정
// ============================================
window.ttsOperationMode = config.operationMode || 'hybrid';
window.ttsModeConfig = window.TTS_OPERATION_MODES[window.ttsOperationMode] || window.TTS_OPERATION_MODES.hybrid;

window.ttsLog('🎯 TTS 동작 모드:', window.ttsModeConfig.name);
window.ttsLog('📋 TTS:', window.ttsModeConfig.features.tts);
window.ttsLog('💾 캐시:', window.ttsModeConfig.features.cache);
window.ttsLog('📍 위치 동기화:', window.ttsModeConfig.features.positionSync);
window.ttsLog('📊 사용량 추적:', window.ttsModeConfig.features.usageTracking);

// ============================================
// TTS 엔드포인트 설정 (모드 기반)
// 2026-05-04: 로컬 Edge TTS 는 Tailscale 직결 사용.
//   Cloudflare Tunnel 은 응답 100s 제한이 있어 CosyVoice 등 긴 추론에서 524 회귀.
// ============================================
const LOCAL_EDGE_TTS_DEFAULT = EDGE_BASE + '/api/tts';
const AZURE_FUNCTION_DEFAULT = '';  // Azure 의존성 제거 (2026-04-24) — 레거시 참조 유지용 빈 값

// config 값이 1순위 (2026-05-04 수정: 이전엔 lookup 체인에서 config 가 누락돼 항상 DEFAULT)
const localEdgeTtsUrl = config.localEdgeTtsUrl
    || secrets.localEdgeTtsUrl
    || localStorage.getItem('tts_localEdgeTtsUrl')
    || LOCAL_EDGE_TTS_DEFAULT;
const azureFunctionUrl = config.azureFunctionUrl
    || localStorage.getItem('tts_azureFunctionUrl')
    || AZURE_FUNCTION_DEFAULT;

// BUG-09: edgeServerUrl 을 ttsEndpointConfig 생성 시점에 *반드시* 포함시킨다.
// 이전엔 이 필드가 아예 없었고 설정 파일 비동기 로드 후에만 주입됐다 →
// 즉시 init() 하는 sse-sync 가 이 값을 못 보고 자체 폴백을 쓰던 원인.
const edgeServerUrl = String(config.edgeServerUrl || EDGE_BASE).replace(/\/$/, '');

// useLocalEdgeTts 는 매번 모드 기반으로 강제 재계산 (옛 localStorage 오버라이드 무시)
const _modeUseLocal = (window.ttsModeConfig.features.tts === 'local');
if (!window.ttsEndpointConfig) {
    window.ttsEndpointConfig = {
        edgeServerUrl,
        azureFunctionUrl,
        localEdgeTtsUrl,
        useLocalEdgeTts: _modeUseLocal
    };
} else {
    window.ttsEndpointConfig.edgeServerUrl = edgeServerUrl;
    if (localEdgeTtsUrl) window.ttsEndpointConfig.localEdgeTtsUrl = localEdgeTtsUrl;
    window.ttsEndpointConfig.azureFunctionUrl = azureFunctionUrl;
    window.ttsEndpointConfig.useLocalEdgeTts = _modeUseLocal;
}

window.ttsLog('🔧 TTS Endpoint Config:', {
    edgeServerUrl: window.ttsEndpointConfig.edgeServerUrl,
    localEdgeTtsUrl: window.ttsEndpointConfig.localEdgeTtsUrl || '(없음)',
    azureFunctionUrl: window.ttsEndpointConfig.azureFunctionUrl || '(없음)',
    source: fileConfig ? 'obsidian-tts-config.md' : 'default'
});

// ============================================
// 실제 사용할 TTS 엔드포인트 계산
// ============================================
window.getActiveTtsEndpoint = function() {
    return window.ttsEndpointConfig.useLocalEdgeTts && window.ttsEndpointConfig.localEdgeTtsUrl
        ? window.ttsEndpointConfig.localEdgeTtsUrl
        : window.ttsEndpointConfig.azureFunctionUrl + (config.ttsEndpoint || '/api/tts-stream');
};

window.getActiveBaseUrl = function() {
    if (window.ttsEndpointConfig.useLocalEdgeTts && window.ttsEndpointConfig.localEdgeTtsUrl) {
        return window.ttsEndpointConfig.localEdgeTtsUrl.replace(/\/api\/.*$/, '');
    }
    // Azure 의존성 제거 (2026-04-24) — Edge 서버 base 사용
    return window.ttsEndpointConfig.edgeServerUrl || EDGE_BASE;
};

// 전역 상수
window.ACTIVE_TTS_ENDPOINT = window.getActiveTtsEndpoint();
window.ACTIVE_BASE_URL = window.getActiveBaseUrl();

// ============================================
// 발음 프로파일 버전 (백엔드에서 동적 로드)
//
// BUG-13 (2026-07-31): 버전 확정 전에 재생이 시작되면 캐시 키가 폴백 버전으로
// 생성되고, 동기화 후 같은 노트의 키가 달라져 중복 캐시/미스가 발생했다.
// → 완료 Promise 를 노출해 generateCacheKey 가 await 할 수 있게 한다.
// ============================================
const PROFILE_VERSION_FALLBACK = 'ko-v1.2';
if (window.PRONUNCIATION_PROFILE_VERSION === undefined) window.PRONUNCIATION_PROFILE_VERSION = null;

// 재렌더링마다 /api/version 을 다시 때리지 않도록 1회만 수행
window._ttsProfileVersionReady = window._ttsProfileVersionReady || (async function syncVersionWithBackend() {
    try {
        const baseUrl = window.getActiveBaseUrl?.();
        if (!baseUrl) {
            window.PRONUNCIATION_PROFILE_VERSION = PROFILE_VERSION_FALLBACK;
            window.ttsLog?.('⚠️ baseUrl 없음, 기본 발음 프로파일 사용');
            return window.PRONUNCIATION_PROFILE_VERSION;
        }

        const versionUrl = baseUrl + (window.TTS_CONSTANTS?.PATHS?.version ?? '/api/version');
        const response = await window.fetchWithTimeout(versionUrl, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' }
        }, window.TTS_CONSTANTS?.TIMEOUTS?.VERSION_FETCH_MS ?? 10000);

        if (!response.ok) throw new Error(`Version API failed: ${response.status}`);

        const versionData = await response.json();
        window.PRONUNCIATION_PROFILE_VERSION = versionData.pronunciationProfileVersion || PROFILE_VERSION_FALLBACK;
        window.ttsLog(`✅ 백엔드 버전 동기화 완료: ${window.PRONUNCIATION_PROFILE_VERSION}`);

        if (versionData.deprecatedVersions?.includes(window.PRONUNCIATION_PROFILE_VERSION)) {
            console.warn('⚠️ 이전 버전을 사용 중입니다. 캐시가 무효화될 수 있습니다.');
        }
    } catch (error) {
        console.warn('⚠️ 백엔드 버전 조회 실패. 기본값 사용:', error.message);
        window.PRONUNCIATION_PROFILE_VERSION = PROFILE_VERSION_FALLBACK;
    }
    return window.PRONUNCIATION_PROFILE_VERSION;
})();

// config 객체를 전역으로 노출 (다른 모듈에서 참조)
window.ttsConfig = config;

// TTS 네임스페이스 등록 (기존 window.ttsConfig 등 alias 유지)
if (window.TTS) {
    window.TTS.config = config;
    window.TTS.endpoint = window.ttsEndpointConfig;
    window.TTS.apiKey = window.apiKeyConfig;
    window.TTS.mode = window.ttsModeConfig;
    window.TTS.getActiveTtsEndpoint = window.getActiveTtsEndpoint;
    window.TTS.getActiveBaseUrl = window.getActiveBaseUrl;
    window.TTS.registerModule('config', {
        config, endpoint: window.ttsEndpointConfig, apiKey: window.apiKeyConfig
    });
}

window.ttsLog('✅ [tts-config] 모듈 로드 완료:', {
    endpoint: window.ACTIVE_TTS_ENDPOINT,
    useLocalEdgeTts: window.ttsEndpointConfig.useLocalEdgeTts,
    usingPaidApi: window.apiKeyConfig.usePaidApi
});
