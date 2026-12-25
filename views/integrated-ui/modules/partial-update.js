// ============================================
// partial-update: Dataview 자동 리렌더 차단 + 행 단위 부분 갱신
// SPEC-PARTIAL-UPDATE-001 (2026-05-04, 재복원 2026-05-05)
// ============================================
//
// 목적: 통합노트가 참조하는 노트 수정 시 dataviewjs 블록 전체 재실행으로
//       스크롤 위치/SSE 자동이동 상태가 초기화되는 문제 해결.
//
// 메커니즘:
//   ① dv.component.render 를 no-op 으로 치환 → 모든 reload 경로 차단
//      (workspace.on 에 등록된 콜백은 onload 시점의 원본 maybeRefresh 라
//       그것을 직접 덮어도 등록된 참조는 살아남음. 그러나 maybeRefresh 안에서
//       this.render() 를 부르므로 render 를 덮으면 한 곳에서 모든 경로가 차단됨)
//   ② app.metadataCache.on("changed") 구독 → 변경 파일이 쿼리 범위에 있으면 해당 <tr> 만 패치
//   ③ vault.on("create|delete|rename") → 멤버십 변경 시 1회 풀 리로드 (debounce 800ms)

if (!window.IntegratedPartialUpdate) {

    // QW5: 진단 카운터 — 모듈 1회 set. OFF 시 Proxy 로 모든 set/get 무시 (CPU·메모리 0).
    if (typeof window._partialDiag === 'undefined') {
        const _diagOn = (() => {
            try { return localStorage.getItem('partial_diag') === 'true'; } catch (_) { return false; }
        })();
        if (_diagOn) {
            window._partialDiag = {
                enabled: true,
                mcChanged: 0, mcResolve: 0, vaultModify: 0, rebuilds: 0, lastFile: ''
            };
        } else {
            window._partialDiag = new Proxy({}, {
                set: () => true,
                get: (_t, key) => (key === 'enabled' ? false : 0)
            });
        }
    }

    class IntegratedPartialUpdate {
        /**
         * @param {Object} opts
         * @param {Object} opts.dv               DataviewInlineApi 인스턴스
         * @param {Array}  opts.pages            현재 쿼리 결과 (Page[])
         * @param {Function} opts.buildRowCells  (page, idx) => [col1Md, col2Md]
         * @param {Function} opts.getRows        () => HTMLTableRowElement[]
         * @param {Object} opts.app              Obsidian App
         */
        constructor({ dv, pages, buildRowCells, getRows, app, onRefresh }) {
            this.dv = dv;
            this.app = app;
            this.pages = pages;
            this.buildRowCells = buildRowCells;
            this.getRows = getRows;
            // SPEC §16: refreshIndex 시 외부 자료구조 동기화 콜백
            // (currentPageNames, autoMoveManager.rows 등)
            this.onRefresh = onRefresh;
            // 한글/특수문자 정규화 차이 대응 (NFC/NFD/NFKC/NFKD)
            this.pathToIdx = new Map();
            this.basenameToIdx = new Map();
            this._buildIndex(pages);
            // 인스턴스 라이프사이클 상태
            this.rebuildPending = new Map();
            this.fullReloadFallback = null;
            this.fullReloadDebounceTimer = null;
            this.installed = false;
        }

        /** path/basename 인덱스 등록 (재호출 가능)
         *  QW1 (2026-05-08): 4종 정규화 → 2종 (NFC/NFD) 로 축소해 메모리 60% 감소.
         *  NFKC/NFKD 매칭은 onFileChanged 의 miss 시점에 lazy 시도. */
        _buildIndex(pages) {
            const NORMS = ['NFC', 'NFD'];  // QW1: 4종 → 2종
            this.pathToIdx.clear();
            this.basenameToIdx.clear();
            pages.forEach((p, i) => {
                const rawPath = p?.file?.path;
                const rawName = p?.file?.name || p?.file?.basename;
                if (rawPath) {
                    this.pathToIdx.set(rawPath, i);
                    NORMS.forEach(form => {
                        try { this.pathToIdx.set(rawPath.normalize(form), i); } catch (_) {}
                    });
                }
                if (rawName) {
                    this.basenameToIdx.set(rawName, i);
                    NORMS.forEach(form => {
                        try { this.basenameToIdx.set(rawName.normalize(form), i); } catch (_) {}
                    });
                    if (!rawName.endsWith('.md')) {
                        const withMd = rawName + '.md';
                        this.basenameToIdx.set(withMd, i);
                        NORMS.forEach(form => {
                            try { this.basenameToIdx.set(withMd.normalize(form), i); } catch (_) {}
                        });
                    }
                }
            });
            // _partialDiag 는 최상단 QW5 초기화 — OFF 시 set 무시 (Proxy)
            window._partialDiag.firstRegPath = pages[0]?.file?.path || '';
            window._partialDiag.firstRegName = pages[0]?.file?.name || pages[0]?.file?.basename || '';
            window._partialDiag.pageCount = pages.length;
            window._partialDiag.pathMapSize = this.pathToIdx.size;
            window._partialDiag.baseMapSize = this.basenameToIdx.size;
        }

        /** 재진입 시 외부에서 호출 — 새 pages 로 인덱스 / lastMtimes 갱신 + 외부 자료구조 동기화 */
        refreshIndex(newPages, newBuildRowCells, newGetRows) {
            this.pages = newPages;
            this.lastCellMd?.clear();  // SPEC-PARTIAL-UPDATE-002: 행 순서가 바뀌면 idx 캐시 무효
            if (typeof newBuildRowCells === 'function') this.buildRowCells = newBuildRowCells;
            if (typeof newGetRows === 'function') this.getRows = newGetRows;
            this._buildIndex(newPages);
            // mtime 기준선 재설정
            if (this.lastMtimes) {
                this.lastMtimes.clear();
                newPages.forEach(p => {
                    if (p?.file?.path && p.file.mtime) {
                        this.lastMtimes.set(p.file.path, p.file.mtime);
                    }
                });
            }
            const D = window._partialDiag;
            if (D) D.refreshCount = (D.refreshCount || 0) + 1;
            // 외부 자료구조 동기화 (SPEC §16: currentPageNames, autoMoveManager.rows 등)
            if (typeof this.onRefresh === 'function') {
                try {
                    this.onRefresh(newPages);
                } catch (e) {
                    window.ttsLog?.(`⚠️ [PartialUpdate] onRefresh callback 에러: ${e.message}`);
                }
            }
        }

        /** 한글 유니코드 정규화 (NFC). macOS NFD ↔ iPad NFC sync 시 path mismatch 방지 */
        _norm(s) {
            if (!s) return s;
            try { return s.normalize('NFC'); } catch (_) { return s; }
        }

        install() {
            const renderer = this.dv?.component;
            if (!renderer || typeof renderer.render !== 'function') {
                window.ttsLog?.('⚠️ [PartialUpdate] dv.component.render 없음 - 폴백(기존 동작 유지)');
                return false;
            }
            if (renderer._integratedPartialInstalled) {
                // 2026-05-05: 이미 install 됐어도 *현재 partial 의 pages 로 인덱스 재구성*.
                // 새 partial 의 onRefresh callback 도 함께 옛 인스턴스에 이식 — 옛 callback 의
                // closure 가 보유한 *옛* DOM/manager 참조 대신 새 closure 가 새 참조 보유.
                const existing = renderer._integratedPartialInstance;
                if (existing && existing !== this) {
                    existing.onRefresh = this.onRefresh;
                    existing.refreshIndex(this.pages, this.buildRowCells, this.getRows);
                    window.ttsLog?.(`♻️ [PartialUpdate] 재진입 — pathToIdx 재구성 (${this.pages.length}개)`);
                }
                window.ttsLog?.('⚠️ [PartialUpdate] 이미 install 된 renderer - 중복 install 무시 (인덱스만 갱신)');
                return false;
            }
            renderer._integratedPartialInstalled = true;
            renderer._integratedPartialInstance = this;
            window.__integratedPartialInstance = this;  // 콘솔 검사용

            // ① 자동 리렌더 차단 — render() 자체를 no-op 으로 치환
            const originalRender = renderer.render.bind(renderer);
            this.fullReloadFallback = originalRender;
            renderer._integratedOriginalRender = originalRender;
            renderer.render = async () => {
                // no-op — 부분 갱신은 metadataCache.on('changed') 에서 직접 처리
            };
            // 방어 차원: maybeRefresh 도 덮음
            if (typeof renderer.maybeRefresh === 'function') {
                renderer.maybeRefresh = () => {};
            }

            // ② 메타캐시 + vault 구독 — registerEvent 로 묶어 unload 시 자동 정리
            // 모바일에서 'changed' 만으로 부족할 수 있어 'resolve' / vault.modify 도 폴백
            // (_partialDiag 는 모듈 최상단 QW5 초기화에서 이미 set)
            renderer.registerEvent(
                this.app.metadataCache.on('changed', (file) => {
                    window._partialDiag.mcChanged++;
                    window._partialDiag.lastFile = `ch:${file?.basename || '?'}`;
                    this.onFileChanged(file);
                })
            );
            renderer.registerEvent(
                this.app.metadataCache.on('resolve', (file) => {
                    window._partialDiag.mcResolve++;
                    // resolve 는 메타데이터 인덱싱 완료 시 — 모바일에서 changed 가 안 오면 폴백
                    this.onFileChanged(file);
                })
            );
            renderer.registerEvent(
                this.app.vault.on('modify', (file) => {
                    window._partialDiag.vaultModify++;
                    window._partialDiag.lastFile = `mod:${file?.basename || '?'}`;
                    // vault.modify 는 파일 변경 즉시 발화 — 가장 빠른 트리거
                    // 메타캐시가 늦게 인덱싱하므로 50ms throttle 안에서 잡힘
                    this.onFileChanged(file);
                })
            );

            // ③ 멤버십 변경 폴백
            renderer.registerEvent(this.app.vault.on('create', (f) => this.onMembershipChange('create', f)));
            renderer.registerEvent(this.app.vault.on('delete', (f) => this.onMembershipChange('delete', f)));
            renderer.registerEvent(this.app.vault.on('rename', (f) => this.onMembershipChange('rename', f)));

            // ④ 모바일 폴백: 외부 sync 변경 감지 (mtime 기반 폴링 + active-leaf-change)
            //    iPad 옵시디언은 sync 로 들어온 파일 변경에 metadataCache 이벤트를 발화하지 않음.
            //    file.stat.mtime 을 기억해 두고 통합노트가 active 될 때 / 주기적으로 비교.
            this.lastMtimes = new Map();
            this.pages.forEach((p, i) => {
                const mt = p?.file?.mtime;
                if (mt && p?.file?.path) this.lastMtimes.set(p.file.path, mt);
            });

            renderer.registerEvent(
                this.app.workspace.on('active-leaf-change', () => {
                    window._partialDiag.leafChange = (window._partialDiag.leafChange || 0) + 1;
                    // sync 가 끝날 약간의 여유 후 스캔
                    setTimeout(() => this.scanMtimes('leaf-change'), 500);
                })
            );

            // 주기 폴링 (QW4: 15초 → 60초) — active-leaf-change 가 주 경로,
            // 폴링은 사용자가 통합노트만 계속 보고 있을 때의 보조용. 모바일 IO 부담 4배 감소.
            this.pollInterval = setInterval(() => this.scanMtimes('poll'), 60000);
            renderer.register(() => clearInterval(this.pollInterval));

            window.__integratedForceFullReload = () => this.scheduleFullReload('manual', 0);
            window.__integratedForceMtimeScan = () => this.scanMtimes('manual');

            // BUG-16 (2026-07-31): 이 훅은 *통합노트 전용* 이다.
            // note-bootstrap.softReload 가 scope 없이 전역 훅을 잡아 쓰면
            // TTS 읽기 노트의 [✓ 적용] 이 통합노트를 재렌더시키는 크로스노트 오염이 생긴다.
            // → 'integrated' scope 로만 노출한다.
            window.TTSNoteBootstrap?.registerReloadHook?.(
                'integrated',
                () => this.scheduleFullReload('manual', 0)
            );
            renderer.register(() => window.TTSNoteBootstrap?.unregisterReloadHook?.('integrated'));

            this.installed = true;
            window.ttsLog?.('✅ [PartialUpdate] 자동 리렌더 차단 + 부분 갱신 활성화 (' + this.pathToIdx.size + '개 행)');
            return true;
        }

        async scanMtimes(reason) {
            // 중복 스캔 방지 (이전 스캔 진행 중이면 skip)
            if (this._scanInFlight) return;
            this._scanInFlight = true;
            window._partialDiag.scans = (window._partialDiag.scans || 0) + 1;
            window._partialDiag.lastScan = `${reason} ${new Date().toLocaleTimeString()}`;
            let changedCount = 0;
            try {
                const adapter = this.app.vault.adapter;
                // 청크 단위 병렬 (모바일 IO 부담 완화)
                const entries = Array.from(this.pathToIdx.entries());
                const CHUNK = 50;
                for (let i = 0; i < entries.length; i += CHUNK) {
                    const chunk = entries.slice(i, i + CHUNK);
                    await Promise.all(chunk.map(async ([path, idx]) => {
                        try {
                            // 1순위: vault.adapter.stat — 실제 파일 시스템 stat (sync 후 정확)
                            // 2순위: TFile.stat (옵시디언 내부 캐시, sync 후 stale 가능)
                            let newMt;
                            try {
                                const realStat = await adapter.stat(path);
                                newMt = realStat?.mtime;
                            } catch (_) {
                                const file = this.app.vault.getAbstractFileByPath(path);
                                newMt = file?.stat?.mtime;
                            }
                            if (!newMt) return;
                            const oldMt = this.lastMtimes.get(path);
                            if (oldMt !== newMt) {
                                this.lastMtimes.set(path, newMt);
                                if (oldMt !== undefined) {
                                    changedCount++;
                                    const file = this.app.vault.getAbstractFileByPath(path);
                                    if (file) {
                                        await this.rebuildRow(idx, file).catch(e => {
                                            window.ttsLog?.(`⚠️ [PartialUpdate] mtime scan rebuildRow 실패: ${e.message}`);
                                        });
                                    }
                                }
                            }
                        } catch (_) { /* 개별 파일 에러 무시 */ }
                    }));
                }
            } finally {
                this._scanInFlight = false;
            }
            if (changedCount > 0) {
                window._partialDiag.scanRebuilds = (window._partialDiag.scanRebuilds || 0) + changedCount;
                window.ttsLog?.(`🔍 [PartialUpdate] mtime 스캔(${reason}): ${changedCount}개 파일 변경 감지`);
            }
        }

        onFileChanged(file) {
            const D = window._partialDiag;
            D.ofcEntry = (D.ofcEntry || 0) + 1;
            if (!file?.path) {
                D.ofcNoPath = (D.ofcNoPath || 0) + 1;
                return;
            }

            // path 매칭: raw → NFC/NFD (인덱스) → NFKC/NFKD (lazy) → basename(같은 변형들)
            // QW1: 인덱스는 NFC/NFD 만 등록. NFKC/NFKD 는 fall-through 시 동적 시도.
            const NORMS = ['NFC', 'NFD', 'NFKC', 'NFKD'];
            let idx = this.pathToIdx.get(file.path);
            let matchType = 'raw';
            if (idx === undefined) {
                for (const form of NORMS) {
                    try {
                        const np = file.path.normalize(form);
                        idx = this.pathToIdx.get(np);
                        if (idx !== undefined) {
                            matchType = form.toLowerCase();
                            if (form === 'NFC') D.ofcNfcHit = (D.ofcNfcHit || 0) + 1;
                            break;
                        }
                    } catch (_) {}
                }
            }
            if (idx === undefined) {
                // basename 폴백 — 4가지 정규화 모두 시도
                idx = this.basenameToIdx.get(file.basename);
                if (idx !== undefined) matchType = 'baseRaw';
                if (idx === undefined) {
                    for (const form of NORMS) {
                        try {
                            const nb = file.basename.normalize(form);
                            idx = this.basenameToIdx.get(nb);
                            if (idx !== undefined) {
                                matchType = 'base' + form;
                                break;
                            }
                        } catch (_) {}
                    }
                }
                if (idx !== undefined) D.ofcBasenameHit = (D.ofcBasenameHit || 0) + 1;
            }

            if (idx === undefined) {
                D.ofcMiss = (D.ofcMiss || 0) + 1;
                D.lastMissPath = file.path;
                D.lastMissBase = file.basename;
                // dataview 가 그 path 를 인식하는지 확인
                try {
                    const dvP = this.app.plugins?.plugins?.dataview?.api?.page?.(file.path);
                    D.lastMissDvOk = dvP ? '✓' : '✗';
                    if (dvP?.file?.path) D.lastMissDvPath = dvP.file.path;
                } catch (_) { D.lastMissDvOk = 'err'; }

                // 진단: 같은 basename 의 등록 path 찾고 char-code 차이 표시
                try {
                    const targetBase = file.basename || '';
                    let bestMatch = null;
                    for (const [regBase] of this.basenameToIdx) {
                        // 시작 5글자 또는 끝 5글자가 같으면 후보
                        const headSame = regBase.slice(0, 5) === targetBase.slice(0, 5);
                        const tailSame = regBase.slice(-5) === targetBase.slice(-5);
                        if (headSame || tailSame) { bestMatch = regBase; break; }
                    }
                    if (bestMatch) {
                        D.lastSimReg = bestMatch;
                        D.lastSimLen = `regL=${bestMatch.length} evtL=${targetBase.length}`;
                        const minLen = Math.min(bestMatch.length, targetBase.length);
                        for (let i = 0; i < minLen; i++) {
                            const r = bestMatch.charCodeAt(i), e = targetBase.charCodeAt(i);
                            if (r !== e) {
                                D.lastCharDiff = `@${i} r=U+${r.toString(16).padStart(4,'0')} e=U+${e.toString(16).padStart(4,'0')}`;
                                break;
                            }
                        }
                        if (bestMatch.length !== targetBase.length && !D.lastCharDiff) {
                            D.lastCharDiff = `len-only: regL=${bestMatch.length} evtL=${targetBase.length}`;
                        }
                    } else {
                        D.lastSimReg = '(none-found)';
                    }
                } catch (_) {}
                return; // 쿼리 범위 밖
            }

            D.ofcHit = (D.ofcHit || 0) + 1;
            D.lastMatchType = matchType;

            // throttle key 는 idx 기반 — 같은 행이 중복 처리되지 않도록
            const throttleKey = `idx:${idx}`;
            if (this.rebuildPending.has(throttleKey)) {
                D.ofcPending = (D.ofcPending || 0) + 1;
                return;
            }
            const t = setTimeout(() => {
                this.rebuildPending.delete(throttleKey);
                this.rebuildRow(idx, file).catch(e => {
                    D.rbThrow = (D.rbThrow || 0) + 1;
                    D.lastError = e.message;
                    window.ttsLog?.(`⚠️ [PartialUpdate] rebuildRow 실패: ${e.message}`);
                });
            }, 50);
            this.rebuildPending.set(throttleKey, t);
        }

        async rebuildRow(idx, file) {
            const D = window._partialDiag;
            D.rbEntry = (D.rbEntry || 0) + 1;

            const rows = this.getRows();
            const tr = rows?.[idx];
            if (!tr) {
                D.rbNoTr = (D.rbNoTr || 0) + 1;
                return;
            }

            // ================================================================
            // 2026-05-05: iPad 외부 sync 시 dataview 인덱스 stale 해결
            //
            // dataview/index.ts:reload(file) 안에서 `cached.time < file.stat.mtime`
            // 으로 갱신 여부 판단하는데, iPad 에서 file.stat.mtime 은 옵시디언 내부
            // 캐시라 외부 sync 후 stale. 우리 mtime polling 은 vault.adapter.stat()
            // 으로 fs 직접 읽지만, dataview reload 는 stale mtime 으로 비교해 "이미
            // 최신" 이라 판단하고 인덱싱 skip → dvApi.page() 가 옛 데이터 반환.
            //
            // 해법: vault.read(file) 로 파일 강제 read → 옵시디언이 file.stat 갱신
            //       + metadataCache 'resolve' 발화 → dataview reload 가 정상 동작.
            //       작은 지연으로 인덱싱 완료 대기 후 dvApi.page() 호출.
            // ================================================================
            try {
                if (typeof file?.stat === 'object') {
                    // vault.read 가 옵시디언 내부에서 file.stat 갱신을 트리거
                    await this.app.vault.read(file);
                    D.rbForceRead = (D.rbForceRead || 0) + 1;
                }
            } catch (e) {
                D.rbReadErr = (D.rbReadErr || 0) + 1;
            }
            // dataview 인덱스 명시적 reload (비공식 API, 가드 후 호출)
            try {
                const dvIndex = this.app.plugins?.plugins?.dataview?.index;
                if (dvIndex && typeof dvIndex.reload === 'function' && typeof file?.stat === 'object') {
                    await dvIndex.reload(file);
                    D.rbForceReload = (D.rbForceReload || 0) + 1;
                }
            } catch (e) {
                D.rbReloadErr = (D.rbReloadErr || 0) + 1;
            }
            // 인덱싱 완료 대기 (microtask 한 사이클)
            await new Promise(r => setTimeout(r, 30));

            const dvApi = this.app.plugins?.plugins?.dataview?.api;
            // 4단계 page 조회: ① raw path → ② NFC path → ③ 우리 등록 path → ④ 기존 page (메타 stale 폴백)
            let newPage = dvApi?.page?.(file.path);
            if (!newPage) newPage = dvApi?.page?.(this._norm(file.path));
            if (!newPage) {
                const ourPath = this.pages[idx]?.file?.path;
                if (ourPath) newPage = dvApi?.page?.(ourPath);
            }
            if (!newPage) {
                // 최종 폴백: 기존 page 객체 재사용. 메타는 stale 일 수 있지만 셀은 다시 그림.
                D.rbStalePage = (D.rbStalePage || 0) + 1;
                newPage = this.pages[idx];
            }
            if (!newPage) {
                D.rbNoPage = (D.rbNoPage || 0) + 1;
                D.lastNoPagePath = file.path;
                window.ttsLog?.(`⚠️ [PartialUpdate] dv.api.page 결과 없음 (모든 폴백 실패): ${file.path}`);
                return;
            }

            // 진단: 키워드/리드문/정의 stale 감지 — newPage 가 정말 갱신됐는지 비교
            try {
                const oldKw = JSON.stringify(this.pages[idx]?.키워드 ?? null);
                const newKw = JSON.stringify(newPage?.키워드 ?? null);
                D.lastKwSame = (oldKw === newKw);
                if (!D.lastKwSame) D.lastKwChange = `${oldKw.slice(0, 20)}→${newKw.slice(0, 20)}`;
            } catch (_) {}

            // 2026-11-21 (SPEC-PARTIAL-UPDATE-002): 직전 셀 마크다운 — 셀/슬롯 diff 기준.
            // 캐시가 없으면 옛 page 로 다시 빌드한다 (같은 빌더라 출력이 결정적).
            if (!this.lastCellMd) this.lastCellMd = new Map();
            // 캐시는 같은 <tr> 일 때만 유효 (풀 리로드로 표가 새로 그려졌으면 무시)
            const cached = this.lastCellMd.get(idx);
            let prevCells = (cached && cached.tr === tr) ? cached.cells : null;
            if (!prevCells) {
                try { prevCells = this.buildRowCells(this.pages[idx], idx); } catch (_) { prevCells = null; }
            }

            this.pages[idx] = newPage;

            let cells;
            try {
                cells = this.buildRowCells(newPage, idx);
            } catch (e) {
                D.rbBuildErr = (D.rbBuildErr || 0) + 1;
                D.lastBuildErr = e.message;
                window.ttsLog?.(`⚠️ [PartialUpdate] buildRowCells throw: ${e.message}`);
                return;
            }

            const tds = tr.querySelectorAll('td');
            // 2026-08-20: 3단 → 2단. 이전 가드가 `< 3` 이라 2단 테이블에서는 모든 부분
            // 갱신이 조용히 no-op 이 됐다 (rbBadTds 만 올라가고 화면은 그대로).
            if (tds.length < 2) {
                D.rbBadTds = (D.rbBadTds || 0) + 1;
                D.lastBadTds = `tds=${tds.length}`;
                return;
            }

            try {
                // 2026-11-21 (SPEC-PARTIAL-UPDATE-002): 셀을 비우고 다시 그리던 방식 →
                // 바뀐 셀만, 그 안에서도 바뀐 슬롯(정의/키워드 등)만 교체.
                // 이유: td.empty() 순간 행 높이가 0 이 되고 lazy 이미지가 placeholder 로
                //       돌아가 스크롤이 튀었다. 필드 하나 고칠 때 행 전체가 깜빡이지 않게 한다.
                for (const col of [0, 1]) {
                    const md = cells[col] || '';
                    if (prevCells && (prevCells[col] || '') === md && tds[col].childNodes.length > 0) {
                        D.rbCellSkip = (D.rbCellSkip || 0) + 1;
                        continue;
                    }
                    await this._patchCell(md, tds[col], file.path);
                }
                this.lastCellMd.set(idx, { tr, cells: [cells[0] || '', cells[1] || ''] });
                D.rbCellOk = (D.rbCellOk || 0) + 1;
            } catch (e) {
                D.rbCellErr = (D.rbCellErr || 0) + 1;
                D.lastCellErr = e.message;
                window.ttsLog?.(`⚠️ [PartialUpdate] cell render throw: ${e.message}`);
                return;
            }

            window.__integratedReobserveImages?.(tr);

            D.rebuilds = (D.rebuilds || 0) + 1;
            D.lastRebuild = `${idx}:${file.basename}`;

            window.ttsLog?.(`🔄 [PartialUpdate] 행 ${idx} 갱신: ${file.basename}`);
        }

        /**
         * SPEC-PARTIAL-UPDATE-002: 화면 밖 버퍼에 렌더한 뒤 바뀐 슬롯만 교체한다.
         *   - 슬롯 구성(클래스 순서)과 슬롯 밖 골격(링크·배지)이 같으면 → 슬롯 단위 교체
         *   - 다르면 → 셀 전체를 한 번에 스왑 (빈 프레임 없음)
         *   - 이미지 슬롯은 lazy 로더가 src 를 바꾸므로 data-src 목록으로 비교
         */
        async _patchCell(md, td, sourcePath) {
            const buf = document.createElement('div');
            await this._renderMarkdownToCell(md, buf, sourcePath);

            const SEL = '.in-cell-lead, .in-cell-def, .in-cell-tags, .in-inline-media, .in-cell-kw';
            const oldSlots = Array.from(td.querySelectorAll(SEL));
            const newSlots = Array.from(buf.querySelectorAll(SEL));
            const sig = (list) => list.map(el => el.className).join('|');
            const skeleton = (root) => {
                const c = root.cloneNode(true);
                c.querySelectorAll(SEL).forEach(el => el.replaceChildren());
                return c.innerHTML;
            };
            const slotKey = (el) => el.classList.contains('in-inline-media')
                ? Array.from(el.querySelectorAll('img')).map(i => i.getAttribute('data-src') || i.getAttribute('src') || '').join('\n')
                : el.innerHTML;

            const D = window._partialDiag || {};
            if (oldSlots.length > 0 && sig(oldSlots) === sig(newSlots) && skeleton(td) === skeleton(buf)) {
                for (let i = 0; i < newSlots.length; i++) {
                    if (slotKey(oldSlots[i]) === slotKey(newSlots[i])) continue;
                    oldSlots[i].replaceWith(newSlots[i]);
                    D.rbSlotSwap = (D.rbSlotSwap || 0) + 1;
                }
                return;
            }
            td.replaceChildren(...Array.from(buf.childNodes));
            D.rbCellSwap = (D.rbCellSwap || 0) + 1;
        }

        async _renderMarkdownToCell(md, td, sourcePath) {
            if (typeof td.empty === 'function') td.empty();
            else td.innerHTML = '';

            // 1순위: dv.span(md) — dv.table 이 cell 렌더링에 사용하는 바로 그 경로
            try {
                const dv = this.dv;
                if (dv && typeof dv.span === 'function') {
                    const origContainer = dv.container;
                    const origPath = dv.currentFilePath;
                    try {
                        dv.container = td;
                        if (typeof origPath === 'string') dv.currentFilePath = sourcePath || origPath;
                        dv.span(md);
                    } finally {
                        dv.container = origContainer;
                        if (typeof origPath === 'string') dv.currentFilePath = origPath;
                    }
                    return;
                }
            } catch (e) {
                window.ttsLog?.(`⚠️ [PartialUpdate] dv.span 사용 실패: ${e.message}`);
            }

            // 2순위: Obsidian MarkdownRenderer.render
            try {
                const obs = (typeof window.require === 'function' ? window.require('obsidian') : null);
                if (obs?.MarkdownRenderer) {
                    if (typeof obs.MarkdownRenderer.render === 'function') {
                        await obs.MarkdownRenderer.render(this.app, md, td, sourcePath, this.dv.component);
                        return;
                    }
                    if (typeof obs.MarkdownRenderer.renderMarkdown === 'function') {
                        await obs.MarkdownRenderer.renderMarkdown(md, td, sourcePath, this.dv.component);
                        return;
                    }
                }
            } catch (e) {
                window.ttsLog?.(`⚠️ [PartialUpdate] MarkdownRenderer 사용 실패: ${e.message}`);
            }

            // 3순위: dv.api.renderValue
            try {
                const dvApi = this.app.plugins?.plugins?.dataview?.api;
                if (typeof dvApi?.renderValue === 'function') {
                    await dvApi.renderValue(md, td, sourcePath, this.dv.component, true);
                    return;
                }
            } catch (e) {
                window.ttsLog?.(`⚠️ [PartialUpdate] dv.api.renderValue 실패: ${e.message}`);
            }

            // 최종 폴백
            td.innerHTML = md;
        }

        onMembershipChange(reason, file) {
            if (reason === 'create' && file?.path && !file.path.startsWith('1_Project/정보 관리 기술사')) return;
            this.scheduleFullReload(reason);
        }

        scheduleFullReload(reason, delay = 800) {
            if (this.fullReloadDebounceTimer) clearTimeout(this.fullReloadDebounceTimer);
            this.fullReloadDebounceTimer = setTimeout(async () => {
                this.fullReloadDebounceTimer = null;
                window.ttsLog?.(`♻️ [PartialUpdate] 풀 리로드 트리거 (${reason})`);
                try {
                    await this.fullReloadFallback?.();
                } catch (e) {
                    window.ttsLog?.(`⚠️ [PartialUpdate] 풀 리로드 실패: ${e.message}`);
                }
            }, delay);
        }
    }

    window.IntegratedPartialUpdate = IntegratedPartialUpdate;
    window.ttsLog?.('✅ [partial-update] 모듈 로드 완료');
}
