/**
 * tts-text: 전문용어 읽기 사전 + 수식/옵시디언 표기 정제 (2026-12-19)
 */
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'view.js'), 'utf8');
const DICT_MD = [
    '# TTS 발음 사전', '',
    '| 용어 | 읽기 | 횟수 | 구분 |', '|---|---|---|---|',
    '| RAG | 래그 | 50 | 수동 |', '| SaaS | 사스 | 31 | 수동 |',
    '| ISMS-P | 아이에스엠에스 피 | 3 | 수동 |', '| SBOM | 에스봄 | 22 | 수동 |',
    '| C++ | 씨플플 | 4 | 수동 |', '| 빈칸 |  | 0 | 수동 |'
].join('\n');

async function load(files = { '3_Resource/obsidian/views/tts-text/TTS 발음 사전.md': DICT_MD }) {
    const win = { ttsLog: () => {} };
    win.app = {
        vault: { adapter: {
            exists: async (p) => p in files,
            read: async (p) => files[p]
        } }
    };
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const quiet = { log() {}, warn() {}, error() {} };
    await new AsyncFunction('window', 'console', SRC)(win, quiet);
    return win;
}

describe('전문용어 읽기 사전', () => {
    it('표를 파싱하고 헤더·구분선·빈 읽기는 건너뛴다', async () => {
        const w = await load();
        expect(w.parseTermReadings(DICT_MD)).toEqual({
            RAG: '래그', SaaS: '사스', 'ISMS-P': '아이에스엠에스 피', SBOM: '에스봄', 'C++': '씨플플'
        });
    });

    it('사전 용어를 한글로 바꾸고 조사가 붙어도 인식한다', async () => {
        const w = await load();
        expect(w.cleanTextForTTS('RAG를 활용한 SaaS 서비스')).toBe('래그를 활용한 사스 서비스');
    });

    it('대소문자를 구분하고, 더 긴 용어를 우선하며, 다른 단어 안쪽은 건드리지 않는다', async () => {
        const w = await load();
        expect(w.applyTermReadings('saas')).toBe('saas');
        expect(w.applyTermReadings('ISMS-P 인증')).toBe('아이에스엠에스 피 인증');
        expect(w.applyTermReadings('HBOM, SBOM')).toBe('에이치비오엠, 에스봄');
        expect(w.applyTermReadings('C++ 언어')).toBe('씨플플 언어');
    });

    it('사전에 없는 대문자 약어는 알파벳 이름으로 읽는다', async () => {
        const w = await load();
        expect(w.applyTermReadings('XYZ 표준')).toBe('엑스와이지 표준');
        expect(w.applyTermReadings('LPDDR5 메모리')).toBe('엘피디디알파이브 메모리');
        // 한 글자·소문자 단어·숫자 코드는 그대로
        expect(w.applyTermReadings('O(n), Data, T15, x')).toBe('O(n), Data, T15, x');
    });

    it('기존 PRONUNCIATION_DICT 가 먼저 적용된다', async () => {
        const w = await load();
        expect(w.cleanTextForTTS('API 게이트웨이')).toBe('에이피아이 게이트웨이');
    });

    it('사전 노트가 없어도 동작한다 (알파벳 읽기만)', async () => {
        const w = await load({});
        expect(w.cleanTextForTTS('RAG 구조')).toBe('알에이지 구조');
        expect(w.TERM_READINGS_SIG).toMatch(/^0-/);
    });

    it('사전이 바뀌면 서명이 바뀐다', async () => {
        const w = await load();
        const before = w.TERM_READINGS_SIG;
        w.setTermReadings({ RAG: '랙' });
        expect(w.TERM_READINGS_SIG).not.toBe(before);
        expect(w.applyTermReadings('RAG')).toBe('랙');
    });
});

describe('수식·옵시디언 표기', () => {
    it('분수 수식을 읽을 수 있게 바꾼다', async () => {
        const w = await load();
        const out = w.cleanTextForTTS('검정: $F = \\frac{집단 간 분산}{집단 내 분산}$, 귀무가설');
        expect(out).toContain('F 는 집단 내 분산 분의 집단 간 분산');
        expect(out).not.toMatch(/frac|\$|[{}]/);
    });

    it('중첩 분수·루트·첨자·그리스 문자', async () => {
        const w = await load();
        expect(w.convertMathExpr('\\frac{Cov(X, Y)}{\\sqrt{Var(X)Var(Y)}}'))
            .toBe('루트 Var(X)Var(Y) 분의 Cov(X, Y)');
        expect(w.convertMathExpr('\\bar{X} \\sim N\\left(\\mu, \\frac{\\sigma^2}{n}\\right)'))
            .toBe('X 바 따름 N( 뮤 , n 분의 시그마 제곱 )');
        expect(w.convertMathExpr('x_{i}^{n} + 1')).toBe('x i 의 n 승 플러스 1');
    });

    it('금액 표기 $ 는 수식으로 보지 않는다', async () => {
        const w = await load();
        expect(w.convertMathForTTS('$100 and $200')).toBe('$100 and $200');
    });

    it('하이라이트·위키링크 표기를 지운다', async () => {
        const w = await load();
        expect(w.stripObsidianMarkup('==다==양성, [[노트|별칭]], [[노트2#제목]]'))
            .toBe('다양성, 별칭, 노트2');
    });
});
