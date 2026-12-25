// ============================================
// tts-bulk: 전체 노트 TTS 일괄 생성
// 의존성: tts-core, tts-cache (serverCacheManager, offlineCacheManager)
// ============================================

if (!window._ttsBulkModuleLoaded) {
    window._ttsBulkModuleLoaded = true;

    window.bulkGenerateAllNotes = async function() {
        // 의존성 체크
        const dvObj = typeof dv !== 'undefined' ? dv : window._ttsDvObj;
        if (!dvObj) {
            alert('❌ Dataview 플러그인이 활성화되어 있지 않습니다.');
            return;
        }

        // 필수 의존성 확인
        const requiredDeps = ['serverCacheManager', 'offlineCacheManager', 'ttsPlayer', 'updateCacheStatsDisplay'];
        const missingDeps = requiredDeps.filter(dep => !window[dep]);
        if (missingDeps.length > 0) {
            alert(`❌ 필수 모듈이 로드되지 않았습니다: ${missingDeps.join(', ')}\n\n페이지를 새로고침하거나 관련 뷰 파일을 확인하세요.`);
            return;
        }

        // 2026-05-08: CategoryFilter 통합 — TTS 노트가 *현재 표시 중인 pages* 를 그대로 사용
        // (TTS 노트 본문에서 CategoryFilter 적용해 만든 결과). 사용자 직관과 일치:
        // "화면에 보이는 노트들에 대해 일괄 생성".
        let allPages = window.ttsPlayer?.state?.pages;

        // 폴백 1: ttsPlayer.state.pages 가 비어있으면 CategoryFilter 로 직접 조회
        if ((!allPages || allPages.length === 0) && window.CategoryFilter) {
            const cfg = window.CategoryFilter.load();
            const queryStr = window.CategoryFilter.buildQueryString(cfg, '1_Project/정보 관리 기술사');
            if (queryStr === null) {
                alert('생성할 노트가 없습니다.\n\n카테고리 필터에서 검색 범위를 선택한 뒤 [✓ 적용] 하고 다시 시도하세요.');
                return;
            }
            allPages = dvObj.pages(queryStr).sort(b => [b.file.folder, b.file.name], 'asc').array();
        }

        // 폴백 2 (legacy): CategoryFilter 도 없으면 옛 하드코딩 쿼리
        if (!allPages || allPages.length === 0) {
            let tagQuery = "#출제예상";
            const config = window._ttsConfig || { EXAM_RANGE: { start: 130, end: 138 } };
            const { start, end } = config.EXAM_RANGE;
            for (let i = start; i <= end; i++) {
                tagQuery += ` or #${i}관 or #${i}응`;
            }
            allPages = dvObj.pages(`"1_Project/정보 관리 기술사" and -#검색제외 and (${tagQuery})`)
                .sort(b => [b.file.folder, b.file.name], 'asc')
                .array();
        }

        if (!allPages || allPages.length === 0) {
            alert('생성할 노트가 없습니다.\n\n카테고리 필터에서 검색 범위를 선택한 뒤 [✓ 적용] 하고 다시 시도하세요.');
            return;
        }

        const totalNotes = allPages.length;
        // 현재 적용 카테고리 라벨 (사용자가 어떤 범위인지 확인 가능)
        let filterLabel = '(현재 카테고리 필터 적용 범위)';
        try {
            const cfg = window.CategoryFilter?.load?.();
            if (cfg) {
                const parts = [];
                if (cfg.전체검색?.enabled) parts.push('전체검색');
                if (cfg.기출?.enabled) parts.push(`기출 ${cfg.기출.start}~${cfg.기출.end}회`);
                if (cfg.모의?.enabled && cfg.모의.years?.length) parts.push(`모의(${cfg.모의.years.join(',')})`);
                if (cfg.출제예상?.enabled) parts.push('출제예상');
                if (cfg.기본토픽?.enabled) parts.push('기본토픽');
                if (cfg.법제도가이드?.enabled) parts.push('법·제도·가이드');
                if (cfg.암기노트?.enabled) parts.push('암기노트');
                if (parts.length) filterLabel = `[${parts.join(' + ')}]`;
            }
        } catch (_) {}
        const confirmed = confirm(
            `${filterLabel}\n` +
            `총 ${totalNotes}개 노트에 대해 TTS 를 일괄 생성하시겠습니까?\n\n` +
            `- 캐시된 노트는 자동으로 건너뜁니다\n` +
            `- 새로운 노트만 생성됩니다\n` +
            `- 진행 중 언제든지 중단 가능합니다`
        );

        if (!confirmed) return;

        // 진행 상황 UI
        // 2026-05-11: 화면 중앙 fixed 모달 → TTS 노트 안 *인라인* 패널 변경.
        //   다른 노트 작업 시 자동 숨김 (TTS 노트 dv.container 가 detached). 작업은 백그라운드 진행.
        //   완료/중단 시 옵시디언 Notice (toast) 로 결과 알림 — 다른 노트에서도 결과 확인 가능.
        // 잔존 패널 제거 (이전 일괄 생성 미완료 대비)
        document.querySelectorAll('#bulk-generation-progress').forEach(el => el.remove());

        const progressDiv = document.createElement('div');
        progressDiv.id = 'bulk-generation-progress';
        // 2026-05-12: iOS Safari 의 sticky 가 옵시디언 환경 (부모 overflow 제약) 에서 동작 안 함.
        //   → fixed 우상단 작은 패널 로 변경. 진단 토글 (top:6 right:6) 아래 (top:50) 에 280px 너비.
        //   화면 대부분이 *다른 콘텐츠* 노출 — 사용자가 다른 노트 작업 가능. 모바일/데스크탑 일관.
        progressDiv.style.cssText = 'position: fixed; top: 50px; right: 8px; width: 280px; max-width: calc(100vw - 16px); max-height: 60vh; overflow-y: auto; z-index: 9999; padding: 12px 14px; background: var(--background-secondary); border: 2px solid var(--interactive-accent); border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.3);';
        progressDiv.innerHTML = `
            <h3 style="margin: 0 0 16px 0; color: var(--text-normal); font-size: 15px;">🎙️ TTS 일괄 생성 중...</h3>
            <div style="margin-bottom: 12px;">
                <div style="font-size: 13px; color: var(--text-muted); margin-bottom: 6px;">
                    진행: <strong id="bulk-current">0</strong> / <strong id="bulk-total">${totalNotes}</strong>
                    (<strong id="bulk-percentage">0%</strong>)
                </div>
                <div style="background: var(--background-primary); height: 16px; border-radius: 8px; overflow: hidden;">
                    <div id="bulk-progress-bar" style="width: 0%; height: 100%; background: linear-gradient(90deg, var(--tts-success, #4CAF50), #8BC34A); transition: width 0.3s;"></div>
                </div>
            </div>
            <div id="bulk-current-note" style="font-size: 12px; color: var(--text-muted); margin-bottom: 4px; height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"></div>
            <div id="bulk-time-info" style="font-size: 11px; color: var(--text-faint); margin-bottom: 10px;"></div>
            <div id="bulk-stats" style="font-size: 12px; color: var(--text-muted); margin-bottom: 14px;">
                생성: <strong id="bulk-generated">0</strong> |
                동기화: <strong id="bulk-synced">0</strong> |
                건너뜀: <strong id="bulk-skipped">0</strong> |
                실패: <strong id="bulk-failed">0</strong>
            </div>
            <button id="bulk-cancel-btn" class="tts-btn tts-btn-danger" style="padding: 6px 14px;">
                ⏹ 중단
            </button>
        `;
        // fixed 라 부모 overflow 무관 — document.body 직접 부착
        document.body.appendChild(progressDiv);

        // 중단 상태 관리 (객체로 래핑하여 참조 전달)
        const cancelState = { cancelled: false, reason: null };
        const cancelBtn = document.getElementById('bulk-cancel-btn');
        if (cancelBtn) {
            cancelBtn.onclick = () => {
                cancelState.cancelled = true;
                cancelState.reason = '사용자 요청';
                cancelBtn.disabled = true;
                cancelBtn.textContent = '중단 중...';
                console.log('⏹️ 일괄 생성 중단 요청됨');
            };
        }

        let generated = 0, synced = 0, skipped = 0, failed = 0, cleaned = 0;
        const validCacheKeys = new Set();
        const bulkStartTime = Date.now();

        // UI 요소 캐싱 (null 체크 포함)
        const ui = {
            current: document.getElementById('bulk-current'),
            percentage: document.getElementById('bulk-percentage'),
            progressBar: document.getElementById('bulk-progress-bar'),
            currentNote: document.getElementById('bulk-current-note'),
            timeInfo: document.getElementById('bulk-time-info'),
            generated: document.getElementById('bulk-generated'),
            synced: document.getElementById('bulk-synced'),
            skipped: document.getElementById('bulk-skipped'),
            failed: document.getElementById('bulk-failed')
        };

        // 진행 상황 업데이트 헬퍼 함수
        const updateUI = (key, value) => {
            const el = ui[key];
            if (el) el.textContent = value;
        };

        for (let i = 0; i < allPages.length; i++) {
            if (cancelState.cancelled) {
                console.log('⏹️ 사용자 요청으로 중단됨');
                break;
            }

            const page = allPages[i];
            const noteTitle = page.file.name;

            updateUI('current', i + 1);
            updateUI('percentage', Math.round(((i + 1) / totalNotes) * 100) + '%');
            if (ui.progressBar) ui.progressBar.style.width = ((i + 1) / totalNotes * 100) + '%';
            updateUI('currentNote', noteTitle);

            // 경과 시간 및 예상 완료 시간 표시
            const elapsed = Date.now() - bulkStartTime;
            const avgPerNote = elapsed / (i + 1);
            const remaining = avgPerNote * (totalNotes - i - 1);
            const elapsedStr = Math.floor(elapsed / 1000) + '초';
            const remainingStr = remaining > 0 ? Math.floor(remaining / 1000) + '초' : '-';
            const speedStr = (1000 / avgPerNote).toFixed(1) + '개/초';
            if (ui.timeInfo) {
                ui.timeInfo.textContent = `${elapsedStr} 경과 | 예상 남은: ${remainingStr} | 속도: ${speedStr}`;
            }

            try {
                const structuredContent = window.serverCacheManager.getNoteContent(page);

                if (!structuredContent || structuredContent.trim().length === 0) {
                    skipped++;
                    updateUI('skipped', skipped);
                    continue;
                }

                const notePath = page.file.path;
                const cacheKey = await window.serverCacheManager.generateCacheKey(notePath, structuredContent);
                validCacheKeys.add(cacheKey);

                // 오프라인 캐시 확인
                let audioBlob = null;
                try {
                    audioBlob = await window.offlineCacheManager.getAudio(cacheKey);
                } catch (err) { console.debug('[Bulk] offline cache read failed:', err.message); }

                // 오프라인 캐시에 이미 있으면 완전 스킵
                if (audioBlob) {
                    skipped++;
                    updateUI('skipped', skipped);
                    continue;
                }

                // 서버 캐시 확인 → 있으면 오프라인에 동기화
                const cached = await window.serverCacheManager.getCachedAudioFromServer(cacheKey);
                if (cached?.audioBlob) {
                    try {
                        await window.offlineCacheManager.saveAudio(cacheKey, cached.audioBlob, notePath);
                        window.ttsLog?.(`📥 [Bulk] 서버→오프라인 동기화: ${noteTitle}`);
                    } catch (err) { console.debug('[Bulk] offline sync save failed:', err.message); }
                    synced++;
                    updateUI('synced', synced);
                    continue;
                }

                // TTS 생성
                audioBlob = await window.ttsPlayer.synthesize(structuredContent);

                if (!audioBlob) {
                    throw new Error('TTS 생성 실패');
                }

                // 캐시에 저장
                await window.serverCacheManager.saveAudioToServer(cacheKey, audioBlob);

                try {
                    await window.offlineCacheManager.saveAudio(cacheKey, audioBlob, notePath);
                } catch (err) { console.debug('[Bulk] offline cache save failed:', err.message); }

                generated++;
                updateUI('generated', generated);

            } catch (error) {
                console.error(`❌ [${noteTitle}]`, error);
                failed++;
                updateUI('failed', failed);
            }

            await new Promise(resolve => setTimeout(resolve, 500));
        }

        // 고아 캐시 정리: 유효하지 않은 오프라인 캐시 삭제
        if (validCacheKeys.size > 0) {
            try {
                updateUI('currentNote', '고아 캐시 정리 중...');
                const allStoredKeys = await window.offlineCacheManager.getAllKeys();
                const orphanKeys = allStoredKeys.filter(key => !validCacheKeys.has(key));

                for (const orphanKey of orphanKeys) {
                    try {
                        await window.offlineCacheManager.deleteAudio(orphanKey);
                        cleaned++;
                    } catch (err) { console.debug('[Bulk] orphan delete failed:', err.message); }
                }

                if (cleaned > 0) {
                    window.ttsLog?.(`🧹 [Bulk] 고아 캐시 ${cleaned}개 정리 완료 (전체 ${allStoredKeys.length}개 중)`);
                }
            } catch (err) {
                console.warn('⚠️ 고아 캐시 정리 실패:', err.message);
            }
        }

        // 안전한 progressDiv 제거 (인라인 패널이 어느 부모에 있든 모두 정리)
        try {
            if (progressDiv && progressDiv.parentNode) {
                progressDiv.parentNode.removeChild(progressDiv);
            }
            // 잔존 패널까지 일괄 정리
            document.querySelectorAll('#bulk-generation-progress').forEach(el => el.remove());
        } catch (err) {
            console.warn('⚠️ 진행 상황 UI 제거 실패:', err.message);
        }

        const cleanedStr = cleaned > 0 ? ` | 🧹 정리: ${cleaned}개` : '';
        const headEmoji = cancelState.cancelled ? '⏹️ 중단됨' : '🎉 완료';
        const summaryShort = `${headEmoji} — ✅ ${generated} / 📥 ${synced} / ⏭️ ${skipped} / ❌ ${failed}${cleanedStr}`;

        // 2026-05-11: alert 모달 → 옵시디언 Notice (toast). 다른 노트 작업 중에도 결과 확인 가능.
        try {
            const obs = (typeof window.require === 'function' ? window.require('obsidian') : null);
            if (obs?.Notice) {
                // 10초 표시 (사용자가 확인할 시간)
                new obs.Notice(summaryShort + '\n(상세는 콘솔)', 10000);
            } else {
                // 폴백: alert (모바일 / require 미지원 환경)
                alert(summaryShort);
            }
        } catch (_) {
            alert(summaryShort);
        }
        console.log('[TTS 일괄생성 결과]', { generated, synced, skipped, failed, cleaned, cancelled: cancelState.cancelled });

        await window.updateCacheStatsDisplay();
    };

    window.ttsLog?.('✅ [tts-ui/tts-bulk] 모듈 로드 완료');
}

// TTS 네임스페이스 등록: 가드 밖에서 항상 실행 (Dataview 리렌더링 시 재등록 보장)
if (window.TTS && window.bulkGenerateAllNotes) {
    window.TTS.bulkGenerate = window.bulkGenerateAllNotes;
    window.TTS.registerModule('bulk', { generate: window.bulkGenerateAllNotes });
}
