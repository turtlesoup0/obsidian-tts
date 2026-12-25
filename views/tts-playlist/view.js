// ============================================
// tts-playlist: 재생목록 서버 게시 (iOS 위젯 앱용) — v2
//
// v2 (2026-12-19)
//   - 게시 범위: 옵시디언의 현재 카테고리 필터와 무관하게 "정보 관리 기술사 전체(-#검색제외)".
//     앱이 옵시디언과 같은 기준(도메인·기출 회차·모의 연도·출제예상 등)으로 직접 필터링한다.
//   - 항목마다 tags(명시 태그) 와 obsIndex(옵시디언 현재 목록에서의 번호, 없으면 -1) 를 함께 올린다.
//     앱은 재생 위치를 obsIndex 로 저장해 옵시디언의 lastPlayedIndex 해석을 깨지 않는다.
//   - 노트(dv.view)뿐 아니라 tts-playlist-sync 플러그인(탭 없이 볼트 변경 감지)에서도 호출된다.
//
// 텍스트 정제(cleanTextForTTS)·캐시 키(generateCacheKey) 는 serverCacheManager 를 그대로 호출한다.
// 재생 흐름(tts-engine) 과 독립: 렌더를 막지 않도록 백그라운드로 실행, 실패해도 경고만 남긴다.
//
// 사용 (TTS 노트, tts-ui 로딩 뒤):
//   await dv.view("3_Resource/obsidian/views/tts-playlist", { pages, dv });
// ============================================

if (!window.ttsPlaylistPublisher || window.ttsPlaylistPublisher.VERSION !== 2) {
    window.ttsPlaylistPublisher = {
        VERSION: 2,
        ROOT: '1_Project/정보 관리 기술사',
        // tts-engine synthesize 와 동일 값 (앱 합성 시 사용)
        VOICE: 'ko-KR-SunHiNeural',
        RATE: 1.0,
        SIG_KEY: 'ttsPlaylist_lastPublished_v2',
        REPUBLISH_MS: 24 * 60 * 60 * 1000,  // 같은 목록이어도 하루 1회 재게시 (서버 데이터 유실 대비)
        PUT_TIMEOUT_MS: 60000,
        YIELD_EVERY: 50,                     // N개마다 이벤트 루프 양보 (iOS 렌더 끊김 방지)

        _running: null,
        _pending: null,

        isEnabled() {
            if (window.ttsModeConfig?.features?.cache === 'local') return false;
            try {
                if (localStorage.getItem('ttsPlaylist_disabled') === 'true') return false;
            } catch (_) { /* localStorage 불가 환경 */ }
            return true;
        },

        endpoint() {
            const base = window.TTS_CONSTANTS?.getEdgeServerUrl?.() || 'http://100.107.208.106:5051';
            return base.replace(/\/$/, '') + '/api/playlist';
        },

        async sha(text) {
            const data = new TextEncoder().encode(text);
            const buf = await crypto.subtle.digest('SHA-256', data);
            return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
        },

        /** 게시 대상 전체 페이지 (노트와 같은 정렬: 폴더 → 이름) */
        allPages(dv) {
            const res = dv.pages(`"${this.ROOT}" and -#검색제외`);
            return res.sort(b => [b.file.folder, b.file.name], 'asc').array();
        },

        /** 명시 태그 (#135관 등). etags 가 없으면 tags 로 폴백 */
        tagsOf(page) {
            const raw = page.file?.etags ?? page.file?.tags ?? [];
            // Dataview DataArray 는 Array.isArray 가 true 여도 filter/slice 결과가 DataArray 로 남아
            // JSON 으로 {values, settings, …} 객체가 직렬화된다 → 반드시 순수 배열로 변환.
            const arr = typeof raw?.array === 'function' ? raw.array() : Array.from(raw);
            return Array.from(arr).filter(t => typeof t === 'string').slice(0, 30);
        },

        /** pages → items. serverCacheManager 의 정제/키 로직을 그대로 사용 */
        async buildItems(pages, obsIndexByPath) {
            const mgr = window.serverCacheManager;
            if (!mgr?.getNoteContent || !mgr?.generateCacheKey) {
                throw new Error('serverCacheManager 미로드 (tts-cache 먼저 로드 필요)');
            }
            const items = [];
            for (let i = 0; i < pages.length; i++) {
                const page = pages[i];
                const text = mgr.getNoteContent(page);
                const cacheKey = await mgr.generateCacheKey(page.file.path, text);
                const obsIndex = obsIndexByPath.has(page.file.path) ? obsIndexByPath.get(page.file.path) : -1;
                items.push({
                    title: page.file.name, notePath: page.file.path, cacheKey, text,
                    tags: this.tagsOf(page), obsIndex
                });
                if ((i + 1) % this.YIELD_EVERY === 0) {
                    await new Promise(r => setTimeout(r, 0));
                }
            }
            return items;
        },

        _readLast() {
            try { return JSON.parse(localStorage.getItem(this.SIG_KEY) || 'null'); } catch (_) { return null; }
        },

        _writeLast(quickSig) {
            try { localStorage.setItem(this.SIG_KEY, JSON.stringify({ quickSig, at: Date.now() })); } catch (_) { /* 무시 */ }
        },

        /**
         * @param {object[]} allPages  게시할 전체 페이지 (정렬됨)
         * @param {object[]} obsPages  옵시디언 현재 필터 목록 (obsIndex 계산용, 정렬됨)
         */
        async publish(allPages, obsPages, { force = false, source = 'tts-note' } = {}) {
            if (!this.isEnabled()) return { skipped: 'disabled' };
            if (!Array.isArray(allPages) || allPages.length === 0) return { skipped: 'empty' };
            const obs = Array.isArray(obsPages) ? obsPages : [];

            // 1차 경량 비교: 경로·수정시각·옵시디언 목록 순서·발음 프로파일 → 변경 없으면 정제/해시 비용 0
            const quickSig = await this.sha(JSON.stringify([
                window.PRONUNCIATION_PROFILE_VERSION || null,
                allPages.map(p => [p.file.path, p.file.mtime ? +p.file.mtime : 0]),
                obs.map(p => p.file.path)
            ]));
            const last = this._readLast();
            if (!force && last && last.quickSig === quickSig && Date.now() - last.at < this.REPUBLISH_MS) {
                window.ttsLog?.(`📋 [tts-playlist] 변경 없음 — 게시 생략 (${allPages.length}개)`);
                return { skipped: 'unchanged', count: allPages.length };
            }

            const obsIndexByPath = new Map(obs.map((p, i) => [p.file.path, i]));
            const items = await this.buildItems(allPages, obsIndexByPath);

            const body = JSON.stringify({
                items,
                voice: this.VOICE,
                rate: this.RATE,
                profileVersion: window.PRONUNCIATION_PROFILE_VERSION || null,
                deviceId: window.getTTSDeviceId?.() || null,
                source
            });
            const fetcher = window.fetchWithTimeout || ((u, o) => fetch(u, o));
            const res = await fetcher(this.endpoint(), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body
            }, this.PUT_TIMEOUT_MS);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json().catch(() => ({}));
            // 서버가 tags/obsIndex 를 지원(schema 2)할 때만 '게시 완료' 로 기록.
            // 구 서버는 두 필드를 버리므로, 서버 업그레이드 뒤 다음 트리거에서 다시 게시되게 둔다.
            if ((json.schema || 0) >= 2) {
                this._writeLast(quickSig);
            } else {
                console.warn('⚠️ [tts-playlist] 서버가 tags/obsIndex 미지원(schema<2) — 다음 트리거에 재게시');
            }
            window.ttsLog?.(`📤 [tts-playlist] 게시 완료: ${items.length}개 (옵시디언 목록 ${obs.length}), changed=${json.changed}`);
            return { published: true, count: items.length, changed: json.changed };
        },

        /**
         * 백그라운드 게시 예약. 실행 중이면 마지막 요청만 이어서 1회 더 실행 (중복 PUT 방지).
         * pagesProvider: () => Promise<{ allPages, obsPages }> — 실행 시점에 조회 (인덱스 최신 반영)
         */
        schedule(pagesProvider, opts) {
            if (this._running) {
                this._pending = { pagesProvider, opts };
                return this._running;
            }
            this._running = (async () => {
                try {
                    const { allPages, obsPages } = await pagesProvider();
                    return await this.publish(allPages, obsPages, opts);
                } catch (e) {
                    console.warn('⚠️ [tts-playlist] 게시 실패 (재생에는 영향 없음):', e.message);
                    return { error: e.message };
                } finally {
                    this._running = null;
                    const next = this._pending;
                    this._pending = null;
                    if (next) this.schedule(next.pagesProvider, next.opts);
                }
            })();
            return this._running;
        }
    };
}

// dv.view 진입점 (TTS 노트): 렌더를 막지 않도록 기다리지 않는다
if (typeof input !== 'undefined' && input?.pages) {
    const _dv = input.dv;
    const _obs = input.pages;
    window.ttsPlaylistPublisher.schedule(async () => ({
        allPages: _dv ? window.ttsPlaylistPublisher.allPages(_dv) : _obs,
        obsPages: _obs
    }), { source: 'tts-note' });
}
