// ============================================
// CategoryFilter: 통합노트 / TTS 노트의 페이지 쿼리 카테고리 시스템
// SPEC-CATEGORY-FILTER-001 (2026-05-08)
// ============================================
//
// 카테고리 5종:
//   ① 기출       : #{N}관 + #{N}응 (회차 범위 슬라이더)
//   ② 모의       : #{YEAR}모의 (여러 연도 다중 선택)
//   ③ 출제예상   : #출제예상
//   ④ 기본토픽   : #기본토픽
//   ⑤ 법_제도_가이드 : #법_제도_가이드
//
// 동작:
//   - 모두 비활성 → -#검색제외 만 적용 (모든 노트)
//   - 일부 활성 → 활성 절을 OR 결합
//   - 통합노트와 TTS 노트가 같은 localStorage 키를 공유 (한 곳에서 바꾸면 양쪽 적용)
//   - 변경은 [적용] 버튼 명시적 클릭 시 풀 리로드 트리거 (콜백)

if (!window.CategoryFilter) {

    window.CategoryFilter = {
        STORAGE_KEY: 'category_filter_v1',

        DEFAULTS: {
            // ── 범위 영역 (큰 범위 — AND/전체) ──
            전체검색:    { enabled: false },     // 활성 시 -#검색제외 만 (모든 노트). 다른 조건 무시.
            도메인:      { selected: '' },        // '' = 전체, 또는 '2_정보보안' 등 폴더명. 선택 시 카테고리와 AND.
            // ── 카테고리 영역 (OR 결합) ──
            기출:        { enabled: false, start: 130, end: 138 },
            모의:        { enabled: false, years: [] },
            출제예상:    { enabled: false },
            기본토픽:    { enabled: false },
            법제도가이드: { enabled: false },
            암기노트:    { enabled: false }
        },

        /** localStorage 에서 설정 로드 (없으면 DEFAULTS) */
        load() {
            try {
                const raw = localStorage.getItem(this.STORAGE_KEY);
                if (!raw) return this._clone(this.DEFAULTS);
                const parsed = JSON.parse(raw);
                // 누락 키는 DEFAULTS 로 보강 (스키마 진화 대응)
                const merged = this._clone(this.DEFAULTS);
                for (const k of Object.keys(merged)) {
                    if (parsed[k]) Object.assign(merged[k], parsed[k]);
                }
                return merged;
            } catch (_) {
                return this._clone(this.DEFAULTS);
            }
        },

        save(cfg) {
            try { localStorage.setItem(this.STORAGE_KEY, JSON.stringify(cfg)); } catch (_) {}
        },

        reset() {
            try { localStorage.removeItem(this.STORAGE_KEY); } catch (_) {}
        },

        _clone(o) { return JSON.parse(JSON.stringify(o)); },

        /**
         * 카테고리 6종을 OR 결합한 태그 절 빌드 (전체검색/도메인은 제외 — buildQueryString 담당).
         * @returns string ('(#... or ...)') | null (카테고리 선택 없음)
         */
        buildTagQuery(cfg) {
            const clauses = [];
            if (cfg.기출?.enabled) {
                const s = Number(cfg.기출.start) || 130;
                const e = Number(cfg.기출.end) || 138;
                const [lo, hi] = s <= e ? [s, e] : [e, s];
                for (let i = lo; i <= hi; i++) {
                    clauses.push(`#${i}관`);
                    clauses.push(`#${i}응`);
                }
            }
            if (cfg.모의?.enabled && Array.isArray(cfg.모의.years)) {
                cfg.모의.years.forEach(y => {
                    const n = Number(y);
                    if (Number.isInteger(n) && n > 1900 && n < 3000) clauses.push(`#${n}모의`);
                });
            }
            if (cfg.출제예상?.enabled) clauses.push('#출제예상');
            if (cfg.기본토픽?.enabled) clauses.push('#기본토픽');
            if (cfg.법제도가이드?.enabled) clauses.push('#법_제도_가이드');
            if (cfg.암기노트?.enabled) clauses.push('#암기노트');
            return clauses.length ? '(' + clauses.join(' or ') + ')' : null;
        },

        /**
         * 전체 Dataview 쿼리 문자열 빌드.
         * 검색 규칙:
         *   - 전체검색 ON      → "folder" and -#검색제외   (다른 조건 무시, 모든 노트)
         *   - 도메인 + 카테고리 → "folder/도메인" and -#검색제외 and (카테고리 OR)
         *   - 도메인만          → "folder/도메인" and -#검색제외   (그 도메인 전체)
         *   - 카테고리만        → "folder" and -#검색제외 and (카테고리 OR)
         *   - 아무것도 없음     → null (호출자가 빈 결과 — 모바일 성능 보호)
         * @param {Object} cfg     load() 결과
         * @param {string} folder  예: "1_Project/정보 관리 기술사"
         * @returns string | null
         */
        buildQueryString(cfg, folder) {
            const baseExclusion = '-#검색제외';

            // 1. 전체검색 우선 (다른 조건 무시)
            if (cfg.전체검색?.enabled) return `"${folder}" and ${baseExclusion}`;

            // 2. 도메인 범위 + 카테고리 OR 절
            const domain = (cfg.도메인 && cfg.도메인.selected) ? cfg.도메인.selected : '';
            const scope = domain ? `"${folder}/${domain}"` : `"${folder}"`;
            const catTag = this.buildTagQuery(cfg);  // '(#... or ...)' | null

            if (domain && catTag) return `${scope} and ${baseExclusion} and ${catTag}`;  // 도메인 AND 카테고리
            if (domain && !catTag) return `${scope} and ${baseExclusion}`;               // 도메인 전체
            if (!domain && catTag) return `${scope} and ${baseExclusion} and ${catTag}`; // 카테고리만
            return null;                                                                  // 둘 다 없음 → 0개
        },

        /** vault 에서 #YYYY모의 형식의 모든 태그 자동 스캔 */
        scanMoeYears(app) {
            try {
                const tags = app?.metadataCache?.getTags?.() || {};
                const years = [];
                Object.keys(tags).forEach(t => {
                    const m = t.match(/^#(\d{4})모의$/);
                    if (m) years.push(Number(m[1]));
                });
                return years.sort((a, b) => b - a);  // 최신순
            } catch (_) { return []; }
        },

        /** "1_Project/정보 관리 기술사" 하위의 도메인 폴더 (숫자_ prefix) 자동 스캔 */
        scanDomains(app, folder) {
            try {
                const root = app?.vault?.getAbstractFileByPath(folder);
                if (!root || !Array.isArray(root.children)) return [];
                return root.children
                    .filter(c => Array.isArray(c.children) && /^\d+_/.test(c.name))  // 폴더 + 숫자_ prefix
                    .map(c => c.name)
                    .sort((a, b) => {
                        // 숫자 prefix 순 정렬 (1_, 2_, ... 9_)
                        const na = parseInt(a, 10), nb = parseInt(b, 10);
                        return (na || 99) - (nb || 99);
                    });
            } catch (_) { return []; }
        },

        /**
         * 위젯 UI 생성. 컨테이너에 카테고리 영역 + [적용]/[기본값] 버튼 삽입.
         * onApply: [적용] 클릭 시 호출 (캘러가 풀 리로드 등 책임)
         */
        createWidget(container, onApply) {
            // 기존 위젯 제거 (재진입 대응)
            container.querySelectorAll('.cf-widget').forEach(el => el.remove());

            const cfg = this.load();
            const _app = window.app || app;
            const _folder = '1_Project/정보 관리 기술사';
            const moeYearsAvail = this.scanMoeYears(_app);
            const domainsAvail = this.scanDomains(_app, _folder);

            // 접이식 details
            const details = document.createElement('details');
            details.className = 'cf-widget';
            details.style.cssText = 'margin:8px 0;padding:8px 12px;background:var(--background-secondary);border-radius:6px;border:1px solid var(--background-modifier-border);';
            const activeCount = this._countActive(cfg);
            const summary = document.createElement('summary');
            summary.style.cssText = 'cursor:pointer;font-weight:500;user-select:none;';

            // 2026-08-20: 접힌 상태에서 "(3개 활성)" 이라고만 적혀 있어 무엇이 켜져 있는지
            // 매번 펼쳐 봐야 했다. 활성 조건을 칩으로 꺼내 접힌 채로도 읽히게 한다.
            // (칩은 표시 전용 — 이 위젯은 [적용] 을 눌러야 반영되는 모델이라
            //  칩에서 바로 끄면 화면과 실제 쿼리가 어긋난다.)
            const sTop = document.createElement('div');
            sTop.style.cssText = 'display:flex;align-items:center;gap:6px;';
            const sTitle = document.createElement('span');
            sTitle.textContent = '카테고리 필터';
            const sCount = document.createElement('span');
            sCount.style.cssText = 'margin-left:auto;font-weight:normal;font-size:12px;color:var(--text-muted);';
            sCount.textContent = activeCount === 0 ? '선택 없음 — 0개 결과' : `${activeCount}개 활성`;
            if (activeCount === 0) sCount.style.color = 'var(--text-warning, var(--text-muted))';
            sTop.append(sTitle, sCount);

            const sChips = document.createElement('div');
            sChips.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;';
            const chipCss = 'display:inline-flex;align-items:center;height:22px;padding:0 9px;'
                + 'border-radius:999px;font-size:11px;font-weight:500;white-space:nowrap;'
                + 'border:1px solid var(--interactive-accent);color:var(--interactive-accent);'
                + 'background:var(--background-modifier-hover, var(--background-primary));';
            const addChip = (text) => {
                const c = document.createElement('span');
                c.style.cssText = chipCss;
                c.textContent = text;
                sChips.appendChild(c);
            };

            if (cfg.전체검색?.enabled) {
                addChip('전체검색');
            } else {
                if (cfg.도메인?.selected) addChip(`도메인: ${cfg.도메인.selected}`);
                if (cfg.기출?.enabled) addChip(`기출 ${cfg.기출.start}~${cfg.기출.end}회`);
                if (cfg.모의?.enabled) {
                    const yrs = Array.isArray(cfg.모의.years) ? cfg.모의.years : [];
                    addChip(yrs.length ? `모의 ${yrs.join(', ')}` : '모의 (연도 미선택)');
                }
                if (cfg.출제예상?.enabled) addChip('출제예상');
                if (cfg.기본토픽?.enabled) addChip('기본토픽');
                if (cfg.법제도가이드?.enabled) addChip('법·제도·가이드');
                if (cfg.암기노트?.enabled) addChip('암기노트');
            }

            summary.append(sTop);
            if (sChips.childElementCount > 0) summary.append(sChips);
            details.appendChild(summary);
            // 자동 펼침 정책:
            //   - 활성 0개 → 펼침 (사용자가 선택해야 함 시각적 유도)
            //   - 활성 1개 이상 → 접힘 (이미 설정 끝났으니 화면 공간 절약)
            details.open = (activeCount === 0);

            const body = document.createElement('div');
            body.style.cssText = 'margin-top:10px;display:flex;flex-direction:column;gap:10px;';
            details.appendChild(body);

            // ============================================
            // 범위 영역 (강조 박스): 전체검색 + 도메인 셀렉트
            //   - 전체검색 ON → 도메인/카테고리 모두 무시
            //   - 도메인 선택 → 카테고리와 AND
            // ============================================
            const scopeBox = document.createElement('div');
            scopeBox.style.cssText = 'border:2px solid var(--interactive-accent);border-radius:6px;padding:10px 12px;background:var(--background-modifier-hover, var(--background-primary));display:flex;flex-direction:column;gap:10px;';
            const scopeTitle = document.createElement('div');
            scopeTitle.textContent = '검색 범위';
            scopeTitle.style.cssText = 'font-weight:600;font-size:13px;color:var(--interactive-accent);';
            scopeBox.appendChild(scopeTitle);

            // ⓪ 전체검색 체크박스
            const allSec = this._createSection('🌐 전체검색 (모든 노트 — 느릴 수 있음)', cfg.전체검색.enabled, (en) => {
                cfg.전체검색.enabled = en;
                // 전체검색 ON 시 도메인 셀렉트 / 카테고리 비활성 시각 표시
                _syncScopeDisable();
            });
            allSec.row.style.background = 'transparent';
            allSec.row.style.border = 'none';
            allSec.row.style.padding = '0';
            scopeBox.appendChild(allSec.row);

            // 📂 도메인 셀렉트 박스
            const domainWrap = document.createElement('label');
            domainWrap.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:13px;';
            domainWrap.append(document.createTextNode('📂 도메인'));
            const domainSelect = document.createElement('select');
            domainSelect.style.cssText = 'flex:1;padding:4px 8px;border-radius:4px;background:var(--background-primary);color:var(--text-normal);border:1px solid var(--background-modifier-border);';
            const optAll = document.createElement('option');
            optAll.value = '';
            optAll.textContent = '전체 도메인';
            domainSelect.appendChild(optAll);
            // cfg 에 저장된 selected 가 목록에 없어도 표시되도록 합집합
            const domainSet = new Set([...domainsAvail, ...(cfg.도메인.selected ? [cfg.도메인.selected] : [])]);
            [...domainSet].sort((a, b) => (parseInt(a,10)||99) - (parseInt(b,10)||99)).forEach(d => {
                const opt = document.createElement('option');
                opt.value = d;
                opt.textContent = d;
                domainSelect.appendChild(opt);
            });
            domainSelect.value = cfg.도메인.selected || '';
            domainSelect.addEventListener('change', () => { cfg.도메인.selected = domainSelect.value; });
            domainWrap.appendChild(domainSelect);
            scopeBox.appendChild(domainWrap);

            const scopeHint = document.createElement('div');
            scopeHint.style.cssText = 'font-size:11px;color:var(--text-muted);';
            scopeHint.innerHTML = '도메인 선택 시 <b>도메인 AND (아래 카테고리)</b> 로 검색. 전체검색은 모든 조건 무시.';
            scopeBox.appendChild(scopeHint);

            body.appendChild(scopeBox);

            // 카테고리 영역 제목
            const catTitle = document.createElement('div');
            catTitle.textContent = '🏷️ 카테고리 (선택 항목들을 OR 로 결합)';
            catTitle.style.cssText = 'font-weight:600;font-size:13px;color:var(--text-normal);margin-top:4px;';
            body.appendChild(catTitle);

            // 전체검색 ON 시 도메인/카테고리 비활성 시각 표시 함수
            const _syncScopeDisable = () => {
                const off = !!cfg.전체검색.enabled;
                domainSelect.disabled = off;
                domainWrap.style.opacity = off ? '0.4' : '1';
                catTitle.style.opacity = off ? '0.4' : '1';
                // 카테고리 섹션들 흐리게 (catSectionsHost 의 자식)
                if (catSectionsHost) catSectionsHost.style.opacity = off ? '0.4' : '1';
            };

            // 카테고리 섹션들을 담는 호스트 (전체검색 시 흐리게 처리용)
            const catSectionsHost = document.createElement('div');
            catSectionsHost.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
            body.appendChild(catSectionsHost);

            // ① 기출 (슬라이더)
            const gichul = this._createSection('기출', cfg.기출.enabled, (en) => cfg.기출.enabled = en);
            const gichulInner = document.createElement('div');
            gichulInner.style.cssText = 'margin-top:6px;display:flex;flex-direction:column;gap:4px;font-size:12px;';
            const startWrap = document.createElement('label');
            startWrap.style.cssText = 'display:flex;align-items:center;gap:8px;';
            const startSlider = document.createElement('input');
            startSlider.type = 'range';
            startSlider.min = '100';
            startSlider.max = '150';
            startSlider.value = String(cfg.기출.start || 130);
            startSlider.style.cssText = 'flex:1;';
            const startVal = document.createElement('span');
            startVal.textContent = startSlider.value + '회';
            startVal.style.cssText = 'min-width:46px;text-align:right;font-variant-numeric:tabular-nums;';
            startWrap.append(document.createTextNode('시작 '), startSlider, startVal);
            const endWrap = document.createElement('label');
            endWrap.style.cssText = 'display:flex;align-items:center;gap:8px;';
            const endSlider = document.createElement('input');
            endSlider.type = 'range';
            endSlider.min = '100';
            endSlider.max = '150';
            endSlider.value = String(cfg.기출.end || 138);
            endSlider.style.cssText = 'flex:1;';
            const endVal = document.createElement('span');
            endVal.textContent = endSlider.value + '회';
            endVal.style.cssText = 'min-width:46px;text-align:right;font-variant-numeric:tabular-nums;';
            endWrap.append(document.createTextNode('  끝 '), endSlider, endVal);
            const previewLine = document.createElement('div');
            previewLine.style.cssText = 'color:var(--text-muted);font-size:11px;margin-top:2px;';
            const updatePreview = () => {
                const s = Math.min(Number(startSlider.value), Number(endSlider.value));
                const e = Math.max(Number(startSlider.value), Number(endSlider.value));
                previewLine.textContent = `→ ${s}회 ~ ${e}회 (${e - s + 1}회분, 관/응 ${(e - s + 1) * 2}태그)`;
                startVal.textContent = startSlider.value + '회';
                endVal.textContent = endSlider.value + '회';
                cfg.기출.start = Number(startSlider.value);
                cfg.기출.end = Number(endSlider.value);
            };
            startSlider.addEventListener('input', updatePreview);
            endSlider.addEventListener('input', updatePreview);
            updatePreview();
            gichulInner.append(startWrap, endWrap, previewLine);
            gichul.body.appendChild(gichulInner);
            catSectionsHost.appendChild(gichul.row);

            // ② 모의 (여러 연도 체크박스)
            const moe = this._createSection('모의', cfg.모의.enabled, (en) => cfg.모의.enabled = en);
            const moeInner = document.createElement('div');
            moeInner.style.cssText = 'margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;font-size:12px;';
            // vault 에서 발견된 연도 + cfg 에 이미 있는 연도 합쳐서 표시
            const yearSet = new Set([...moeYearsAvail, ...(cfg.모의.years || [])]);
            const sortedYears = [...yearSet].sort((a, b) => b - a);
            if (sortedYears.length === 0) {
                const empty = document.createElement('span');
                empty.textContent = '(vault 에 #YYYY모의 태그 없음)';
                empty.style.cssText = 'color:var(--text-muted);font-style:italic;';
                moeInner.appendChild(empty);
            } else {
                sortedYears.forEach(y => {
                    const chip = document.createElement('label');
                    chip.style.cssText = 'display:inline-flex;align-items:center;gap:4px;padding:2px 8px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:12px;cursor:pointer;';
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.checked = (cfg.모의.years || []).includes(y);
                    cb.addEventListener('change', () => {
                        if (cb.checked) {
                            if (!cfg.모의.years.includes(y)) cfg.모의.years.push(y);
                        } else {
                            cfg.모의.years = cfg.모의.years.filter(yy => yy !== y);
                        }
                    });
                    chip.append(cb, document.createTextNode(`${y}모의`));
                    moeInner.appendChild(chip);
                });
            }
            moe.body.appendChild(moeInner);
            catSectionsHost.appendChild(moe.row);

            // ③ 출제예상 / ④ 기본토픽 / ⑤ 법_제도_가이드 / ⑥ 암기노트 (단순 체크박스)
            const simple = (key, label) => {
                const sec = this._createSection(label, cfg[key].enabled, (en) => cfg[key].enabled = en);
                catSectionsHost.appendChild(sec.row);
            };
            simple('출제예상', '출제예상');
            simple('기본토픽', '기본토픽');
            simple('법제도가이드', '법·제도·가이드');
            simple('암기노트', '암기노트');

            // 전체검색 초기 상태 반영 (도메인/카테고리 흐리게)
            _syncScopeDisable();

            // 액션 버튼
            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;padding-top:8px;border-top:1px solid var(--background-modifier-border);';
            const resetBtn = document.createElement('button');
            resetBtn.textContent = '기본값으로';
            resetBtn.type = 'button';
            resetBtn.style.cssText = 'padding:4px 10px;font-size:12px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:4px;cursor:pointer;';
            resetBtn.addEventListener('click', () => {
                this.reset();
                if (typeof onApply === 'function') onApply();
                else location.reload();
            });
            const applyBtn = document.createElement('button');
            applyBtn.textContent = '✓ 적용 (재로드)';
            applyBtn.type = 'button';
            applyBtn.style.cssText = 'padding:4px 12px;font-size:12px;background:var(--interactive-accent);color:var(--text-on-accent);border:none;border-radius:4px;cursor:pointer;font-weight:500;';
            applyBtn.addEventListener('click', () => {
                this.save(cfg);
                if (typeof onApply === 'function') onApply();
                else location.reload();
            });
            actions.append(resetBtn, applyBtn);
            body.appendChild(actions);

            container.appendChild(details);
            return details;
        },

        _createSection(label, initialEnabled, onToggle) {
            const row = document.createElement('div');
            row.style.cssText = 'border:1px solid var(--background-modifier-border);border-radius:4px;padding:8px 10px;background:var(--background-primary);';
            const head = document.createElement('label');
            head.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:500;';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = !!initialEnabled;
            cb.addEventListener('change', () => onToggle(cb.checked));
            head.append(cb, document.createTextNode(label));
            row.appendChild(head);
            const body = document.createElement('div');
            row.appendChild(body);
            return { row, body, checkbox: cb };
        },

        _countActive(cfg) {
            let n = 0;
            ['전체검색', '기출', '모의', '출제예상', '기본토픽', '법제도가이드', '암기노트'].forEach(k => {
                if (cfg[k]?.enabled) n++;
            });
            if (cfg.도메인 && cfg.도메인.selected) n++;
            return n;
        }
    };

    window.ttsLog?.('✅ [common/category-filter] 모듈 로드 완료');
}
