/**
 * BUG-02 회귀 테스트: shuffle 자동 전환 시 커서 이중 전진
 *
 * 버그 (분석 2026-07-31):
 *   _computeAutoNextIndex() 하나가 "다음 인덱스 계산 + shuffleCursor 전진 +
 *   shuffleHistory push" 를 모두 수행했다. timeupdate 핸들러가 판단 목적으로
 *   호출한 뒤 prefetch 미스매치로 그냥 리턴하면 커서만 전진한 채 남고,
 *   이어서 onended 가 또 호출 → 커서 2회 전진.
 *   결과: shuffle 순서에서 한 곡 건너뜀 + history 중복 push("이전" 버튼 오동작).
 *   prefetchNextTrack 이 shuffle 을 무시하고 index+1 만 프리페치했기 때문에
 *   (BUG-02b) shuffle 모드에서는 미스매치가 기본 경로 = 거의 매 트랙 재현.
 *
 * 수정 계약:
 *   peekNextIndex()   — 부작용 없음. 다음 인덱스 또는 null(예측 불가).
 *   commitNextIndex() — 커서 전진 + history push 후 인덱스 반환. 전환 확정 시 1회만.
 *   peek 이 null 이 아니면 직후 commit 은 반드시 같은 값을 반환.
 */

const fs = require('fs');
const path = require('path');

const SRC_PATH = path.join(__dirname, '..', 'view.js');
const src = fs.readFileSync(SRC_PATH, 'utf8');

/**
 * view.js 는 dv.view 전용(전역 input/app 의존)이라 통째로 실행할 수 없다.
 * peek/commit 두 함수의 본문만 추출해 격리 실행한다.
 */
function loadShuffleApi() {
    const player = {
        state: null,
        regenerateShuffleOrder() {
            const n = player.state.pages.length;
            // 테스트 결정성: 셔플 대신 역순 permutation 을 쓴다 (재셔플 발생 사실만 검증)
            player.state.shuffleOrder = Array.from({ length: n }, (_, i) => n - 1 - i);
            player.state.shuffleCursor = -1;
            player.state.shuffleHistory = [];
            player.regenerateCalls++;
        },
        regenerateCalls: 0
    };
    const win = { ttsPlayer: player, ttsLog: () => {} };

    const extract = (name) => {
        const marker = `window.ttsPlayer.${name} = function() {`;
        const start = src.indexOf(marker);
        if (start === -1) throw new Error(`${name} 를 view.js 에서 찾지 못했습니다`);
        // 함수 본문의 짝 맞는 닫는 중괄호 탐색
        let i = start + marker.length - 1;
        let depth = 0;
        for (; i < src.length; i++) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') {
                depth--;
                if (depth === 0) break;
            }
        }
        const body = src.slice(start + marker.length, i);
        // eslint-disable-next-line no-new-func
        return new Function('window', `return function() {${body}};`)(win);
    };

    player.peekNextIndex = extract('peekNextIndex');
    player.commitNextIndex = extract('commitNextIndex');
    return { player, win };
}

function makeState({ pages = 5, shuffle = false, order = null, cursor = -1, currentIndex = 0 } = {}) {
    return {
        pages: Array.from({ length: pages }, (_, i) => ({ file: { name: `note-${i}` } })),
        currentIndex,
        shuffle,
        shuffleOrder: order,
        shuffleCursor: cursor,
        shuffleHistory: []
    };
}

describe('tts-engine: peekNextIndex / commitNextIndex 계약', () => {

    describe('순차 모드', () => {
        it('peek 는 다음 인덱스를 반환하고 상태를 바꾸지 않는다', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({ currentIndex: 2 });
            const before = JSON.stringify(player.state);

            expect(player.peekNextIndex()).toBe(3);
            expect(player.peekNextIndex()).toBe(3);   // 여러 번 호출해도 동일
            expect(JSON.stringify(player.state)).toBe(before);
        });

        it('마지막 트랙에서 0 으로 wrap 한다', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({ pages: 5, currentIndex: 4 });
            expect(player.peekNextIndex()).toBe(0);
            expect(player.commitNextIndex()).toBe(0);
        });

        it('pages 가 비면 peek=null, commit=-1', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({ pages: 0 });
            expect(player.peekNextIndex()).toBeNull();
            expect(player.commitNextIndex()).toBe(-1);
        });
    });

    describe('shuffle 모드', () => {
        it('peek 는 shuffleCursor / shuffleHistory 를 건드리지 않는다 (BUG-02 핵심)', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({
                shuffle: true, order: [3, 1, 4, 0, 2], cursor: 0, currentIndex: 3
            });

            // 자동 전환 판단 목적의 반복 peek — timeupdate 가 매 프레임 호출하는 상황
            expect(player.peekNextIndex()).toBe(1);
            expect(player.peekNextIndex()).toBe(1);
            expect(player.peekNextIndex()).toBe(1);

            expect(player.state.shuffleCursor).toBe(0);
            expect(player.state.shuffleHistory).toEqual([]);
        });

        it('peek 직후의 commit 은 같은 값을 반환한다', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({
                shuffle: true, order: [3, 1, 4, 0, 2], cursor: 0, currentIndex: 3
            });
            const peeked = player.peekNextIndex();
            expect(player.commitNextIndex()).toBe(peeked);
        });

        it('commit 은 커서를 1칸만 전진시키고 현재 인덱스를 history 에 1회 push 한다', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({
                shuffle: true, order: [3, 1, 4, 0, 2], cursor: 0, currentIndex: 3
            });

            expect(player.commitNextIndex()).toBe(1);
            expect(player.state.shuffleCursor).toBe(1);
            expect(player.state.shuffleHistory).toEqual([3]);
        });

        it('REGRESSION: peek(판단) → commit(확정) 경로가 트랙을 건너뛰지 않는다', () => {
            // 버그 재현 시나리오:
            //   timeupdate 가 다음 인덱스를 물어보고(prefetch 미스매치로 아무것도 안 함)
            //   이어서 onended 가 실제 전환을 수행한다.
            const { player } = loadShuffleApi();
            player.state = makeState({
                shuffle: true, order: [3, 1, 4, 0, 2], cursor: 0, currentIndex: 3
            });

            player.peekNextIndex();              // timeupdate: 판단만
            const actual = player.commitNextIndex();  // onended: 확정

            expect(actual).toBe(1);                       // 4 로 건너뛰지 않음
            expect(player.state.shuffleCursor).toBe(1);   // 2 로 이중 전진하지 않음
            expect(player.state.shuffleHistory).toEqual([3]);  // 중복 push 없음
        });

        it('한 사이클 전체를 돌 때 모든 인덱스가 정확히 한 번씩 나온다', () => {
            const { player } = loadShuffleApi();
            const order = [3, 1, 4, 0, 2];
            player.state = makeState({ shuffle: true, order, cursor: -1, currentIndex: -1 });

            const played = [];
            for (let i = 0; i < order.length; i++) {
                player.peekNextIndex();   // 매 트랙마다 판단 호출이 섞여도
                const idx = player.commitNextIndex();
                played.push(idx);
                player.state.currentIndex = idx;
            }

            expect(played).toEqual(order);
            expect(new Set(played).size).toBe(order.length);  // 중복 없음
        });

        it('사이클 끝에서 peek 는 null (재셔플 예정이라 예측 불가)', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({
                shuffle: true, order: [3, 1, 4, 0, 2], cursor: 4, currentIndex: 2
            });
            expect(player.peekNextIndex()).toBeNull();
        });

        it('사이클 끝에서 commit 은 재셔플 후 새 순서의 첫 곡을 반환한다', () => {
            const { player } = loadShuffleApi();
            player.state = makeState({
                shuffle: true, order: [3, 1, 4, 0, 2], cursor: 4, currentIndex: 2
            });

            const next = player.commitNextIndex();
            expect(player.regenerateCalls).toBe(1);
            expect(player.state.shuffleCursor).toBe(0);
            expect(next).toBe(player.state.shuffleOrder[0]);
        });
    });
});

describe('tts-engine 소스 구조 가드', () => {
    it('자동 전환 경로(timeupdate/onended)가 peek 로 판단한다', () => {
        // 회귀 방지: 부작용 있는 commit 을 판단용으로 다시 쓰지 않도록
        expect(src).toMatch(/const nextIndex = window\.ttsPlayer\.peekNextIndex\(\)/);
        expect(src).toMatch(/const peeked = window\.ttsPlayer\.peekNextIndex\(\)/);
    });

    it('BUG-02b: prefetchNextTrack 이 shuffle 을 인지한다 (index+1 하드코딩 금지)', () => {
        const fnStart = src.indexOf('async function prefetchNextTrack');
        expect(fnStart).toBeGreaterThan(-1);
        const fnSrc = src.slice(fnStart, fnStart + 1200);
        expect(fnSrc).toContain('peekNextIndex()');
        expect(fnSrc).not.toMatch(/const nextIdx = \(index \+ 1 >= reader\.pages\.length\)/);
    });
});
