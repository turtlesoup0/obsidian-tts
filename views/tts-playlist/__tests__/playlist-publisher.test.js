/**
 * tts-playlist v2: 재생목록 게시 모듈 테스트
 *
 *  - 게시 범위 = allPages(전체), obsIndex = obsPages(옵시디언 현재 목록) 에서의 번호, 없으면 -1
 *  - tags(명시 태그) 포함, serverCacheManager 결과로 text/cacheKey (캐시 키 일치)
 *  - 경로·mtime·옵시디언 목록·프로파일이 같으면 재게시 생략
 *  - 실패해도 throw 하지 않음, 동시 호출 직렬화
 *  - dv 없이 호출(구 노트) 시 obsPages 를 그대로 게시 (하위 호환)
 */
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
const { TextEncoder } = require('util');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'view.js'), 'utf8');

function page(i, { mtime = 1000, tags = ['#출제예상'], folder = '1_Project/정보 관리 기술사/1_신기술' } = {}) {
    return { file: { name: `토픽 ${i}`, folder, path: `${folder}/토픽 ${i}.md`, mtime: { valueOf: () => mtime + i }, etags: tags } };
}
function pages(n, opts) { return Array.from({ length: n }, (_, i) => page(i, opts)); }

function fakeDv(all) {
    return { pages: () => ({ sort: () => ({ array: () => all }) }) };
}

function load({ input, fetchImpl, mode } = {}) {
    const store = {};
    const win = {
        ttsLog: () => {},
        PRONUNCIATION_PROFILE_VERSION: 'ko-v1.3',
        TTS_CONSTANTS: { getEdgeServerUrl: () => 'http://edge:5051/' },
        ttsModeConfig: mode ? { features: { cache: mode } } : undefined,
        getTTSDeviceId: () => 'dev-1',
        serverCacheManager: {
            getNoteContent: (p) => `주제: ${p.file.name}.`,
            generateCacheKey: async (notePath, content) => `k-${notePath.length}-${content.length}`
        },
        fetchWithTimeout: jest.fn(fetchImpl || (async () => ({ ok: true, json: async () => ({ changed: true, schema: 2 }) })))
    };
    const ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    new Function('window', 'localStorage', 'crypto', 'TextEncoder', 'console', 'input', SRC)(
        win, ls, webcrypto, TextEncoder, { log() {}, warn() {}, error() {} }, input
    );
    return { win, store, pub: win.ttsPlaylistPublisher };
}
const body = (win, n = 0) => JSON.parse(win.fetchWithTimeout.mock.calls[n][1].body);

describe('tts-playlist v2 publisher', () => {
    it('전체 목록을 게시하고 obsIndex·tags 를 붙인다', async () => {
        const { win, pub } = load();
        const all = pages(4);
        const obs = [all[2], all[0]];               // 옵시디언 필터 목록 (순서 독립)
        const r = await pub.publish(all, obs);
        expect(r).toMatchObject({ published: true, count: 4 });
        const b = body(win);
        expect(b.items.map(i => i.obsIndex)).toEqual([1, -1, 0, -1]);
        expect(b.items[0]).toMatchObject({
            title: '토픽 0', tags: ['#출제예상'],
            text: '주제: 토픽 0.', cacheKey: `k-${all[0].file.path.length}-${'주제: 토픽 0.'.length}`
        });
        expect(b).toMatchObject({ voice: 'ko-KR-SunHiNeural', rate: 1, profileVersion: 'ko-v1.3', deviceId: 'dev-1', source: 'tts-note' });
        expect(win.fetchWithTimeout.mock.calls[0][0]).toBe('http://edge:5051/api/playlist');
    });

    it('tags 는 etags 우선, 없으면 tags, 30개 제한', async () => {
        const { win, pub } = load();
        const p = page(0);
        delete p.file.etags;
        p.file.tags = Array.from({ length: 40 }, (_, i) => `#t${i}`);
        await pub.publish([p], []);
        expect(body(win).items[0].tags).toHaveLength(30);
    });

    it('빈 전체 목록은 게시하지 않는다 / 로컬 모드도 생략', async () => {
        expect(await load().pub.publish([], [])).toEqual({ skipped: 'empty' });
        expect(await load({ mode: 'local' }).pub.publish(pages(1), [])).toEqual({ skipped: 'disabled' });
    });

    it('옵시디언 목록이 비어도(카테고리 미선택) 전체는 게시한다 — obsIndex 는 모두 -1', async () => {
        const { win, pub } = load();
        await pub.publish(pages(2), []);
        expect(body(win).items.map(i => i.obsIndex)).toEqual([-1, -1]);
    });

    it('변경 없으면 생략, mtime·옵시디언 목록·프로파일이 바뀌면 재게시', async () => {
        const { win, pub } = load();
        const all = pages(3);
        await pub.publish(all, [all[0]]);
        expect((await pub.publish(all, [all[0]])).skipped).toBe('unchanged');
        await pub.publish(pages(3, { mtime: 9000 }), [all[0]]);            // 노트 수정
        await pub.publish(pages(3, { mtime: 9000 }), [all[1]]);            // 옵시디언 필터 변경
        win.PRONUNCIATION_PROFILE_VERSION = 'ko-v1.4';
        await pub.publish(pages(3, { mtime: 9000 }), [all[1]]);
        expect(win.fetchWithTimeout).toHaveBeenCalledTimes(4);
    });

    it('force 면 변경 없어도 게시', async () => {
        const { win, pub } = load();
        await pub.publish(pages(1), []);
        await pub.publish(pages(1), [], { force: true });
        expect(win.fetchWithTimeout).toHaveBeenCalledTimes(2);
    });

    it('서버 실패 시 서명 저장 안 함 → 다음에 재시도, schedule 은 throw 안 함', async () => {
        let ok = false;
        const { win, pub } = load({ fetchImpl: async () => ({ ok, status: 502, json: async () => ({ schema: 2 }) }) });
        const prov = async () => ({ allPages: pages(2), obsPages: [] });
        expect((await pub.schedule(prov)).error).toMatch('HTTP 502');
        ok = true;
        expect((await pub.schedule(prov)).published).toBe(true);
        expect(win.fetchWithTimeout).toHaveBeenCalledTimes(2);
    });

    it('serverCacheManager 미로드면 오류를 돌려준다 (throw 안 함)', async () => {
        const { win, pub } = load();
        delete win.serverCacheManager;
        expect((await pub.schedule(async () => ({ allPages: pages(1), obsPages: [] }))).error).toMatch('serverCacheManager');
    });

    it('실행 중 추가 호출은 마지막 것만 1회 이어서 실행', async () => {
        let release;
        const gate = new Promise(r => { release = r; });
        const { win, pub } = load({ fetchImpl: async () => { await gate; return { ok: true, json: async () => ({ schema: 2 }) }; } });
        const first = pub.schedule(async () => ({ allPages: pages(1, { mtime: 1 }), obsPages: [] }));
        pub.schedule(async () => ({ allPages: pages(1, { mtime: 2 }), obsPages: [] }));
        pub.schedule(async () => ({ allPages: pages(1, { mtime: 3 }), obsPages: [] }));
        release();
        await first;
        await new Promise(r => setTimeout(r, 20));
        expect(win.fetchWithTimeout).toHaveBeenCalledTimes(2);
    });

    it('dv.view 진입점: dv 가 있으면 전체 목록, 없으면(구 노트) 옵시디언 목록을 게시', async () => {
        const all = pages(3);
        const a = load({ input: { pages: [all[1]], dv: fakeDv(all) } });
        await a.pub._running;
        expect(body(a.win).items.map(i => i.obsIndex)).toEqual([-1, 0, -1]);

        const b = load({ input: { pages: [all[1]] } });
        await b.pub._running;
        expect(body(b.win).items.map(i => i.title)).toEqual(['토픽 1']);
        expect(body(b.win).items[0].obsIndex).toBe(0);
    });

    it('구 서버(schema 없음)면 게시 완료로 기록하지 않아 다음에 다시 게시', async () => {
        const { win, pub } = load({ fetchImpl: async () => ({ ok: true, json: async () => ({ changed: true }) }) });
        await pub.publish(pages(1), []);
        await pub.publish(pages(1), []);
        expect(win.fetchWithTimeout).toHaveBeenCalledTimes(2);
    });

    it('Dataview DataArray 태그도 순수 문자열 배열로 직렬화한다 (서버 400 회귀)', async () => {
        const { win, pub } = load();
        // DataArray 흉내: Array.isArray 는 true, filter/slice 는 래퍼 객체를 돌려줌
        const values = ['#2026모의', '#출제예상'];
        const wrap = (vals) => new Proxy(vals, {
            get(target, prop) {
                if (prop === 'array') return () => [...target];
                if (prop === 'filter' || prop === 'slice') {
                    return (...a) => ({ values: Array.prototype[prop].apply(target, a), settings: { x: 1 }, length: target.length });
                }
                return Reflect.get(target, prop);
            }
        });
        const p = page(0);
        p.file.etags = wrap(values);
        await pub.publish([p], []);
        expect(body(win).items[0].tags).toEqual(['#2026모의', '#출제예상']);
    });
});
