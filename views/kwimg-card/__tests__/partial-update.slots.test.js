/**
 * kwimg-card 2컬럼 슬롯 구조 (2026-08-20)
 *
 * 표 3개 → 2컬럼 표 1개로 바꾸면서, 첫 열에 네 필드가 함께 들어가게 됐다.
 * 여기서 지키는 계약은 하나다: **필드별 갱신 단위가 살아 있어야 한다.**
 * 값을 문자열로 이어붙여 셀 하나로 만들면 리드문만 고쳐도 이미지가 다시 그려지고,
 * 그게 곧 SPEC-KWIMG-PARTIAL-002 가 없앴던 편집 중 스크롤 점프의 재발이다.
 */
const fs = require('fs'), path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'modules', 'partial-update.js'), 'utf8');

/** dv.table 이 만드는 표를 최소로 흉내낸다 */
function makeTable(container) {
    container.innerHTML =
        '<table class="dataview table-view-table"><thead><tr><th>토픽</th><th>키워드</th></tr></thead>' +
        '<tbody><tr><td>-</td><td>-</td></tr></tbody></table>';
}

function setup(page) {
    delete window.KwimgPartialUpdate;
    new Function(SRC)();
    const container = document.createElement('div');
    document.body.appendChild(container);
    makeTable(container);
    const rendered = [];
    const dv = {
        component: { render: () => {}, registerEvent: () => {}, maybeRefresh: () => {} },
        container,
        currentFilePath: page.file.path,
        span(v) { rendered.push(String(v)); this.container.appendChild(document.createTextNode(String(v))); }
    };
    const app = {
        workspace: { getActiveFile: () => ({ path: page.file.path }), on: () => ({}) },
        metadataCache: { on: () => ({}) },
        vault: { on: () => ({}), getAbstractFileByPath: () => null },
        plugins: { plugins: { dataview: { api: { page: () => window.__page } } } },
        isMobile: false
    };
    window.__page = page;
    const p = new window.KwimgPartialUpdate({ dv, page, app, container });
    return { p, container, rendered };
}

const PAGE = {
    file: { path: '토픽.md' },
    리드문: '인프라를 코드로 정의',
    정의: '선언적 코드 기반 버전 관리',
    해시태그: '#기본토픽 #가상화',
    이미지: { path: 'IaC.png' },
    키워드: '멱등성 / 선언형'
};

describe('kwimg-card 2컬럼 슬롯 구조', () => {
    it('표는 하나, 셀은 2개', () => {
        const { container } = setup(PAGE);
        expect(container.querySelectorAll('table').length).toBe(1);
        expect(container.querySelectorAll('tbody td').length).toBe(2);
    });

    it('필드 5개가 각자 슬롯을 갖는다 (첫 열 4 + 둘째 열 1)', () => {
        const { p, container } = setup(PAGE);
        p.install();
        const tds = container.querySelectorAll('tbody td');
        expect(tds[0].querySelectorAll('.in-cell-lead, .in-cell-def, .in-cell-tags, .in-inline-media').length).toBe(4);
        expect(tds[1].querySelectorAll('.in-cell-kw').length).toBe(1);
        expect(p.cellRefs.map(r => r.field)).toEqual(['리드문', '정의', '해시태그', '이미지', '키워드']);
    });

    it('Dataview 자리표시자(-)는 슬롯 생성 시 제거된다', () => {
        const { p, container } = setup(PAGE);
        p.install();
        expect(container.querySelector('tbody td').textContent).not.toContain('-');
    });

    it('renderAll 이 모든 슬롯을 채운다', async () => {
        const { p, container } = setup(PAGE);
        p.install();
        await p.renderAll();
        expect(container.querySelector('.in-cell-lead').textContent).toBe('인프라를 코드로 정의');
        expect(container.querySelector('.in-cell-kw').textContent).toBe('멱등성 / 선언형');
    });

    it('리드문만 바뀌면 이미지 슬롯은 건드리지 않는다', async () => {
        const { p, container } = setup(PAGE);
        p.install();
        await p.renderAll();
        const imgSlot = container.querySelector('.in-inline-media');
        const imgNodeBefore = imgSlot.firstChild;

        window.__page = { ...PAGE, 리드문: '고쳐 쓴 리드문' };
        await p._rebuild('test');

        expect(container.querySelector('.in-cell-lead').textContent).toBe('고쳐 쓴 리드문');
        expect(container.querySelector('.in-inline-media').firstChild).toBe(imgNodeBefore);  // 동일 노드 = 미접촉
    });

    it('값이 없는 필드는 슬롯이 숨겨진다', async () => {
        const { p, container } = setup({ ...PAGE, 이미지: null, 해시태그: '' });
        p.install();
        await p.renderAll();
        expect(container.querySelector('.in-inline-media').classList.contains('in-slot-empty')).toBe(true);
        expect(container.querySelector('.in-cell-tags').classList.contains('in-slot-empty')).toBe(true);
        expect(container.querySelector('.in-cell-lead').classList.contains('in-slot-empty')).toBe(false);
    });

    it('재진입해도 슬롯이 중복 생성되지 않는다', () => {
        const { p, container } = setup(PAGE);
        p.install();
        p.registerCells();
        p.registerCells();
        expect(container.querySelectorAll('.in-cell-lead').length).toBe(1);
        expect(p.cellRefs.length).toBe(5);
    });
});
