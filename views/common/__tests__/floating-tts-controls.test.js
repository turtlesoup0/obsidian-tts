/**
 * BUG-15 / BUG-17 회귀 테스트: 화면 고정 TTS 위젯 싱글톤
 *
 * BUG-15: 표시 판정이 `document.body.contains(table)` 이었다. Obsidian 데스크톱은
 *   백그라운드 탭/스플릿의 뷰 DOM 을 유지하므로 통합노트가 어느 탭에든 열려 있으면
 *   항상 참 → TTS 읽기 노트를 보고 있어도 fixed 위젯이 화면에 떠 있었다.
 *   → 활성 leaf 가 호스트 컨테이너를 포함할 때만 표시해야 한다.
 *
 * BUG-17: 위젯 생성이 통합노트 테이블 렌더(rows > 0)에 종속돼 있었고, teardown 후
 *   재생성이 dataviewjs 재실행에 의존해 PartialUpdate(render no-op) 환경에서
 *   영구 소실됐다. → 전역 싱글톤이 1회 생성하고 노트는 호스트로만 참여한다.
 */

const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(
    path.join(__dirname, '..', 'floating-tts-controls.js'), 'utf8'
);

/** 활성 leaf / 활성 파일을 흉내내는 최소 app.workspace 스텁 */
function setupModule() {
    const workspaceHandlers = {};
    const fakeApp = {
        workspace: {
            activeLeaf: null,
            getActiveFile() { return this.activeLeaf?.view?.file ?? null; },
            on(evt, fn) {
                (workspaceHandlers[evt] = workspaceHandlers[evt] || []).push(fn);
                return { evt, fn };
            },
            offref() {}
        }
    };

    /** leaf 스텁: 파일 경로 + 컨테이너 요소 */
    fakeApp.__leaf = (containerEl, filePath) => ({
        view: { containerEl, file: filePath ? { path: filePath } : null }
    });

    // 두 개의 "leaf" 컨테이너를 만들어 노트 전환을 시뮬레이션
    document.body.innerHTML = '';
    const leafA = document.createElement('div');   // 통합노트 leaf
    const leafB = document.createElement('div');   // TTS 읽기 노트 leaf
    document.body.append(leafA, leafB);

    const integratedContainer = document.createElement('div');
    leafA.appendChild(integratedContainer);

    delete window.FloatingTTSControls;
    // eslint-disable-next-line no-new-func
    new Function('window', 'document', 'app', 'localStorage', 'console', SRC)(
        window, document, fakeApp, window.localStorage,
        { log() {}, warn() {}, error() {} }
    );

    return { fakeApp, leafA, leafB, integratedContainer, workspaceHandlers };
}

describe('FloatingTTSControls — 생성 (BUG-17)', () => {
    it('rows / 테이블과 무관하게 ensure() 만으로 위젯이 생성된다', () => {
        setupModule();
        window.FloatingTTSControls.ensure({ lowEndMode: false, breakpoints: { mobile: 768, tablet: 1150 } });

        const container = document.querySelector('.integrated-ui-buttons-container');
        expect(container).not.toBeNull();
        expect(container.querySelector('.in-playback-prev')).not.toBeNull();
        expect(container.querySelector('.in-playback-play')).not.toBeNull();
        expect(container.querySelector('.in-playback-next')).not.toBeNull();
        expect(container.querySelector('.in-tts-toggle-switch')).not.toBeNull();
    });

    it('ensure() 를 여러 번 불러도 위젯은 하나만 존재한다', () => {
        setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.ensure({});
        F.ensure({});
        expect(document.querySelectorAll('.integrated-ui-buttons-container').length).toBe(1);
    });

    it('CSS 를 자체 소유한다 (통합노트 teardown 과 무관하게 유지)', () => {
        setupModule();
        window.FloatingTTSControls.ensure({});
        expect(document.getElementById('floating-tts-controls-style')).not.toBeNull();
    });

    it('호스트가 없으면 숨겨져 있다', () => {
        setupModule();
        window.FloatingTTSControls.ensure({});
        expect(document.querySelector('.integrated-ui-buttons-container').style.display).toBe('none');
    });
});

describe('FloatingTTSControls — 표시 판정 (BUG-15)', () => {
    const INTEGRATED = '1_Project/통합노트.md';
    const READING = '1_Project/TTS 읽기.md';

    it('활성 파일이 호스트 노트일 때만 표시된다', () => {
        const { fakeApp, leafA, leafB, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.mount({ id: 'integrated-note', filePath: INTEGRATED, containerEl: integratedContainer });

        const el = document.querySelector('.integrated-ui-buttons-container');

        // 통합노트가 활성 → 표시
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();
        expect(el.style.display).toBe('block');

        // TTS 읽기 노트로 전환 → 숨김.
        // ★ 핵심: leafA(통합노트) 의 DOM 은 *여전히 document 에 남아 있다*.
        //   구현이 document.body.contains(...) 기반이면 여기서 계속 'block' 이 된다.
        expect(document.body.contains(integratedContainer)).toBe(true);
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafB, READING);
        F.refreshVisibility();
        expect(el.style.display).toBe('none');

        // 다시 통합노트로 → 표시
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();
        expect(el.style.display).toBe('block');
    });

    it('REGRESSION: 컨테이너가 detach 돼도 노트로 돌아오면 다시 표시된다', () => {
        // 사용자 보고(2026-07-31): "통합노트로 돌아오면 위젯이 보이지 않음".
        // 원인은 호스트를 DOM 노드로 식별하고 detach 시 pruning 한 것.
        // 마크다운 프리뷰는 스크롤 아웃/탭 전환 시 섹션 DOM 을 해제하고,
        // PartialUpdate 가 render 를 no-op 으로 막으면 재-mount 기회가 없다.
        const { fakeApp, leafA, leafB, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.mount({ id: 'integrated-note', filePath: INTEGRATED, containerEl: integratedContainer });

        const el = document.querySelector('.integrated-ui-buttons-container');

        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();
        expect(el.style.display).toBe('block');

        // 다른 노트로 이동 + 통합노트 DOM 이 해제됨 (Obsidian 이 실제로 하는 일)
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafB, READING);
        integratedContainer.remove();
        F.refreshVisibility();
        expect(el.style.display).toBe('none');

        // 통합노트로 복귀 — 재-mount 없이도(=블록 재실행 없이도) 다시 보여야 한다
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();
        expect(el.style.display).toBe('block');
    });

    it('호스트를 unmount 하면 숨겨진다', () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.mount({ id: 'integrated-note', filePath: INTEGRATED, containerEl: integratedContainer });
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();
        expect(document.querySelector('.integrated-ui-buttons-container').style.display).toBe('block');

        F.unmount('integrated-note');
        expect(document.querySelector('.integrated-ui-buttons-container').style.display).toBe('none');
    });

    it('releaseHandlers 는 호스트를 유지하므로 위젯이 계속 보인다', () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.mount({
            id: 'integrated-note', filePath: INTEGRATED, containerEl: integratedContainer,
            onGotoPosition: async () => {}
        });
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();

        F.releaseHandlers('integrated-note');
        // 위젯은 유지 (재생 컨트롤은 계속 동작해야 한다)
        expect(document.querySelector('.integrated-ui-buttons-container').style.display).toBe('block');
        // 노트 종속 핸들러만 사라짐
        expect(F._hosts.get('integrated-note').onGotoPosition).toBeUndefined();
    });

    it('filePath 가 없는 호스트는 DOM 포함 관계로 폴백 판정한다', () => {
        const { fakeApp, leafA, leafB, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.mount({ id: 'legacy', containerEl: integratedContainer });

        const el = document.querySelector('.integrated-ui-buttons-container');
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, null);
        F.refreshVisibility();
        expect(el.style.display).toBe('block');

        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafB, null);
        F.refreshVisibility();
        expect(el.style.display).toBe('none');
    });

    it('active-leaf-change 외에 file-open / layout-change 도 구독한다', () => {
        const { workspaceHandlers } = setupModule();
        window.FloatingTTSControls.ensure({});
        // same-leaf 파일 전환은 active-leaf-change 만으로 못 잡는다
        expect(Object.keys(workspaceHandlers).sort())
            .toEqual(['active-leaf-change', 'file-open', 'layout-change']);
    });
});

describe('FloatingTTSControls — TTS 엔진 지연 로드', () => {
    const INTEGRATED = '1_Project/통합노트.md';

    it('ttsPlayer 가 없으면 호스트의 onEnsureEngine 을 호출한 뒤 동작을 수행한다', async () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        delete window.ttsPlayer;

        let loaded = 0;
        let played = 0;
        F.mount({
            id: 'integrated-note',
            filePath: INTEGRATED,
            containerEl: integratedContainer,
            onEnsureEngine: async () => {
                loaded++;
                window.ttsPlayer = {
                    state: { isPlaying: false, isPaused: false, isStopped: true, audioElement: { paused: true, addEventListener() {} } },
                    togglePlayPause: () => { played++; }
                };
            }
        });
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);
        F.refreshVisibility();

        await F.els.playBtn.__onActivate();
        expect(loaded).toBe(1);
        expect(played).toBe(1);

        // 두 번째 클릭은 이미 로드됐으므로 재로드하지 않는다
        await F.els.playBtn.__onActivate();
        expect(loaded).toBe(1);
        expect(played).toBe(2);
    });

    it('onEnsureEngine 이 없으면 안내만 하고 예외를 던지지 않는다', async () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        delete window.ttsPlayer;

        F.mount({ id: 'integrated-note', filePath: INTEGRATED, containerEl: integratedContainer });
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, INTEGRATED);

        await expect(F.els.playBtn.__onActivate()).resolves.not.toThrow();
    });
});

describe('FloatingTTSControls — 호스트 핸들러 위임', () => {
    it('같은 id 로 mount 하면 호스트가 갱신된다 (재생성 아님)', () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        F.mount({ id: 'integrated-note', filePath: '1_Project/통합노트.md', containerEl: integratedContainer });
        F.mount({ id: 'integrated-note', filePath: '1_Project/통합노트.md', containerEl: integratedContainer, onGotoPosition: () => {} });

        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, '1_Project/통합노트.md');
        expect(document.querySelectorAll('.integrated-ui-buttons-container').length).toBe(1);
        expect(F._hosts.size).toBe(1);
    });

    it('🎙️ 버튼은 활성 호스트의 onGotoPosition 으로 위임된다', async () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});

        let called = 0;
        F.mount({
            id: 'integrated-note',
            filePath: '1_Project/통합노트.md',
            containerEl: integratedContainer,
            onGotoPosition: async () => { called++; }
        });
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, '1_Project/통합노트.md');
        F.refreshVisibility();

        await F.els.ttsBtn.onclick();
        expect(called).toBe(1);
    });

    it('활성 호스트가 없으면 핸들러를 호출하지 않는다 (안내만)', async () => {
        const { fakeApp, leafB, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});

        let called = 0;
        F.mount({
            id: 'integrated-note',
            filePath: '1_Project/통합노트.md',
            containerEl: integratedContainer,
            onGotoPosition: async () => { called++; }
        });
        // 다른 노트가 활성
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafB, '1_Project/TTS 읽기.md');

        await F.els.ttsBtn.onclick();
        expect(called).toBe(0);
    });

    it('자동이동 토글은 반전된 상태를 호스트에 전달한다', async () => {
        const { fakeApp, leafA, integratedContainer } = setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});

        const received = [];
        F.mount({
            id: 'integrated-note',
            filePath: '1_Project/통합노트.md',
            containerEl: integratedContainer,
            onGotoPosition: async () => {},
            onToggleAutoMove: async (next) => { received.push(next); F.setAutoMoveState(next); }
        });
        fakeApp.workspace.activeLeaf = fakeApp.__leaf(leafA, '1_Project/통합노트.md');
        F.refreshVisibility();

        F.setAutoMoveState(true);
        await F.els.toggleSwitch.onclick();
        expect(received).toEqual([false]);

        await F.els.toggleSwitch.onclick();
        expect(received).toEqual([false, true]);
    });
});

describe('FloatingTTSControls — 재생 컨트롤은 노트 무관', () => {
    it('ttsPlayer 가 없어도 버튼 클릭이 예외를 던지지 않는다', () => {
        setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});
        delete window.ttsPlayer;

        const prev = document.querySelector('.in-playback-prev');
        expect(() => prev.click()).not.toThrow();
    });

    // 2026-08-20: 이전에는 innerHTML 이 정확히 '⏸' / '▶' 인지 봤다. 아이콘이 이모지에서
    // SVG 로 바뀌면서(플랫폼별 크기·기준선 불일치 해소) 그 단언이 깨졌는데, 원래 지키려던
    // 계약은 "글리프가 무엇인가" 가 아니라 "재생 상태가 버튼에 반영되는가" 다.
    // → 상태 클래스(in-playing)와 아이콘 교체 여부로 옮긴다.
    it('재생 상태가 버튼에 반영된다', () => {
        setupModule();
        const F = window.FloatingTTSControls;
        F.ensure({});

        window.ttsPlayer = {
            state: { isPlaying: true, isPaused: false, isStopped: false, audioElement: { paused: false, addEventListener() {} } }
        };
        F._updatePlayBtn();
        expect(F.els.playBtn.classList.contains('in-playing')).toBe(true);
        const playingIcon = F.els.playBtn.innerHTML;

        window.ttsPlayer.state.isPlaying = false;
        F._updatePlayBtn();
        expect(F.els.playBtn.classList.contains('in-playing')).toBe(false);
        expect(F.els.playBtn.innerHTML).not.toBe(playingIcon);
        expect(F.els.playBtn.innerHTML).toMatch(/<svg/);
    });
});
