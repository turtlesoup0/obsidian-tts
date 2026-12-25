// ============================================
// kwimg-card/partial-update: 단일 노트 카드 부분 갱신
// SPEC-KWIMG-PARTIAL-001 (2026-05-08)
// ============================================
//
// 목적:
//   ① 노트 수정 시 dataviewjs 통째 재실행으로 발생하는 *깜빡임* 제거
//   ② 노트 빠른 전환 시 *옛 노트 데이터가 새 화면에 잠시 표시* 되는 race 차단
//
// 메커니즘:
//   - dv.component.render 를 no-op 으로 치환 → 모든 자동 reload 경로 차단
//   - metadataCache.on("changed") 구독 → file.path === targetPath 일 때만 셀 in-place 교체
//   - active-leaf-change 시 active file 와 targetPath 일치 확인 후 강제 재구성 (모바일 sync 대응)
//
// 2026-06-01: 편집 중 스크롤 점프 제거 (SPEC-KWIMG-PARTIAL-002)
//   원인: 매 편집마다 td.empty()→재렌더 시 셀 높이가 0↔복원으로 진동,
//        커서 위쪽 블록 높이 변화가 CodeMirror 스크롤 앵커를 흔들어 점프.
//   대책: ① 필드 diff — 값이 실제로 바뀐 셀만 교체 (안 바뀐 이미지 등은 미접촉)
//        ② double-buffer — 화면 밖 노드에 먼저 렌더 후 replaceChildren 로 한 번에 스왑
//                          (높이 0 중간 프레임 제거)
//        ③ dvIndex.reload/vault.read 를 모바일 한정 (데스크톱 reload 피드백 루프 차단)
//        ④ 디바운스 50→300ms (타이핑 중 끼어듦 방지)
//   - dv.span container swap 으로 첫 렌더와 동일한 markdown 처리

if (!window.KwimgPartialUpdate) {

    // 2026-08-20 (3표 → 2컬럼 단일표):
    //   이전에는 표 3개(정의 / 리드문·해시태그 / 키워드·이미지)의 td 를 필드에 매핑했다.
    //   통합노트와 같은 2컬럼 한 표로 바꾸면서, 첫 열에 네 필드가 함께 들어간다.
    //   네 값을 문자열로 이어붙이면 "바뀐 필드만 교체" 단위가 사라져 리드문만 고쳐도
    //   이미지가 다시 그려진다(SPEC-KWIMG-PARTIAL-002 가 없앴던 스크롤 점프 재발).
    //   → 셀 안에 필드별 *슬롯 요소*를 두고, 갱신 대상은 td 가 아니라 슬롯으로 잡는다.
    const SLOTS = [
        { field: '리드문',   col: 0, tag: 'span', cls: 'in-cell-lead' },
        { field: '정의',     col: 0, tag: 'span', cls: 'in-cell-def' },
        { field: '해시태그', col: 0, tag: 'span', cls: 'in-cell-tags' },
        { field: '이미지',   col: 0, tag: 'div',  cls: 'in-inline-media' },
        { field: '키워드',   col: 1, tag: 'span', cls: 'in-cell-kw' }
    ];

    class KwimgPartialUpdate {
        /**
         * @param {Object} opts
         * @param {Object} opts.dv         DataviewInlineApi
         * @param {Object} opts.page       현재 노트의 page 객체
         * @param {Object} opts.app        Obsidian App
         * @param {Element} opts.container dv.container — 카드가 그려진 영역
         */
        constructor({ dv, page, app, container }) {
            this.dv = dv;
            this.app = app;
            this.page = page;
            this.container = container;
            this.targetPath = page?.file?.path || null;
            this.installed = false;
            this.cellRefs = [];          // [{ td: HTMLElement, field: string }]
            this.fullReloadFallback = null;
            this.rebuildPending = false;
            this.lastValues = {};        // { field: valueKey } — 필드 diff 용 직전 값 캐시
        }

        /**
         * 값 → 비교용 안정 키. 변경 여부 판정에만 사용(렌더는 원본 value 로).
         * Dataview 값(문자열/숫자/배열/Link 객체 등)을 일관된 문자열로 직렬화.
         */
        _valueKey(value) {
            if (value == null) return '';
            const t = typeof value;
            if (t === 'string' || t === 'number' || t === 'boolean') return String(value);
            if (Array.isArray(value)) return value.map(v => this._valueKey(v)).join('');
            if (t === 'object') {
                // Dataview Link 객체
                if (typeof value.path === 'string') {
                    return 'L:' + value.path + '|' + (value.display ?? value.subpath ?? '');
                }
                try { return JSON.stringify(value); } catch (_) { return String(value); }
            }
            return String(value);
        }

        /** 셀 안에 필드별 슬롯을 만들고(없으면) field → 슬롯 요소로 매핑한다. */
        registerCells() {
            this.cellRefs = [];
            const table = this.container.querySelector('table.dataview.table-view-table, table.table-view-table');
            if (!table) return;
            const tds = table.querySelectorAll('tbody tr td');
            if (tds.length < 2) return;

            // Dataview 가 빈 셀에 넣은 자리표시자('-' 등)를 슬롯 최초 생성 시 한 번만 치운다
            for (const col of [0, 1]) {
                const td = tds[col];
                if (td && !td.querySelector('.in-cell-lead, .in-cell-def, .in-cell-tags, .in-inline-media, .in-cell-kw')) {
                    if (typeof td.replaceChildren === 'function') td.replaceChildren();
                    else td.innerHTML = '';
                }
            }

            for (const slot of SLOTS) {
                const td = tds[slot.col];
                if (!td) continue;
                let el = td.querySelector('.' + slot.cls);
                if (!el) {
                    el = document.createElement(slot.tag);
                    el.className = slot.cls;
                    td.appendChild(el);
                }
                this.cellRefs.push({ td: el, field: slot.field });
            }

            // 현재 page 값으로 캐시 초기화 (renderAll 이 실제 그리기를 담당)
            this.lastValues = {};
            for (const { field } of this.cellRefs) {
                this.lastValues[field] = this._valueKey(this.page?.[field]);
            }
        }

        /** 모든 슬롯을 현재 값으로 그린다 (첫 렌더용). */
        async renderAll() {
            for (const { td, field } of this.cellRefs) {
                const value = this.page?.[field];
                await this._renderCell(value, td, this.targetPath);
                this.lastValues[field] = this._valueKey(value);
            }
        }

        install() {
            const renderer = this.dv?.component;
            if (!renderer || typeof renderer.render !== 'function') {
                window.ttsLog?.('⚠️ [KwimgPartial] dv.component.render 없음 - 폴백');
                return false;
            }
            if (renderer._kwimgPartialInstalled) {
                // 재진입: 같은 renderer 가 다른 노트로 전환되었을 수 있음 → targetPath 갱신
                const existing = renderer._kwimgPartialInstance;
                if (existing && existing !== this) {
                    existing.targetPath = this.targetPath;
                    existing.page = this.page;
                    existing.container = this.container;
                    existing.dv = this.dv;
                    existing.registerCells();
                    window.ttsLog?.(`♻️ [KwimgPartial] 재진입 — targetPath=${this.targetPath}`);
                }
                return false;
            }
            renderer._kwimgPartialInstalled = true;
            renderer._kwimgPartialInstance = this;
            window.__kwimgPartialInstance = this;

            // 자동 리렌더 차단 — render() 자체를 no-op
            const originalRender = renderer.render.bind(renderer);
            this.fullReloadFallback = originalRender;
            renderer._kwimgOriginalRender = originalRender;
            renderer.render = async () => { /* no-op */ };
            if (typeof renderer.maybeRefresh === 'function') {
                renderer.maybeRefresh = () => {};
            }

            // 메타캐시 + vault 변경 구독 (registerEvent 로 unload 시 자동 정리)
            renderer.registerEvent(
                this.app.metadataCache.on('changed', (file) => this._onFileChanged(file))
            );
            renderer.registerEvent(
                this.app.metadataCache.on('resolve', (file) => this._onFileChanged(file))
            );
            renderer.registerEvent(
                this.app.vault.on('modify', (file) => this._onFileChanged(file))
            );

            // 모바일 sync 폴백: leaf change 시 강제 점검
            renderer.registerEvent(
                this.app.workspace.on('active-leaf-change', () => {
                    setTimeout(() => this._checkAndRebuild('leaf-change'), 300);
                })
            );

            this.registerCells();
            this.installed = true;
            window.ttsLog?.(`✅ [KwimgPartial] 활성화 (cells=${this.cellRefs.length}, target=${this.targetPath})`);
            return true;
        }

        _onFileChanged(file) {
            if (!file?.path || file.path !== this.targetPath) return;
            if (this.rebuildPending) return;
            this.rebuildPending = true;
            setTimeout(() => {
                this.rebuildPending = false;
                this._rebuild('changed').catch(e => {
                    window.ttsLog?.(`⚠️ [KwimgPartial] rebuild 실패: ${e.message}`);
                });
            }, 300);  // 타이핑 중 끼어들지 않도록 상향(50→300ms)
        }

        _checkAndRebuild(reason) {
            // active file 와 targetPath 가 같을 때만 재빌드 (다른 노트 화면이면 무시)
            const active = this.app.workspace.getActiveFile();
            if (!active || active.path !== this.targetPath) return;
            this._rebuild(reason).catch(() => {});
        }

        async _rebuild(reason) {
            if (!this.targetPath) return;

            // dataview 인덱스 강제 갱신 — 모바일 외부 sync 대응 전용.
            // 데스크톱 편집 중에는 reload 가 추가 changed 이벤트를 유발해
            // rebuild 피드백만 늘리므로(스크롤 점프 악화) 모바일에서만 수행.
            const isMobile = this.app.isMobile === true
                || (typeof window.Platform === 'object' && window.Platform?.isMobile === true);
            if (isMobile) {
                try {
                    const file = this.app.vault.getAbstractFileByPath(this.targetPath);
                    if (file && typeof file.stat === 'object') {
                        await this.app.vault.read(file);
                        const dvIndex = this.app.plugins?.plugins?.dataview?.index;
                        if (dvIndex && typeof dvIndex.reload === 'function') {
                            await dvIndex.reload(file);
                        }
                    }
                } catch (_) {}
                await new Promise(r => setTimeout(r, 30));
            }

            const dvApi = this.app.plugins?.plugins?.dataview?.api;
            const newPage = dvApi?.page?.(this.targetPath);
            if (!newPage) return;
            this.page = newPage;

            // 필드 diff — 값이 바뀐 셀만 교체.
            // 안 바뀐 셀(특히 이미지)은 손대지 않으므로 높이 진동/점프 없음.
            let updated = 0;
            for (const { td, field } of this.cellRefs) {
                if (!td || !td.isConnected) continue;
                const value = newPage[field];
                const key = this._valueKey(value);
                if (this.lastValues[field] === key) continue;  // 변경 없음 → 스킵
                await this._renderCell(value, td, this.targetPath);
                this.lastValues[field] = key;
                updated++;
            }
            window.ttsLog?.(`🔄 [KwimgPartial] 갱신 (${reason}): ${this.targetPath} — 셀 ${updated}개`);
        }

        async _renderCell(value, td, sourcePath) {
            // 값이 없는 필드는 슬롯을 비우고 숨긴다 — 빈 요소의 margin 이 남지 않게
            const isEmpty = value == null || value === ''
                || (Array.isArray(value) && value.length === 0);
            td.classList?.toggle('in-slot-empty', isEmpty);
            if (isEmpty) {
                if (typeof td.replaceChildren === 'function') td.replaceChildren();
                else td.innerHTML = '';
                return;
            }

            // double-buffer: 화면 밖 임시 노드(buf)에 먼저 다 그린 뒤 한 번에 스왑.
            // td.empty() 로 비우지 않으므로 "높이 0" 중간 프레임이 없어 스크롤이 안 튄다.
            const buf = document.createElement('div');
            let rendered = false;

            // 1순위: dv.span container swap — dv.table 첫 렌더와 동일한 markdown 처리
            try {
                const dv = this.dv;
                if (dv && typeof dv.span === 'function') {
                    const origContainer = dv.container;
                    const origPath = dv.currentFilePath;
                    try {
                        dv.container = buf;
                        if (typeof origPath === 'string') dv.currentFilePath = sourcePath || origPath;
                        dv.span(value);
                        rendered = true;
                    } finally {
                        dv.container = origContainer;
                        if (typeof origPath === 'string') dv.currentFilePath = origPath;
                    }
                }
            } catch (_) {}

            // 2순위: dv.api.renderValue
            if (!rendered) {
                try {
                    const dvApi = this.app.plugins?.plugins?.dataview?.api;
                    if (typeof dvApi?.renderValue === 'function') {
                        await dvApi.renderValue(value, buf, sourcePath, this.dv.component, true);
                        rendered = true;
                    }
                } catch (_) {}
            }

            // 최종 폴백
            if (!rendered) buf.innerHTML = String(value ?? '');

            // 한 번에 교체 — 빈 프레임 없이 새 노드로 스왑
            const nodes = Array.from(buf.childNodes);
            if (typeof td.replaceChildren === 'function') {
                td.replaceChildren(...nodes);
            } else {
                if (typeof td.empty === 'function') td.empty();
                else td.innerHTML = '';
                nodes.forEach(n => td.appendChild(n));
            }
        }
    }

    window.KwimgPartialUpdate = KwimgPartialUpdate;
    window.ttsLog?.('✅ [kwimg-card/partial-update] 모듈 로드 완료');
}
