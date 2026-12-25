// ============================================
// kwimg-card: 토픽 노트 표준 카드 뷰
// 통합노트와 같은 2컬럼 단일 표 — [토픽(리드문·정의·해시태그·이미지) | 키워드]
// 사용 (변경 없음): dv.view("3_Resource/obsidian/views/kwimg-card", dv.current())
// ============================================
//
// 2026-08-20: 표 3개(정의 / 리드문·해시태그 / 키워드·이미지) → 2컬럼 표 1개.
//   셀 값을 문자열로 이어붙이지 않고 필드별 *슬롯 요소*에 각각 렌더한다.
//   이유 두 가지:
//     ① 이미지는 Dataview Link 객체라 템플릿 문자열에 넣으면 임베드가 깨진다.
//        슬롯에 dv.span 으로 그리면 지금까지와 똑같은 경로로 렌더된다.
//     ② 필드별 부분 갱신 단위를 유지해야 리드문만 고쳤을 때 이미지가 재렌더되지
//        않는다 (SPEC-KWIMG-PARTIAL-002 의 스크롤 점프 방지).
//
// 2026-05-08: 부분 갱신(SPEC-KWIMG-PARTIAL-001) 도입
//   ① 노트 수정 시 카드 깜빡임 제거 (셀 in-place 교체)
//   ② 노트 빠른 전환 시 옛 데이터가 잠시 표시되는 race 차단 (active file 교차 검증)

// 1) 모듈 로드 (가드 패턴, 한 번만)
const _loadModule = async (relPath, label) => {
    try {
        const _path = '3_Resource/obsidian/views/kwimg-card/modules/' + relPath;
        const _file = app.vault.getAbstractFileByPath(_path);
        if (_file) new Function(await app.vault.read(_file))();
        else console.warn(`[kwimg-card] ${label} 모듈 파일 없음:`, _path);
    } catch (e) {
        console.warn(`[kwimg-card] ${label} 모듈 로드 실패:`, e.message);
    }
};

if (!document.getElementById('kwimg-card-styles')) await _loadModule('kwimg-styles.js', 'kwimg-styles');
if (!window.KwimgPartialUpdate) await _loadModule('partial-update.js', 'partial-update');

// 2) target 노트 결정 — input / dv.current() / active file 교차 검증
//    노트 빠른 전환 시 input 또는 dv.current() 가 *옛* 노트일 수 있어
//    workspace 의 active file 과 path 가 다르면 active file 우선.
const _activeFile = app.workspace.getActiveFile();
const _activePath = _activeFile?.path;

let c = (typeof input !== "undefined" && input) || dv.current();

if (_activePath && c?.file?.path !== _activePath) {
    // input/dv.current 가 active file 와 다름 → stale 가능성 → active 기준으로 재조회
    c = dv.page(_activePath);
}
if (!c || !c.file) {
    if (_activeFile) c = dv.page(_activeFile.path);
}

// 3) 첫 렌더 — 빈 2컬럼 표를 만든 뒤 슬롯에 필드를 하나씩 그린다
if (c) {
    dv.container.className += " kwimg";
    dv.table(["토픽", "키워드"], [["", ""]]);

    // 4) 부분 갱신 install — 자동 리렌더 차단 + 메타캐시 구독 + 슬롯 생성
    if (window.KwimgPartialUpdate) {
        try {
            const partial = new window.KwimgPartialUpdate({
                dv,
                page: c,
                app,
                container: dv.container
            });
            partial.install();
            // install() 이 false 를 돌려주는 재진입 경로에서는 기존 인스턴스가
            // 소유권을 갖는다. 슬롯 생성/그리기는 실제로 살아 있는 쪽에서 해야 한다.
            const active = window.__kwimgPartialInstance || partial;
            active.registerCells();
            await active.renderAll();
        } catch (e) {
            console.warn('[kwimg-card] partial install 실패:', e.message);
        }
    } else {
        // 모듈이 없으면 최소한 값은 보이도록 폴백 (슬롯/부분갱신 없음)
        console.warn('[kwimg-card] partial-update 모듈 없음 — 단순 표로 폴백');
        dv.table(["리드문", "정의"], [[c.리드문, c.정의]]);
        dv.table(["해시태그", "키워드"], [[c.해시태그, c.키워드]]);
    }
}
