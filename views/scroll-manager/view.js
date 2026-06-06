// ============================================
// scroll-manager: ServerScrollPositionManager (통합 노트용)
// 의존성: tts-core, ConfigResolver (TASK-006)
// input: { config } - AZURE_FUNCTION_URL 포함 CONFIG 객체
// ============================================

// 가드 패턴: 중복 로드 방지
if (!window.scrollPositionManager) {

    // ================================================================
    // 의존성 자체 로드 (2026-05-04, 재복원 2026-05-05): 통합노트가 단독으로
    // 열렸을 때 common/device-id.js 가 미로드인 회귀 방지.
    // ================================================================
    if (!window.getTTSDeviceId) {
        try {
            const _depFile = app.vault.getAbstractFileByPath('3_Resource/obsidian/views/common/device-id.js');
            if (_depFile) {
                const _depCode = await app.vault.read(_depFile);
                new Function(_depCode)();
            } else {
                console.warn('[scroll-manager] common/device-id.js 파일을 찾지 못함');
            }
        } catch (e) {
            console.warn('[scroll-manager] device-id 자체 로드 실패:', e.message);
        }
    }

    // R4: 역호환성 유지 - ConfigResolver 사용 시도
    // Azure 의존성 제거 (2026-04-24) — Cloudflare Tunnel(tts.tech-insight.org)로 이전
    // 주의: 키 이름은 호환성 위해 AZURE_FUNCTION_URL 유지 (값만 Edge 도메인으로 교체)
    const CONFIG = input?.config || {
        AZURE_FUNCTION_URL: window.TTS_CONSTANTS?.EDGE_SERVER_URL || 'https://tts.tech-insight.org'
    };

    // ============================================
    // ServerScrollPositionManager 클래스
    // ============================================
    class ServerScrollPositionManager {
        constructor(config) {
            // TASK-006: ConfigResolver 통합
            if (window.ConfigResolver) {
                this.apiEndpoint = window.ConfigResolver.resolveEndpoint('scroll');
            } else {
                // 역호환성: 기존 로직 유지
                this.apiEndpoint = config.AZURE_FUNCTION_URL + '/api/scroll-position';
            }
            this.deviceId = null;
            this.cache = null;
            this.cacheTime = null;
            this.cacheDuration = 60000; // 60초 캐시 (Azure 비용 절감)
        }

        init() {
            this.deviceId = this.getDeviceId();
            window.ttsLog('📱 Scroll Device ID:', this.deviceId);
        }

        getDeviceId() {
            // 공통 모듈 사용 (common/device-id.js) — 동일 디바이스에 통일된 ID
            // 폴백 (2026-05-04): 의존성 모듈 미로드 시에도 throw 없이 동작.
            if (typeof window.getTTSDeviceId === 'function') return window.getTTSDeviceId();
            try {
                let id = localStorage.getItem('ttsPlayer_deviceId');
                if (!id) {
                    id = `${navigator.platform || 'unknown'}-${Math.random().toString(36).slice(2, 10)}`;
                    localStorage.setItem('ttsPlayer_deviceId', id);
                }
                console.warn('[scroll-manager] getTTSDeviceId 부재 - 인라인 폴백 사용');
                return id;
            } catch (e) {
                console.warn('[scroll-manager] getDeviceId 폴백 실패:', e.message);
                return 'unknown-' + Math.random().toString(36).slice(2, 10);
            }
        }

        isCacheValid() {
            return this.cache && this.cacheTime && (Date.now() - this.cacheTime < this.cacheDuration);
        }

        async getPosition(forceRefresh = false) {
            if (!forceRefresh && this.isCacheValid()) return this.cache;

            // 로컬 모드에서는 서버 조회 스킵
            if (window.ttsModeConfig?.features?.positionSync === 'local') {
                window.ttsLog(`📱 로컬 모드 - 서버 스크롤 위치 조회 스킵`);
                return { savedNoteName: '', savedIndex: -1 };
            }

            try {
                const response = await window.fetchWithTimeout(this.apiEndpoint, {
                    method: 'GET',
                    headers: { 'Content-Type': 'application/json' }
                }, 10000);
                if (!response.ok) return { savedNoteName: '', savedIndex: -1 };
                const data = await response.json();
                this.cache = data;
                this.cacheTime = Date.now();
                return data;
            } catch (error) {
                console.error('Error getting scroll position:', error);
                return { savedNoteName: '', savedIndex: -1 };
            }
        }

        async savePosition(noteName, noteIndex) {
            try {
                const response = await window.fetchWithTimeout(this.apiEndpoint, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ savedNoteName: noteName, savedIndex: noteIndex, deviceId: this.deviceId })
                }, 10000);
                if (!response.ok) return false;
                const result = await response.json();
                this.cache = { savedNoteName: noteName, savedIndex: noteIndex, timestamp: result.timestamp };
                this.cacheTime = Date.now();
                return true;
            } catch (error) {
                console.error('Error saving scroll position:', error);
                return false;
            }
        }

        async syncPosition() {
            // 2026-05-04: 모바일 환경에서 어떤 단계가 throw 해도 통합노트 본문이
            // 끊기지 않도록 전체 try/catch.
            try {
                const serverData = await this.getPosition();
                const localData = this.getLocalPosition();
                if (serverData?.timestamp && serverData.timestamp > localData.timestamp) {
                    this.saveLocalPosition(
                        serverData.savedNoteName,
                        serverData.savedIndex,
                        serverData.timestamp
                    );
                    return {
                        noteName: serverData.savedNoteName || '',
                        noteIndex: (typeof serverData.savedIndex === 'number') ? serverData.savedIndex : -1
                    };
                }
                if (localData.timestamp > (serverData?.timestamp || 0) && localData.noteIndex >= 0) {
                    await this.savePosition(localData.noteName, localData.noteIndex);
                }
                return { noteName: localData.noteName, noteIndex: localData.noteIndex };
            } catch (e) {
                console.warn('[scroll-manager] syncPosition 실패 - localStorage 폴백:', e.message);
                const fallback = this.getLocalPosition();
                return { noteName: fallback.noteName, noteIndex: fallback.noteIndex };
            }
        }

        getLocalPosition() {
            // 모바일 옵시디언에서 localStorage 가 일시 차단될 수 있어 try/catch
            try {
                return {
                    noteName: localStorage.getItem('scroll_lastNoteName') || '',
                    noteIndex: parseInt(localStorage.getItem('scroll_lastNoteIndex') || '-1', 10),
                    timestamp: parseInt(localStorage.getItem('scroll_lastTimestamp') || '0', 10)
                };
            } catch (e) {
                console.warn('[scroll-manager] getLocalPosition 실패:', e.message);
                return { noteName: '', noteIndex: -1, timestamp: 0 };
            }
        }

        saveLocalPosition(noteName, noteIndex, timestamp) {
            // 2026-05-04: 모바일에서 noteIndex/timestamp 가 undefined 인 응답을 받을 때
            // `.toString()` throw → 통합노트 본문 전체 중단되는 회귀 방지.
            try {
                localStorage.setItem('scroll_lastNoteName', String(noteName ?? ''));
                localStorage.setItem('scroll_lastNoteIndex', String(noteIndex ?? -1));
                localStorage.setItem('scroll_lastTimestamp', String(timestamp ?? 0));
            } catch (e) {
                console.warn('[scroll-manager] saveLocalPosition 실패:', e.message);
            }
        }
    }

    // 싱글톤 초기화 — init 실패해도 본문 흐름이 끊기지 않도록 try/catch
    window.scrollPositionManager = new ServerScrollPositionManager(CONFIG);
    try {
        window.scrollPositionManager.init();
    } catch (e) {
        console.warn('[scroll-manager] init 실패 - 폴백 deviceId 로 진행:', e.message);
    }

    // 동적 엔드포인트 갱신 지원 (TASK-006)
    window.scrollPositionManager.refreshEndpoint = function() {
        if (window.ConfigResolver) {
            this.apiEndpoint = window.ConfigResolver.resolveEndpoint('scroll');
            window.ttsLog?.('🔄 Scroll Endpoint refreshed:', this.apiEndpoint);
        }
    };

    window.ttsLog('✅ Scroll Position Endpoint:', window.scrollPositionManager.apiEndpoint);

    // playbackPositionManager는 tts-position/view.js에서 동기 생성됨
    // 스텁 생성 제거: savePosition() 누락 문제 방지 (SPEC-POSITION-SYNC-001)
    if (window.playbackPositionManager) {
        window.ttsLog('✅ [scroll-manager] playbackPositionManager 확인됨 (tts-position에서 생성)');
    } else {
        window.ttsLog('⚠️ [scroll-manager] playbackPositionManager 없음 - tts-position 로드 순서 확인 필요');
    }

    window.ttsLog('✅ [scroll-manager] 모듈 로드 완료');
}
