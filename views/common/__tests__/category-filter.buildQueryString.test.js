/**
 * SMELL-12: category-filter 의 buildQueryString / buildTagQuery 조합 매트릭스.
 *
 * 이 두 함수는 순수 함수(입력 → 문자열)라 테스트 비용이 가장 낮은데도
 * 커버리지가 0 이었다. 두 노트(TTS / 통합)가 공유하는 쿼리 생성기라
 * 여기서 회귀가 나면 양쪽 노트가 동시에 "0건" 또는 "전체 스캔" 이 된다.
 *
 * 특히 지키는 계약:
 *   - 아무 카테고리도 선택하지 않으면 null (호출자가 빈 결과 처리 — 모바일 성능 보호).
 *     여기서 실수로 문자열을 반환하면 859개 노트 전체 스캔이 된다.
 *   - 전체검색 ON 은 다른 모든 조건을 무시한다.
 */

const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(
    path.join(__dirname, '..', 'category-filter.js'), 'utf8'
);

const FOLDER = '1_Project/정보 관리 기술사';

/** 매 테스트마다 깨끗한 CategoryFilter 인스턴스를 만든다 */
function loadCategoryFilter() {
    const win = { ttsLog: () => {} };
    // eslint-disable-next-line no-new-func
    new Function('window', 'document', 'localStorage', 'console', SRC)(
        win,
        { createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {} }) },
        { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        { log: () => {}, warn: () => {}, error: () => {} }
    );
    return win.CategoryFilter;
}

/** DEFAULTS 위에 부분 설정을 얹어 cfg 생성 */
function cfgWith(CF, overrides = {}) {
    const cfg = JSON.parse(JSON.stringify(CF.DEFAULTS));
    for (const [k, v] of Object.entries(overrides)) {
        cfg[k] = { ...cfg[k], ...v };
    }
    return cfg;
}

describe('CategoryFilter.buildQueryString - 조합 매트릭스', () => {
    let CF;
    beforeEach(() => { CF = loadCategoryFilter(); });

    describe('아무것도 선택하지 않은 경우', () => {
        it('null 을 반환한다 (빈 결과 → 모바일 성능 보호)', () => {
            expect(CF.buildQueryString(cfgWith(CF), FOLDER)).toBeNull();
        });
    });

    describe('전체검색 ON', () => {
        it('폴더 + 검색제외만 남는다', () => {
            const q = CF.buildQueryString(cfgWith(CF, { 전체검색: { enabled: true } }), FOLDER);
            expect(q).toBe(`"${FOLDER}" and -#검색제외`);
        });

        it('다른 조건이 모두 켜져 있어도 무시한다', () => {
            const cfg = cfgWith(CF, {
                전체검색: { enabled: true },
                도메인: { selected: '2_정보보안' },
                출제예상: { enabled: true },
                기출: { enabled: true, start: 130, end: 131 }
            });
            expect(CF.buildQueryString(cfg, FOLDER)).toBe(`"${FOLDER}" and -#검색제외`);
        });
    });

    describe('도메인만 선택', () => {
        it('도메인 하위 폴더 전체를 스코프로 한다', () => {
            const q = CF.buildQueryString(cfgWith(CF, { 도메인: { selected: '2_정보보안' } }), FOLDER);
            expect(q).toBe(`"${FOLDER}/2_정보보안" and -#검색제외`);
        });

        it("빈 문자열 도메인은 '선택 안 함' 으로 취급한다", () => {
            expect(CF.buildQueryString(cfgWith(CF, { 도메인: { selected: '' } }), FOLDER)).toBeNull();
        });
    });

    describe('카테고리만 선택', () => {
        const singles = [
            ['출제예상', '출제예상', '(#출제예상)'],
            ['기본토픽', '기본토픽', '(#기본토픽)'],
            ['법제도가이드', '법제도가이드', '(#법_제도_가이드)'],
            ['암기노트', '암기노트', '(#암기노트)']
        ];

        it.each(singles)('%s 단독 선택', (_label, key, expectedTag) => {
            const q = CF.buildQueryString(cfgWith(CF, { [key]: { enabled: true } }), FOLDER);
            expect(q).toBe(`"${FOLDER}" and -#검색제외 and ${expectedTag}`);
        });

        it('여러 카테고리는 OR 로 결합된다', () => {
            const cfg = cfgWith(CF, {
                출제예상: { enabled: true },
                기본토픽: { enabled: true },
                암기노트: { enabled: true }
            });
            expect(CF.buildQueryString(cfg, FOLDER))
                .toBe(`"${FOLDER}" and -#검색제외 and (#출제예상 or #기본토픽 or #암기노트)`);
        });
    });

    describe('도메인 + 카테고리 (AND 결합)', () => {
        it('스코프는 도메인으로 좁히고 태그 절을 AND 로 붙인다', () => {
            const cfg = cfgWith(CF, {
                도메인: { selected: '5_네트워크' },
                출제예상: { enabled: true }
            });
            expect(CF.buildQueryString(cfg, FOLDER))
                .toBe(`"${FOLDER}/5_네트워크" and -#검색제외 and (#출제예상)`);
        });
    });
});

describe('CategoryFilter.buildTagQuery - 기출/모의 세부 규칙', () => {
    let CF;
    beforeEach(() => { CF = loadCategoryFilter(); });

    it('기출 범위는 회차마다 #N관 / #N응 두 태그를 만든다', () => {
        const cfg = cfgWith(CF, { 기출: { enabled: true, start: 130, end: 132 } });
        expect(CF.buildTagQuery(cfg))
            .toBe('(#130관 or #130응 or #131관 or #131응 or #132관 or #132응)');
    });

    it('start > end 이면 자동으로 뒤집는다', () => {
        const cfg = cfgWith(CF, { 기출: { enabled: true, start: 132, end: 130 } });
        expect(CF.buildTagQuery(cfg))
            .toBe('(#130관 or #130응 or #131관 or #131응 or #132관 or #132응)');
    });

    it('단일 회차', () => {
        const cfg = cfgWith(CF, { 기출: { enabled: true, start: 135, end: 135 } });
        expect(CF.buildTagQuery(cfg)).toBe('(#135관 or #135응)');
    });

    it('모의는 선택한 연도만 태그로 만든다', () => {
        const cfg = cfgWith(CF, { 모의: { enabled: true, years: [2024, 2025] } });
        expect(CF.buildTagQuery(cfg)).toBe('(#2024모의 or #2025모의)');
    });

    it('모의 연도가 비었으면 절을 만들지 않는다', () => {
        const cfg = cfgWith(CF, { 모의: { enabled: true, years: [] } });
        expect(CF.buildTagQuery(cfg)).toBeNull();
    });

    it('범위를 벗어난 연도는 무시한다', () => {
        const cfg = cfgWith(CF, { 모의: { enabled: true, years: [1800, 2025, 3100, 'abc'] } });
        expect(CF.buildTagQuery(cfg)).toBe('(#2025모의)');
    });

    it('기출 + 모의 + 카테고리를 모두 OR 로 결합한다', () => {
        const cfg = cfgWith(CF, {
            기출: { enabled: true, start: 137, end: 138 },
            모의: { enabled: true, years: [2025] },
            출제예상: { enabled: true }
        });
        expect(CF.buildTagQuery(cfg))
            .toBe('(#137관 or #137응 or #138관 or #138응 or #2025모의 or #출제예상)');
    });

    it('아무 카테고리도 없으면 null', () => {
        expect(CF.buildTagQuery(cfgWith(CF))).toBeNull();
    });

    it('enabled=false 인 기출은 범위가 설정돼 있어도 무시한다', () => {
        const cfg = cfgWith(CF, { 기출: { enabled: false, start: 130, end: 138 } });
        expect(CF.buildTagQuery(cfg)).toBeNull();
    });
});
