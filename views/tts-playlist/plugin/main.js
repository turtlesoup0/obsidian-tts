'use strict';
// ============================================
// TTS Playlist Sync — 볼트 변경 감지 → TTS 재생목록 자동 게시
//
// TTS 노트(dv.view)가 쓰는 모듈(tts-core / tts-config / tts-text / tts-cache / tts-playlist,
// note-bootstrap / category-filter)을 그대로 불러와 같은 계산으로 게시한다.
// → 텍스트 정제·캐시 키·정렬·카테고리 필터가 노트와 100% 동일. 로직은 vault 의 views 한 곳에만 있다.
//
// 트리거: 시작 20초 후 / Dataview 인덱스 준비 / 정보 관리 기술사 .md 변경·삭제·이름변경 (30초 디바운스)
// 같은 내용이면 게시 모듈의 서명 비교로 PUT 을 생략한다.
// 명령: "TTS Playlist Sync: 재생목록 지금 게시 (강제)"
// ============================================
const { Plugin, Notice } = require('obsidian');

const ROOT = '1_Project/정보 관리 기술사';
const VIEWS = '3_Resource/obsidian/views';
const DEBOUNCE_MS = 30 * 1000;
const STARTUP_DELAY_MS = 20 * 1000;
const RETRY_MS = 60 * 1000;
const VIEW_ORDER = ['tts-core', 'tts-config', 'tts-text', 'tts-cache', 'tts-playlist'];

module.exports = class TTSPlaylistSync extends Plugin {
    async onload() {
        this.timer = null;
        this.running = false;

        const relevant = (path) => typeof path === 'string' && path.startsWith(ROOT + '/') && path.endsWith('.md');

        this.app.workspace.onLayoutReady(() => this.schedule(STARTUP_DELAY_MS, 'startup'));
        this.registerEvent(this.app.metadataCache.on('dataview:index-ready', () => this.schedule(5000, 'index-ready')));
        this.registerEvent(this.app.metadataCache.on('changed', (file) => {
            if (relevant(file?.path)) this.schedule(DEBOUNCE_MS, 'changed');
        }));
        this.registerEvent(this.app.vault.on('delete', (file) => {
            if (relevant(file?.path)) this.schedule(DEBOUNCE_MS, 'delete');
        }));
        this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
            if (relevant(file?.path) || relevant(oldPath)) this.schedule(DEBOUNCE_MS, 'rename');
        }));

        this.addCommand({
            id: 'publish-now',
            name: '재생목록 지금 게시 (강제)',
            callback: () => this.run({ force: true, notify: true, reason: 'command' })
        });
    }

    onunload() {
        clearTimeout(this.timer);
    }

    schedule(ms, reason) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.run({ reason }), ms);
    }

    async loadPlain(path) {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file) throw new Error(`모듈 없음: ${path}`);
        new Function(await this.app.vault.read(file))();
    }

    async loadView(name) {
        const path = `${VIEWS}/${name}/view.js`;
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file) throw new Error(`모듈 없음: ${path}`);
        const code = await this.app.vault.read(file);
        // dv.view 와 같은 형태(async, dv·input 인자)로 실행. 이 모듈들은 dv 를 쓰지 않는다.
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        await new AsyncFunction('dv', 'input', code)(null, {});
    }

    async ensureModules() {
        const ready = () => window.serverCacheManager?.generateCacheKey
            && window.cleanTextForTTS
            && window.ttsPlaylistPublisher?.VERSION === 2;
        if (!window.TTSNoteBootstrap) await this.loadPlain(`${VIEWS}/common/note-bootstrap.js`);
        if (ready()) return;
        for (const name of VIEW_ORDER) await this.loadView(name);
        if (!ready()) throw new Error('TTS 모듈 초기화 실패 (serverCacheManager/cleanTextForTTS/게시 모듈 v2)');
    }

    async run({ force = false, notify = false, reason = '' } = {}) {
        if (this.running) {
            this.schedule(DEBOUNCE_MS, 'busy');
            return;
        }
        this.running = true;
        try {
            const dvPlugin = this.app.plugins?.plugins?.dataview;
            const dv = dvPlugin?.api;
            if (!dv) {
                this.schedule(RETRY_MS, 'no-dataview');
                return;
            }
            if (dvPlugin.index && dvPlugin.index.initialized === false) {
                this.schedule(RETRY_MS / 4, 'indexing');
                return;
            }

            await this.ensureModules();
            const pub = window.ttsPlaylistPublisher;
            const bootstrap = window.TTSNoteBootstrap;

            const result = await pub.schedule(async () => {
                let obsPages = [];
                if (bootstrap) {
                    await bootstrap.ensureCategoryFilter();
                    const query = bootstrap.buildQuery(ROOT);
                    const res = await bootstrap.queryPages(dv, query);
                    obsPages = res ? res.sort(b => [b.file.folder, b.file.name], 'asc').array() : [];
                }
                return { allPages: pub.allPages(dv), obsPages };
            }, { force, source: 'obsidian-plugin' });

            console.log(`[tts-playlist-sync] ${reason}:`, result);
            if (notify) {
                new Notice(result?.error
                    ? `TTS 재생목록 게시 실패: ${result.error}`
                    : `TTS 재생목록 ${result?.published ? '게시' : '확인'} 완료 (${result?.count ?? 0}개)`);
            }
        } catch (e) {
            console.warn('[tts-playlist-sync] 실패:', e);
            if (notify) new Notice(`TTS 재생목록 게시 실패: ${e.message}`);
        } finally {
            this.running = false;
        }
    }
};
