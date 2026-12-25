/**
 * SPEC-PARTIAL-UPDATE-002 (2026-11-21): 행 갱신 시 바뀐 슬롯만 교체
 *
 * 계약: 노트의 필드 하나가 바뀌면 그 슬롯 노드만 새것으로 바뀌고,
 *       나머지 슬롯(특히 로드된 이미지)과 다른 셀은 *같은 DOM 노드* 로 남는다.
 *       td 가 비워지는 중간 상태가 없어야 한다 (스크롤 점프 방지).
 */
const fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'modules', 'partial-update.js'), 'utf8');

// 통합노트 buildRowCells 의 마크업을 그대로 흉내낸다
const buildRowCells = (p) => {
    const img = p.이미지 ? `<div class="in-inline-media"><img class="lazy-image" data-src="${p.이미지}" src="data:placeholder"></div>` : '';
    const col1 = `[[${p.file.name}]]`
        + (p.리드문 ? `<span class="in-cell-lead">${p.리드문}</span>` : '')
        + (p.정의 ? `<span class="in-cell-def">${p.정의}</span>` : '')
        + img;
    const kw = Array.isArray(p.키워드) ? p.키워드.join('<br>') : (p.키워드 || '');
    const col2 = kw ? `<span class="in-cell-kw">${kw}</span>` : '';
    return [col1, col2];
};

function page(over = {}) {
    return { file: { name: 'A', path: 'n/A.md', basename: 'A' }, 리드문: '리드', 정의: '정의1', 이미지: 'img://a', 키워드: ['k1', 'k2'], ...over };
}

function setup(initialPage) {
    delete window.IntegratedPartialUpdate;
    new Function(SRC)();
    const table = document.createElement('table');
    const tr = document.createElement('tr');
    const cells = buildRowCells(initialPage);
    for (const md of cells) {
        const td = document.createElement('td');
        td.innerHTML = `<span>${md}</span>`;  // dv.table 첫 렌더 흉내
        tr.appendChild(td);
    }
    table.appendChild(tr);
    document.body.appendChild(table);

    let current = initialPage;
    const dv = {
        container: null,
        component: { render: () => {}, registerEvent: () => {}, register: () => {} },
        span(md) { const s = document.createElement('span'); s.innerHTML = md; this.container.appendChild(s); }
    };
    const app = {
        vault: { read: async () => '' },
        plugins: { plugins: { dataview: { api: { page: () => current } } } },
        metadataCache: {}
    };
    const pu = new window.IntegratedPartialUpdate({
        dv, pages: [initialPage], buildRowCells, getRows: () => [tr], app, onRefresh: () => {}
    });
    return {
        pu, tr,
        setPage: (p) => { current = p; },
        rebuild: () => pu.rebuildRow(0, { path: 'n/A.md', basename: 'A', stat: {} })
    };
}

describe('SPEC-PARTIAL-UPDATE-002 슬롯 diff', () => {
    test('정의만 바뀌면 정의 슬롯만 교체 — 리드문·이미지·키워드 셀 노드는 그대로', async () => {
        const t = setup(page());
        const [td0, td1] = t.tr.querySelectorAll('td');
        const lead = td0.querySelector('.in-cell-lead');
        const img = td0.querySelector('img');
        img.setAttribute('src', 'app://loaded');           // lazy 로더가 이미 로드한 상태
        const kwSlot = td1.querySelector('.in-cell-kw');
        const oldDef = td0.querySelector('.in-cell-def');

        t.setPage(page({ 정의: '정의 **수정**' }));
        await t.rebuild();

        expect(td0.querySelector('.in-cell-def').innerHTML).toBe('정의 **수정**');
        expect(td0.querySelector('.in-cell-def')).not.toBe(oldDef);
        expect(td0.querySelector('.in-cell-lead')).toBe(lead);
        expect(td0.querySelector('img')).toBe(img);
        expect(img.getAttribute('src')).toBe('app://loaded');
        expect(td1.querySelector('.in-cell-kw')).toBe(kwSlot);
    });

    test('키워드만 바뀌면 첫 셀은 전혀 건드리지 않는다', async () => {
        const t = setup(page());
        const [td0, td1] = t.tr.querySelectorAll('td');
        const td0Children = Array.from(td0.querySelectorAll('*'));

        t.setPage(page({ 키워드: ['k1', '**k2**'] }));
        await t.rebuild();

        expect(Array.from(td0.querySelectorAll('*'))).toEqual(td0Children);
        expect(td1.querySelector('.in-cell-kw').innerHTML).toBe('k1<br>**k2**');
    });

    test('변경이 없으면 아무 노드도 교체하지 않는다', async () => {
        const t = setup(page());
        const before = Array.from(t.tr.querySelectorAll('*'));
        await t.rebuild();
        expect(Array.from(t.tr.querySelectorAll('*'))).toEqual(before);
    });

    test('슬롯 구성이 바뀌면(빈 정의 → 채움) 셀 전체를 한 번에 스왑해 내용이 정확하다', async () => {
        const t = setup(page({ 정의: '' }));
        const td0 = t.tr.querySelector('td');
        expect(td0.querySelector('.in-cell-def')).toBeNull();

        t.setPage(page({ 정의: '새 정의' }));
        await t.rebuild();

        expect(td0.querySelector('.in-cell-def').innerHTML).toBe('새 정의');
        expect(td0.querySelectorAll('.in-cell-def').length).toBe(1);
        expect(td0.querySelectorAll('.in-cell-lead').length).toBe(1);
    });

    test('연속 편집 — 캐시 기준으로 두 번째 변경도 정확히 반영', async () => {
        const t = setup(page());
        t.setPage(page({ 정의: 'v2' }));
        await t.rebuild();
        t.setPage(page({ 정의: 'v3' }));
        await t.rebuild();
        expect(t.tr.querySelector('.in-cell-def').innerHTML).toBe('v3');
    });

    test('풀 리로드로 <tr> 이 새로 생기면 옛 캐시를 쓰지 않는다', async () => {
        const t = setup(page());
        t.setPage(page({ 정의: 'v2' }));
        await t.rebuild();
        // 표가 새로 그려진 상황: 새 tr 이 옛(v1) 내용으로 렌더
        const fresh = document.createElement('tr');
        for (const md of buildRowCells(page())) {
            const td = document.createElement('td'); td.innerHTML = `<span>${md}</span>`; fresh.appendChild(td);
        }
        t.pu.getRows = () => [fresh];
        t.pu.pages[0] = page();
        t.setPage(page({ 정의: 'v2' }));   // 캐시상으로는 v2 == v2 지만 화면은 v1
        await t.rebuild();
        expect(fresh.querySelector('.in-cell-def').innerHTML).toBe('v2');
    });
});
