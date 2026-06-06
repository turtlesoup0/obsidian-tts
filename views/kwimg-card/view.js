// ============================================
// kwimg-card: 토픽 노트 표준 카드 뷰
// 정의 / 리드문·해시태그 / 키워드·이미지 표 출력
// 사용 (변경 없음): dv.view("3_Resource/obsidian/views/kwimg-card", dv.current())
// ============================================
//
// 2026-05-08: 부분 갱신(SPEC-KWIMG-PARTIAL-001) 도입
//   ① 노트 수정 시 카드 깜빡임 제거 (셀 in-place 교체)
//   ② 노트 빠른 전환 시 옛 데이터가 잠시 표시되는 race 차단 (active file 교차 검증)

// 1) 부분 갱신 모듈 자체 로드 (가드 패턴, 한 번만)
if (!window.KwimgPartialUpdate) {
    try {
        const _modPath = '3_Resource/obsidian/views/kwimg-card/modules/partial-update.js';
        const _modFile = app.vault.getAbstractFileByPath(_modPath);
        if (_modFile) {
            const _modCode = await app.vault.read(_modFile);
            new Function(_modCode)();
        } else {
            console.warn('[kwimg-card] partial-update 모듈 파일 없음:', _modPath);
        }
    } catch (e) {
        console.warn('[kwimg-card] partial-update 모듈 로드 실패:', e.message);
    }
}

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

// 3) 첫 렌더 (기존 그대로)
if (c) {
    dv.table(["정의"], [[c.정의]]);
    dv.table(["리드문", "해시태그"], [[c.리드문, c.해시태그]]);
    dv.table(["키워드", "이미지"], [[c.키워드, c.이미지]]);
    dv.container.className += " kwimg";

    // 4) 부분 갱신 install — 자동 리렌더 차단 + 메타캐시 구독
    if (window.KwimgPartialUpdate) {
        try {
            const partial = new window.KwimgPartialUpdate({
                dv,
                page: c,
                app,
                container: dv.container
            });
            partial.install();
        } catch (e) {
            console.warn('[kwimg-card] partial install 실패:', e.message);
        }
    }
}
