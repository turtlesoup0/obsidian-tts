/**
 * Regression test: floating TTS widget ownership in integrated-ui/view.js
 *
 * ── History ──────────────────────────────────────────────────────────────
 * Original bug (2026-06): the fixed TTS control buttons intermittently vanished
 * in the integrated note and only reappeared after opening a TTS note and
 * returning. Root cause at the time: initUI() unconditionally swept ALL button
 * containers from document.body at its very start, and only THEN checked table
 * readiness (`if (!table) return;`). A re-entry that bailed early wiped the
 * visible buttons without recreating them.
 *
 * The original fix was an ORDERING constraint (sweep must come after the guard).
 * This test used to assert that ordering.
 *
 * ── Superseded by BUG-17 (2026-07-31) ────────────────────────────────────
 * The widget is no longer created by initUI at all. It lives in
 * `common/floating-tts-controls.js` as a global singleton created once,
 * independent of the table and of rows.length. That removes the whole class of
 * "swept and not recreated" regressions — there is nothing to sweep, because
 * initUI never rebuilds the widget.
 *
 * So the invariant this file guards has changed:
 *   OLD: "sweep must run after the table-readiness guard"
 *   NEW: "initUI must not create or destroy singleton-owned widget DOM at all"
 *
 * Run with: npx jest views/integrated-ui/__tests__/view.button-sweep-ordering.test.js
 */

const fs = require('fs');
const path = require('path');

const SRC_PATH = path.join(__dirname, '..', 'view.js');
const src = fs.readFileSync(SRC_PATH, 'utf8');

// 싱글톤이 소유하는 위젯 DOM 의 클래스들
const SINGLETON_OWNED = [
    'integrated-ui-buttons-container',
    'in-right-group',
    'in-playback-controls',
    'in-tts-toggle-container',
    'in-action-btn'
];

describe('integrated-ui: 위젯 소유권은 FloatingTTSControls 싱글톤에 있다 (BUG-17)', () => {

    it('initUI 는 싱글톤 소유 위젯 요소를 제거하지 않는다', () => {
        // `document.querySelectorAll('<selector>').forEach(... remove())` 형태로
        // 싱글톤 소유 클래스를 지우는 코드가 남아 있으면 위젯이 파괴된다.
        const removalCalls = src.match(/querySelectorAll\((['"`])([^'"`]+)\1\)[\s\S]{0,120}?remove\(\)/g) || [];

        const offenders = removalCalls.filter(call =>
            SINGLETON_OWNED.some(cls => call.includes(cls))
        );

        expect(offenders).toEqual([]);
    });

    it('initUI 는 위젯 컨테이너를 직접 생성하지 않는다', () => {
        expect(src).not.toMatch(/className\s*=\s*'integrated-ui-buttons-container'/);
        expect(src).not.toMatch(/document\.body\.appendChild\(buttonContainer\)/);
    });

    it('재생 컨트롤 버튼(⏮ ▶ ⏭)을 직접 만들지 않는다 — 싱글톤 소유', () => {
        expect(src).not.toContain("'in-playback-prev'");
        expect(src).not.toContain("'in-playback-next'");
        expect(src).not.toContain("makePlaybackBtn");
    });

    it('위젯은 initUI 밖(테이블 가드보다 앞)에서 ensure/mount 된다', () => {
        const ensureIdx = src.indexOf('FloatingTTSControls?.ensure(');
        const initUIIdx = src.indexOf('const initUI = () => {');

        expect(ensureIdx).toBeGreaterThan(-1);
        expect(initUIIdx).toBeGreaterThan(-1);
        // rows > 0 에 종속되지 않도록 initUI 정의보다 먼저 실행되어야 한다
        expect(ensureIdx).toBeLessThan(initUIIdx);
    });

    it('teardown 은 위젯을 제거하지 않고 표시 판정만 갱신한다', () => {
        const teardownIdx = src.indexOf('const cleanupObserver = new MutationObserver');
        expect(teardownIdx).toBeGreaterThan(-1);
        const teardown = src.slice(teardownIdx, teardownIdx + 1500);

        expect(teardown).not.toContain('buttonContainer.remove()');
        expect(teardown).toContain('floating.refreshVisibility()');
    });

    it('검색 컨테이너는 여전히 initUI 소유라 재생성 시 제거한다', () => {
        // 위젯과 달리 .in-search-container 는 initUI 가 만들고 지우는 게 맞다
        expect(src).toContain("querySelector('.in-search-container')");
        expect(src).toContain("searchContainer.className = 'in-search-container'");
    });
});

describe('integrated-ui: 표시 판정은 활성 leaf 기준 (BUG-15)', () => {

    it('document.body.contains(table) 기반 표시 판정이 남아 있지 않다', () => {
        // 백그라운드 탭의 뷰 DOM 이 유지되므로 이 판정은 항상 참이 되어
        // 다른 노트를 보고 있어도 위젯이 떠 있었다.
        expect(src).not.toMatch(/style\.display\s*=\s*isIntegratedNoteOpen/);
        expect(src).not.toMatch(/const isTablePresent = currentTable && document\.body\.contains\(currentTable\)/);
    });

    it('표시 판정을 싱글톤에 위임한다', () => {
        expect(src).toContain('floating.refreshVisibility()');
    });
});
