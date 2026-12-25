// ============================================
// tts-position: playbackPositionManager
// 재생 위치 동기화 (동적 엔드포인트 설정 사용)
// 의존성: tts-core, tts-config
// ============================================

// fetchWithTimeout는 tts-core/common/fetch-helpers.js에서 로드됨
// 인라인 fallback 제거됨 (ST1 중복 통합)

// 동기 초기화: dv.view()가 async IIFE 완료를 기다리지 않는 문제 해결
// ConfigResolver는 Obsidian webview에서 로드 불가 (dead code 제거)
// Edge-First 아키텍처: 엔드포인트를 직접 계산하므로 ConfigResolver 불필요
if (!window.playbackPositionManager) {
    initializePlaybackPositionManager();
}
window.ttsLog?.('✅ [tts-position] 동기 초기화 완료');

// Initialization function (called after modules load)
function initializePlaybackPositionManager() {

    // ============================================
    // 동적 엔드포인트 계산 (Edge-First 아키텍처)
    // BUG-09 (2026-07-31): Edge URL 은 common/constants.js SSOT 만 참조.
    // BUG-06 (2026-07-31): Azure fallback 경로 제거.
    //   Azure 의존성은 2026-04-24 에 제거됐고 도메인도 만료 상태다. 그런데도
    //   fallback 게터가 남아 있어 Edge 실패 시마다 무의미한 2차 요청 + 10초 대기가
    //   추가됐다 (base 가 '' 면 '/api/playback-position' 상대경로 fetch).
    // ============================================
    const getPlaybackPositionEndpoint = function() {
        return window.TTS_CONSTANTS?.edgeUrl?.('playbackPosition')
            || 'http://100.107.208.106:5051/api/playback-position';
    };

    const POSITION_TIMEOUT_MS = window.TTS_CONSTANTS?.TIMEOUTS?.POSITION_MS ?? 5000;

    window.playbackPositionManager = {
        apiEndpoint: getPlaybackPositionEndpoint(),
        apiEndpointGetter: getPlaybackPositionEndpoint,
        deviceId: null,

        init() {
            this.deviceId = this.getDeviceId();
            window.ttsLog?.('📱 Device ID:', this.deviceId);
        },

        getDeviceId() {
            // 공통 모듈 사용 (common/device-id.js) — 인라인 fallback 포함
            if (typeof window.getTTSDeviceId === 'function') {
                return window.getTTSDeviceId();
            }
            // fallback: device-id.js 미로드 시 인라인 생성
            let deviceId = localStorage.getItem('ttsPlayer_deviceId');
            if (!deviceId) {
                const platform = navigator.platform || 'unknown';
                const random = Math.random().toString(36).substring(2, 10);
                deviceId = `${platform}-${random}`;
                localStorage.setItem('ttsPlayer_deviceId', deviceId);
            }
            return deviceId;
        },

        async getPosition() {
            // 로컬 모드에서는 서버 조회 스킵
            if (window.ttsModeConfig?.features?.positionSync === 'local') {
                const savedIndex = parseInt(localStorage.getItem('ttsPlayer_lastPlayedIndex') || '-1', 10);
                const savedTimestamp = parseInt(localStorage.getItem('ttsPlayer_lastPlayedTimestamp') || '0', 10);
                const savedTitle = localStorage.getItem('ttsPlayer_lastPlayedTitle') || '';
                window.ttsLog?.(`📱 로컬 모드 - localStorage 위치 반환: index=${savedIndex}`);
                return { lastPlayedIndex: savedIndex, timestamp: savedTimestamp, noteTitle: savedTitle };
            }

            const _saveToLocal = (data) => {
                if (data.notePath) localStorage.setItem('ttsPlayer_lastPlayedNotePath', data.notePath);
                if (data.noteTitle) localStorage.setItem('ttsPlayer_lastPlayedTitle', data.noteTitle);
            };

            // Edge-First: Edge 서버 단일 경로 (Azure fallback 제거 — BUG-06)
            try {
                const response = await window.fetchWithTimeout(this.apiEndpointGetter(), {
                    method: 'GET',
                    headers: { 'Content-Type': 'application/json' }
                }, POSITION_TIMEOUT_MS);

                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                const data = await response.json();
                _saveToLocal(data);
                window.ttsLog?.('✅ Edge 서버 위치 조회:', data);
                return data;
            } catch (error) {
                console.warn('⚠️ Edge 서버 위치 조회 실패:', error.message);
                return { lastPlayedIndex: -1, timestamp: 0 };
            }
        },

        async savePosition(lastPlayedIndex, notePath, noteTitle) {
            const payload = JSON.stringify({
                lastPlayedIndex, notePath, noteTitle, deviceId: this.deviceId
            });

            // Edge-First: Edge 서버 단일 경로 (Azure fallback 제거 — BUG-06)
            // position PUT 은 반드시 Edge 로 가야 SSE broadcast 가 작동한다.
            try {
                const endpoint = this.apiEndpointGetter();
                window.ttsLog?.(`📤 [savePosition] PUT → ${endpoint} (index=${lastPlayedIndex}, note="${noteTitle}")`);
                const response = await window.fetchWithTimeout(endpoint, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: payload
                }, POSITION_TIMEOUT_MS);

                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                await response.json();
                window.ttsLog?.(`✅ Edge 서버 위치 저장: index=${lastPlayedIndex}, note="${noteTitle}"`);
                return true;
            } catch (error) {
                console.warn('⚠️ [savePosition] Edge PUT 실패:', error.message);
                return false;
            }
        },

        async syncPosition(localIndex) {
            const serverData = await this.getPosition();
            const localTimestamp = parseInt(localStorage.getItem('ttsPlayer_lastPlayedTimestamp') || '0', 10);
            const now = Date.now();

            // R1: 동기화 상태 UI 업데이트
            this.updateSyncStatusUI('syncing');

            // R2: 타임스탬프 허용 오차 설정 (기본값: 5분)
            const TIMESTAMP_TOLERANCE_MS = 5 * 60 * 1000; // 5분
            const adjustedTimestamp = serverData.timestamp || 0;
            const timeDiff = adjustedTimestamp - now;

            // R2.1 & R2.2: 미래 타임스탬프 감지 및 현재 시간으로 조정
            if (adjustedTimestamp > 0 && timeDiff > TIMESTAMP_TOLERANCE_MS) {
                // R2.3: 타임스탬프 조정 로깅
                window.ttsLog?.(`⚠️ Server timestamp adjustment: ${adjustedTimestamp} (diff: ${Math.round(timeDiff / 1000)}s future) → ${now}`);

                // 조정된 타임스탬프 사용
                const adjustedData = {
                    ...serverData,
                    timestamp: now
                };

                localStorage.setItem('ttsPlayer_lastPlayedTimestamp', now.toString());
                this.updateSyncStatusUI('timestamp-adjusted', adjustedData);

                // 로컬 위치 우선 사용 (서버 시간 오정)
                window.ttsLog?.(`📱 Using local position due to server time error: index=${localIndex}`);
                return localIndex;
            }

            // 서버 데이터가 더 최신이면 서버 값 사용
            if (serverData.timestamp && serverData.timestamp > localTimestamp) {
                window.ttsLog?.(`🔄 Using server position (newer): index=${serverData.lastPlayedIndex}, device=${serverData.deviceId}`);

                localStorage.setItem('ttsPlayer_lastPlayedIndex', serverData.lastPlayedIndex.toString());
                localStorage.setItem('ttsPlayer_lastPlayedTimestamp', serverData.timestamp.toString());
                if (serverData.noteTitle) {
                    localStorage.setItem('ttsPlayer_lastPlayedTitle', serverData.noteTitle);
                }

                this.updateSyncStatusUI('server', serverData);
                return serverData.lastPlayedIndex;
            }

            // 로컬이 더 최신이면 서버에 업데이트
            window.ttsLog?.(`📱 Using local position (newer or equal): index=${localIndex}`);

            if (localTimestamp > (serverData.timestamp || 0) && localIndex >= 0) {
                window.ttsLog?.('🔄 Syncing local position to server...');
                const pages = window.ttsPlayer?.state?.pages;
                if (pages && pages[localIndex]) {
                    await this.savePosition(
                        localIndex,
                        pages[localIndex].file.path,
                        pages[localIndex].file.name
                    );
                }
                this.updateSyncStatusUI('uploaded');
            } else {
                this.updateSyncStatusUI('local');
            }

            return localIndex;
        },

        // R4: 동기화 상태 UI 업데이트 함수 (R2.4: 타임스탬프 조정 경고 포함)
        updateSyncStatusUI(status, serverData = null) {
            const syncStatusDiv = document.getElementById('sync-status-info');
            const syncStatusText = document.getElementById('sync-status-text');

            if (!syncStatusDiv || !syncStatusText) return;

            // 2026-08-20: 상태마다 줄 전체 배경색을 갈아끼우던 방식을 점 하나로 바꿨다.
            // 반투명 색 블록은 테마에 따라 대비가 무너졌고, 다섯 상태가 전부 같은 크기의
            // 색면이라 무엇이 문제 상황인지 구분되지 않았다.
            const statusConfig = {
                syncing: {
                    dot: 'tts-dot-busy',
                    text: '서버 동기화 중...'
                },
                server: {
                    dot: 'tts-dot-ok',
                    text: `서버에서 동기화됨 (${serverData?.deviceId || '알 수 없음'}에서 업데이트)`
                },
                uploaded: {
                    dot: 'tts-dot-ok',
                    text: '서버에 업로드됨'
                },
                local: {
                    dot: '',
                    text: '로컬 상태 사용'
                },
                'timestamp-adjusted': {
                    dot: 'tts-dot-error',
                    text: '서버 시간 오차 감지 → 현재 시간으로 조정됨'
                }
            };

            const config = statusConfig[status] || statusConfig.local;
            const dotEl = syncStatusDiv.querySelector('.tts-dot');
            if (dotEl) dotEl.className = `tts-dot ${config.dot}`.trim();
            syncStatusText.textContent = config.text;
        }
    };

    // 초기화
    window.playbackPositionManager.init();

    // R2: SSE 상태 변경 시 캐시된 엔드포인트 갱신
    document.addEventListener('sse-mode-changed', (event) => {
        const newEndpoint = window.playbackPositionManager.apiEndpointGetter();
        window.playbackPositionManager.apiEndpoint = newEndpoint;
        window.ttsLog?.(`🔄 [tts-position] SSE 모드 변경 감지 - 엔드포인트 갱신: ${newEndpoint}`);
    });

    // 동적 엔드포인트 로깅
    const currentEndpoint = window.playbackPositionManager.apiEndpointGetter();
    const modeConfig = window.ttsModeConfig?.features?.positionSync || 'unknown';
    // TTS 네임스페이스 등록
    if (window.TTS) {
        window.TTS.position = window.playbackPositionManager;
        window.TTS.registerModule('position', window.playbackPositionManager);
    }

    window.ttsLog?.('✅ [tts-position] 모듈 로드 완료');
    window.ttsLog?.('✅ Position Sync Mode:', modeConfig);
    window.ttsLog?.('✅ Playback Position Endpoint:', currentEndpoint);
}
