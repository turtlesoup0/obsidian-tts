/**
 * BUG-03 회귀 테스트: speakNote 의 Stop 레이스
 *
 * 버그 (분석 2026-07-31):
 *   1) speakNote 가 transitionTo('LOADING') 을 먼저 호출하고,
 *      syncReaderFlags('LOADING') 이 isStopped = false 로 리셋한 *뒤* 에
 *      `if (reader.isStopped)` 를 검사했다 → 항상 false, 죽은 가드.
 *   2) `await resolveAudioCache(...)` (수 초 소요 가능) 이후 재검사가 없었다
 *      → 로딩 중 사용자가 정지를 눌러도 오디오가 재생을 시작했다.
 *
 * 수정:
 *   - LOADING 전이는 isStopped 를 건드리지 않는다.
 *   - 정지 가드를 LOADING 전이보다 *앞* 으로 이동.
 *   - 세대 토큰(playRequestId)을 발급하고 await 이후 재검사.
 *   - isStopped 해제는 사용자 재생 의도(play/playFrom/next/previous)에서만.
 */

const fs = require('fs');
const path = require('path');

const ENGINE_SRC = fs.readFileSync(path.join(__dirname, '..', 'view.js'), 'utf8');
const SM_SRC = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'audio-state-machine.js'), 'utf8'
);

describe('BUG-03: LOADING 전이는 isStopped 를 리셋하지 않는다', () => {
    /** audio-state-machine 을 격리 로드해 syncReaderFlags 를 직접 검증 */
    function loadStateMachine(readerState) {
        const win = {
            ttsPlayer: { state: readerState },
            TTS_DEBUG: false,
            ttsLog: () => {},
            TTS_CONSTANTS: undefined
        };
        // eslint-disable-next-line no-new-func
        new Function('window', 'document', 'navigator', 'console', SM_SRC)(
            win,
            { visibilityState: 'visible', addEventListener: () => {}, dispatchEvent: () => {} },
            {},
            { log: () => {}, warn: () => {}, error: () => {} }
        );
        return new win.AudioPlaybackStateMachine();
    }

    it('LOADING 전이 후에도 isStopped 가 유지된다', () => {
        const reader = { isPlaying: true, isPaused: false, isStopped: true };
        const sm = loadStateMachine(reader);

        sm.transitionTo('LOADING', { index: 3 });

        expect(reader.isStopped).toBe(true);   // 이전에는 false 로 리셋됐음
        expect(reader.isPlaying).toBe(false);
        expect(reader.isPaused).toBe(false);
    });

    it('IDLE 전이는 여전히 세 플래그를 모두 해제한다', () => {
        const reader = { isPlaying: true, isPaused: true, isStopped: true };
        const sm = loadStateMachine(reader);

        sm.transitionTo('IDLE');

        expect(reader.isStopped).toBe(false);
        expect(reader.isPlaying).toBe(false);
        expect(reader.isPaused).toBe(false);
    });

    it('PLAYING 전이는 isStopped 를 해제한다 (재생 의도)', () => {
        const reader = { isPlaying: false, isPaused: true, isStopped: true };
        const sm = loadStateMachine(reader);

        sm.transitionTo('PLAYING');

        expect(reader.isStopped).toBe(false);
        expect(reader.isPlaying).toBe(true);
    });
});

describe('BUG-03: speakNote 소스 구조 가드', () => {
    const speakNoteStart = ENGINE_SRC.indexOf('window.ttsPlayer.speakNote = async function(index)');

    it('speakNote 를 찾을 수 있다', () => {
        expect(speakNoteStart).toBeGreaterThan(-1);
    });

    it('정지 가드가 LOADING 전이보다 앞에 있다 (죽은 가드가 아님)', () => {
        const body = ENGINE_SRC.slice(speakNoteStart, speakNoteStart + 6000);
        const guardIdx = body.indexOf('if (reader.isStopped)');
        const loadingIdx = body.indexOf("transitionTo('LOADING'");

        expect(guardIdx).toBeGreaterThan(-1);
        expect(loadingIdx).toBeGreaterThan(-1);
        expect(guardIdx).toBeLessThan(loadingIdx);
    });

    it('세대 토큰을 발급한다', () => {
        const body = ENGINE_SRC.slice(speakNoteStart, speakNoteStart + 6000);
        expect(body).toMatch(/const playToken = \+\+reader\.playRequestId/);
    });

    it('await resolveAudioCache 이후 isStopped + 토큰을 재검사한다', () => {
        const body = ENGINE_SRC.slice(speakNoteStart, speakNoteStart + 9000);
        const awaitIdx = body.indexOf('await window.resolveAudioCache');
        const recheckIdx = body.indexOf('playToken !== reader.playRequestId');
        const srcAssignIdx = body.indexOf('reader.audioElement.src = audioUrl');

        expect(awaitIdx).toBeGreaterThan(-1);
        expect(recheckIdx).toBeGreaterThan(awaitIdx);       // await 이후에 검사
        expect(recheckIdx).toBeLessThan(srcAssignIdx);      // src 할당 전에 검사
        expect(body.slice(recheckIdx - 200, recheckIdx)).toContain('reader.isStopped');
    });

    it('playRequestId 가 초기 state 에 정의돼 있다', () => {
        expect(ENGINE_SRC).toMatch(/playRequestId: 0/);
    });
});

describe('BUG-03: 사용자 재생 의도 경로가 isStopped 를 해제한다', () => {
    // LOADING 이 더 이상 해제하지 않으므로, 정지 후 Next/Prev 가 동작하려면
    // 각 진입점이 명시적으로 해제해야 한다.
    const entryPoints = [
        ['next', 'window.ttsPlayer.next = function()'],
        ['previous', 'window.ttsPlayer.previous = function()'],
        ['playFrom', 'window.ttsPlayer.playFrom = function(index)']
    ];

    it.each(entryPoints)('%s 가 reader.isStopped 를 false 로 설정한다', (_name, marker) => {
        const start = ENGINE_SRC.indexOf(marker);
        expect(start).toBeGreaterThan(-1);
        const body = ENGINE_SRC.slice(start, start + 2000);
        expect(body).toMatch(/(reader|r)\.isStopped = false/);
    });

    it('play() 가 isStopped 를 해제한다', () => {
        const start = ENGINE_SRC.indexOf('window.ttsPlayer.play = async function()');
        expect(start).toBeGreaterThan(-1);
        const body = ENGINE_SRC.slice(start, start + 3000);
        expect(body).toMatch(/reader\.isStopped = false/);
    });

    it('MediaSession next/prev 핸들러도 isStopped 를 해제한다', () => {
        const nextStart = ENGINE_SRC.indexOf("setActionHandler('nexttrack'");
        const prevStart = ENGINE_SRC.indexOf("setActionHandler('previoustrack'");
        expect(ENGINE_SRC.slice(nextStart, nextStart + 800)).toMatch(/r\.isStopped = false/);
        expect(ENGINE_SRC.slice(prevStart, prevStart + 900)).toMatch(/r\.isStopped = false/);
    });
});

describe('BUG-01 보조: 사용자 일시정지가 인터럽트로 오인되지 않는다', () => {
    it('pause() 는 audioElement.pause() 호출 전에 플래그를 설정한다', () => {
        const start = ENGINE_SRC.indexOf('window.ttsPlayer.pause = function()');
        expect(start).toBeGreaterThan(-1);
        const body = ENGINE_SRC.slice(start, start + 1200);

        const flagIdx = body.indexOf('reader.isPaused = true');
        const pauseIdx = body.indexOf('reader.audioElement.pause()');

        expect(flagIdx).toBeGreaterThan(-1);
        expect(pauseIdx).toBeGreaterThan(-1);
        // InterruptDetector 의 pause 리스너가 먼저 실행되므로 플래그가 앞서야 한다
        expect(flagIdx).toBeLessThan(pauseIdx);
    });

    it('의도적 src 교체 지점마다 인터럽트 억제가 걸려 있다', () => {
        expect(ENGINE_SRC).toContain('window._ttsSuppressInterrupt = suppressInterrupt');
        // 최소 호출 지점: cleanupAudioElement / timeupdate 전환 / onended fast-play / speakNote
        const calls = ENGINE_SRC.match(/suppressInterrupt\(\);/g) || [];
        expect(calls.length).toBeGreaterThanOrEqual(4);
    });
});
