// ============================================
// tts-ui: UI 생성 + 사용량 표시 + 대량 생성
// v6.0.0 - UI/UX 전면 재설계 (반응형, 접이식, 터치 최적화)
// 의존성: 전체 TTS 모듈
// input: { pages, dv } - dv.pages() 결과 및 dv 객체
// ============================================

// SPEC-COLDSTART-FIX (2026-05-08): tts-engine 의 비동기 IIFE 가 dv.view 의 동기
// 평가가 끝난 후에도 진행 중인 시점에 진입 가능 → ready Promise 로 대기.
// 첫 콜드 스타트에서 ttsPlayer.state 가 아직 undefined 라 UI 가 빈 채로 끝나는
// race condition 방지. ready 가 이미 resolved 면 await 즉시 통과.
if (window._ttsPlayerReady && typeof window._ttsPlayerReady.then === 'function') {
    try {
        // 5초 타임아웃 — IIFE 가 비정상으로 영원히 안 끝나는 상황 대비
        await Promise.race([
            window._ttsPlayerReady,
            new Promise(r => setTimeout(r, 5000))
        ]);
    } catch (_) { /* await 실패해도 아래 reader 검사로 폴백 */ }
}

const reader = window.ttsPlayer?.state;
if (!reader) {
    window.ttsLog?.('⚠️ ttsPlayer.state 미초기화 - tts-ui 로드 지연');
    return;
}
const config = window.ttsConfig || {};

// dv 객체를 window에 저장 (bulk 모듈에서 참조)
window._ttsDvObj = typeof dv !== 'undefined' ? dv : null;

// CONFIG를 window에 저장 (bulk 모듈에서 참조)
if (input?.CONFIG) {
    window._ttsConfig = input.CONFIG;
}

// 모듈 로드 (SMELL-01: tts-core 의 단일 로더 사용, 미로드 시 인라인 폴백)
const _loadVaultModule = window.TTS?.loadVaultModule
    ? (path) => window.TTS.loadVaultModule(path, 'tts-ui')
    : async (path) => {
        try {
            const file = app.vault.getAbstractFileByPath(path);
            if (file) new Function(await app.vault.read(file))();
            else console.warn(`⚠️ [tts-ui] 모듈 파일 없음: ${path}`);
        } catch(e) {
            console.warn(`⚠️ [tts-ui] 모듈 로드 실패 (무시): ${path}`, e.message);
        }
    };
await _loadVaultModule('3_Resource/obsidian/views/tts-ui/modules/tts-styles.js');
await _loadVaultModule('3_Resource/obsidian/views/tts-ui/modules/tts-usage.js');
await _loadVaultModule('3_Resource/obsidian/views/tts-ui/modules/tts-bulk.js');

// ============================================
// 캐시 통계, 사용량 조회/표시 → modules/tts-usage.js로 추출됨
// 전체 노트 TTS 일괄 생성 → modules/tts-bulk.js로 추출됨
// ============================================

// ============================================
// UI 생성 (dv 사용)
// ============================================
const pages = input?.pages || window.ttsPlayer.state?.pages || [];

// 메인 컨테이너
// 2026-04-28: iOS 모바일에서 노트 전환 시 dv.container 가 완전히 정리되지 않아
// 이전 .tts-container 가 잔존하면 중복 ID(tts-toggle-play-pause-btn, last-played-info, note-row-N)
// 발생 → document.getElementById 가 stale 요소 반환 → 신규 UI 가 작동 안 함
dv.container.querySelectorAll('.tts-container').forEach(el => el.remove());

// SPEC-CATEGORY-FILTER-001: 위젯은 TTS 노트 본문이 *직접* 생성 (race / 빈 결과 회귀 차단)
// tts-ui 는 위젯 생성에 관여하지 않음.

const mainContainer = dv.container.createEl('div', { cls: 'tts-container' });

// ============================================
// 섹션 1: 플레이어 컨트롤 (최상단 - 가장 자주 사용)
// ============================================
const playerPanel = mainContainer.createEl('div', { cls: 'tts-panel' });

// 헤더: 타이틀 + 모드 뱃지
const headerRow = playerPanel.createEl('div', {
    attr: { style: 'display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--tts-space-sm); margin-bottom: var(--tts-space-md);' }
});

headerRow.createEl('div', {
    text: 'TTS Player v6.0.0',
    attr: { style: 'color: var(--tts-text); font-size: var(--tts-font-xl); font-weight: bold;' }
});

const modeBadgeColor = {
    'local': 'var(--tts-success)',
    'server': 'var(--tts-info)',
    'hybrid': 'var(--tts-warning)'
}[window.ttsOperationMode] || 'var(--tts-warning)';

const modeBadgeText = {
    'local': '로컬',
    'server': '서버',
    'hybrid': '하이브리드'
}[window.ttsOperationMode] || '하이브리드';

const modeBadge = headerRow.createEl('span', { cls: 'tts-badge' });
modeBadge.createEl('span', { cls: 'tts-dot', attr: { style: `background: ${modeBadgeColor};` } });
modeBadge.createEl('span', { text: modeBadgeText });

// 현재 재생 정보 + 동기화 상태
const nowPlayingBox = playerPanel.createEl('div', { cls: 'tts-glass-box' });
nowPlayingBox.id = 'last-played-info';
nowPlayingBox.style.cssText = 'margin-bottom: var(--tts-space-md); line-height: 1.5;';
window._ttsLastPlayedDiv = nowPlayingBox;

// 재생 상태에 따라 초기 표시 결정
// BUG-01: _ttsGetActiveAudio / _ttsEscapeHtml 은 tts-core 에서 정의됨.
// 이전엔 정의가 없어 _activeAudio 가 항상 undefined → "재생 중" 초기 표시 불가 + 파일명 미이스케이프.
const _escapeHtml = window._ttsEscapeHtml || (v => String(v ?? ''));
const _activeAudio = window._ttsGetActiveAudio?.();
const _isCurrentlyPlaying = !!(_activeAudio && !_activeAudio.paused && reader.isPlaying);

if (_isCurrentlyPlaying && reader.currentIndex >= 0 && reader.pages[reader.currentIndex]) {
    const currentNote = reader.pages[reader.currentIndex];
    nowPlayingBox.innerHTML = `▶️ 재생 중: <strong>[${reader.currentIndex + 1}/${reader.pages.length}]</strong> ${_escapeHtml(currentNote.file.name)}`;
} else if (reader.lastPlayedIndex >= 0 && reader.pages[reader.lastPlayedIndex]) {
    const lastNote = reader.pages[reader.lastPlayedIndex];
    const lastTimestamp = localStorage.getItem('ttsPlayer_lastPlayedTimestamp');
    const lastTime = lastTimestamp ? new Date(parseInt(lastTimestamp)).toLocaleString('ko-KR') : '';

    nowPlayingBox.innerHTML = `
        <div style="display: flex; align-items: center; gap: var(--tts-space-sm); margin-bottom: var(--tts-space-xs);">
            <strong>마지막 재생:</strong> [${reader.lastPlayedIndex + 1}/${reader.pages.length}] ${_escapeHtml(lastNote.file.name)}
        </div>
        ${lastTime ? `<small style="opacity: 0.8;">${lastTime}</small>` : ''}
    `;
} else {
    nowPlayingBox.innerHTML = `<div style="display: flex; align-items: center; gap: var(--tts-space-sm);"><strong>준비 완료</strong> - 재생 버튼을 클릭하세요</div>`;
}

// ── 재생 진행 바 ──
// 2026-08-20: 이전에는 "[42/318]" 텍스트만 있어서 *현재 노트 안에서* 어디쯤인지
// 알 수 없었다. 오디오 엘리먼트는 엔진이 cloneNode 로 갈아끼우므로 참조를 붙들지
// 않고 매 tick 마다 _ttsGetActiveAudio() 로 다시 집어온다.
const progressWrap = playerPanel.createEl('div', {
    attr: { style: 'margin-bottom: var(--tts-space-md);' }
});
progressWrap.innerHTML = `
    <div class="tts-progress"><span id="tts-progress-fill"></span></div>
    <div class="tts-progress-times">
        <span id="tts-time-cur">0:00</span><span id="tts-time-total">0:00</span>
    </div>
`;

const _fmtTime = (sec) => {
    if (!isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const r = Math.floor(sec % 60);
    return `${m}:${String(r).padStart(2, '0')}`;
};

// 노트를 다시 열면 view.js 가 재실행되므로 이전 타이머를 먼저 해제한다.
// 엘리먼트가 DOM 에서 떨어지면 스스로 멈추므로 별도 teardown 훅이 필요 없다.
if (window._ttsProgressTimer) clearInterval(window._ttsProgressTimer);
window._ttsProgressTimer = setInterval(() => {
    const fill = document.getElementById('tts-progress-fill');
    if (!fill || !fill.isConnected) {
        clearInterval(window._ttsProgressTimer);
        window._ttsProgressTimer = null;
        return;
    }
    const audio = window._ttsGetActiveAudio?.();
    const cur = audio?.currentTime ?? 0;
    const dur = audio?.duration;
    const pct = (isFinite(dur) && dur > 0) ? Math.min(100, (cur / dur) * 100) : 0;
    fill.style.width = pct + '%';
    const curEl = document.getElementById('tts-time-cur');
    const totEl = document.getElementById('tts-time-total');
    if (curEl) curEl.textContent = _fmtTime(cur);
    if (totEl) totEl.textContent = isFinite(dur) ? _fmtTime(dur) : '0:00';
}, 500);

// 동기화 상태
const syncStatusDiv = playerPanel.createEl('div', {
    cls: 'tts-status-row',
    attr: { id: 'sync-status-info' }
});
syncStatusDiv.innerHTML = `<span class="tts-dot tts-dot-ok"></span><span id="sync-status-text">서버 동기화 준비 완료</span>`;

// 재생 컨트롤 버튼들
const controlsRow = playerPanel.createEl('div', { cls: 'tts-player-controls' });

const prevBtn = controlsRow.createEl('button', { text: '이전', cls: 'tts-btn tts-btn-purple' });
prevBtn.onclick = window.ttsPlayer.previous;

const toggleBtn = controlsRow.createEl('button', {
    text: _isCurrentlyPlaying ? '⏸️ 일시정지' : '▶️ 재생',
    cls: 'tts-btn tts-btn-primary tts-play-main'
});
toggleBtn.id = 'tts-toggle-play-pause-btn';
if (_isCurrentlyPlaying) toggleBtn.style.background = 'var(--tts-warning, #FF9800)';
toggleBtn.onclick = window.ttsPlayer.togglePlayPause;
window._ttsToggleBtn = toggleBtn;

const stopBtn = controlsRow.createEl('button', { text: '정지', cls: 'tts-btn tts-btn-danger' });
stopBtn.onclick = window.ttsPlayer.stop;

const nextBtn = controlsRow.createEl('button', { text: '다음', cls: 'tts-btn tts-btn-info' });
nextBtn.onclick = window.ttsPlayer.next;

// ============================================
// 플레이백 모드 (2026-04-24 추가): 랜덤 재생 + 도메인 필터
// ============================================
const modeRow = playerPanel.createEl('div', {
    attr: { style: 'display: flex; gap: var(--tts-space-md); align-items: center; margin-top: var(--tts-space-sm); flex-wrap: wrap;' }
});

// 랜덤 재생 체크박스
const shuffleLabel = modeRow.createEl('label', {
    attr: { style: 'display: flex; align-items: center; gap: var(--tts-space-xs); cursor: pointer; color: var(--tts-text); font-size: var(--tts-font-sm);' }
});
const shuffleCheckbox = shuffleLabel.createEl('input', { attr: { type: 'checkbox', id: 'tts-shuffle-checkbox' } });
shuffleLabel.createEl('span', { text: '🔀 랜덤 재생' });

shuffleCheckbox.checked = localStorage.getItem('ttsPlayer_shuffle') === 'true';
shuffleCheckbox.onchange = function() {
    window.ttsPlayer.setShuffle(this.checked);
    localStorage.setItem('ttsPlayer_shuffle', String(this.checked));
};

// 도메인 셀렉트 라벨
modeRow.createEl('span', {
    text: '도메인:',
    attr: { style: 'color: var(--tts-text); font-size: var(--tts-font-sm); margin-left: var(--tts-space-md);' }
});

// 도메인 셀렉트박스
const domainSelect = modeRow.createEl('select', {
    attr: { id: 'tts-domain-select', style: 'padding: var(--tts-space-xs) var(--tts-space-sm); border-radius: var(--tts-radius-sm); background: var(--background-secondary); color: var(--text-normal); border: 1px solid var(--background-modifier-border); font-size: var(--tts-font-sm);' }
});
domainSelect.createEl('option', { text: '전체', attr: { value: '' } });

// 도메인 동적 추출: pages[].file.path 의 '1_Project/정보 관리 기술사/' 다음 첫 세그먼트 중 /^[1-9]_/ 매치
(function populateDomains() {
    const DOMAIN_PREFIX = '1_Project/정보 관리 기술사/';
    const srcPages = window.ttsPlayer.state.originalPages || pages || [];
    const domainSet = new Set();
    for (const p of srcPages) {
        const path = p?.file?.path;
        if (!path || !path.startsWith(DOMAIN_PREFIX)) continue;
        const firstSeg = path.slice(DOMAIN_PREFIX.length).split('/')[0];
        if (firstSeg && /^[1-9]_/.test(firstSeg)) domainSet.add(firstSeg);
    }
    Array.from(domainSet).sort().forEach(d => {
        domainSelect.createEl('option', { text: d, attr: { value: d } });
    });
})();

// localStorage 에서 이전 선택 복원
const savedDomain = localStorage.getItem('ttsPlayer_domainFilter') || '';
if (savedDomain && Array.from(domainSelect.options).some(o => o.value === savedDomain)) {
    domainSelect.value = savedDomain;
}

domainSelect.onchange = function() {
    const val = this.value;
    window.ttsPlayer.setDomainFilter(val);
    localStorage.setItem('ttsPlayer_domainFilter', val);
};

// 속도 컨트롤
const rateRow = playerPanel.createEl('div', { cls: 'tts-rate-controls' });

rateRow.createEl('span', { text: '속도', cls: 'tts-rate-label' });

// 2026-08-20: 색만 다른 3버튼 나열 → 스텝퍼(− 값 +). 현재 속도가 조작부 한가운데
// 오므로 "지금 몇 배속인지" 를 읽고 바로 조절하는 동선이 한 곳에서 끝난다.
const createRateBtn = (text, onClick, extraCls = '') => {
    const btn = rateRow.createEl('button', { text, cls: `tts-btn tts-rate-btn ${extraCls}`.trim() });
    btn.onclick = onClick;
    return btn;
};

createRateBtn('\u2212', () => {
    const currentRate = window.ttsPlayer.state?.playbackRate || 1.0;
    const newRate = Math.max(0.5, parseFloat(currentRate) - 0.1);
    window.ttsPlayer.setRate(newRate.toFixed(1));
});

rateRow.createEl('span', { text: '1.0x', cls: 'tts-rate-value', attr: { id: 'rate-display' } });

createRateBtn('+', () => {
    const currentRate = window.ttsPlayer.state?.playbackRate || 1.0;
    const newRate = Math.min(2.0, parseFloat(currentRate) + 0.1);
    window.ttsPlayer.setRate(newRate.toFixed(1));
});

createRateBtn('정속', () => {
    window.ttsPlayer.setRate('1.0');
}, 'tts-btn-quiet');

// TTS 재생성 버튼 (현재 노트)
const regenRow = playerPanel.createEl('div', { attr: { style: 'margin-top: var(--tts-space-sm);' } });
const regenBtn = regenRow.createEl('button', {
    text: '🔄 현재 노트 TTS 재생성',
    cls: 'tts-btn tts-btn-warning',
    attr: { style: 'width: 100%; font-size: var(--tts-font-sm);' }
});
regenBtn.onclick = async function() {
    const r = window.ttsPlayer.state;
    const idx = r?.currentIndex ?? r?.lastPlayedIndex ?? -1;
    if (idx < 0 || !r.pages[idx]) {
        alert('재생성할 노트가 없습니다. 먼저 노트를 재생하세요.');
        return;
    }
    const page = r.pages[idx];
    const notePath = page.file.path;
    const content = window.serverCacheManager.getNoteContent(page);
    const cacheKey = await window.serverCacheManager.generateCacheKey(notePath, content);

    if (!confirm(`"${page.file.name}" TTS를 재생성하시겠습니까?`)) return;

    try {
        regenBtn.disabled = true;
        regenBtn.textContent = '⏳ 재생성 중...';

        const result = await window.serverCacheManager.regenerateCache(
            cacheKey, page, content,
            r.apiEndpoint || window.getActiveBaseUrl() + (window.ttsConfig?.ttsEndpoint || '/api/tts-stream'),
            window.ttsConfig?.defaultVoice || 'ko-KR-SunHiNeural'
        );

        regenBtn.disabled = false;
        regenBtn.textContent = '🔄 현재 노트 TTS 재생성';
        alert(`"${page.file.name}" TTS 재생성 완료 (${(result.audioBlob.size / 1024).toFixed(1)} KB)`);

        if (window.updateCacheStatusForNote) {
            window.updateCacheStatusForNote(idx, cacheKey);
        }
    } catch (error) {
        regenBtn.disabled = false;
        regenBtn.textContent = '🔄 현재 노트 TTS 재생성';
        alert(`TTS 재생성 실패: ${error.message}`);
    }
};

// ============================================
// 섹션 2: 캐시 관리 (접이식 — 플레이어 바로 아래)
// ============================================
const cacheDetails = mainContainer.createEl('details', { cls: 'tts-collapsible' });
cacheDetails.createEl('summary', { text: '캐시 관리' });

const cacheContent = cacheDetails.createEl('div', { cls: 'tts-collapsible-content' });

const statsDiv = cacheContent.createEl('div', {
    cls: 'tts-stat-grid',
    attr: { id: 'cache-stats-content', style: 'margin-bottom: var(--tts-space-md);' }
});

// id 4종(cached-count / hit-count / miss-count / hit-rate)은 tts-usage.js 가
// 갱신하므로 이름을 그대로 유지한다. 배치만 타일 3장으로 바꿨다.
statsDiv.innerHTML = `
    <div class="tts-stat">
        <div class="tts-stat-label">히트율</div>
        <div class="tts-stat-value" id="hit-rate">0%</div>
    </div>
    <div class="tts-stat">
        <div class="tts-stat-label">총 요청</div>
        <div class="tts-stat-value" id="cached-count">0</div>
    </div>
    <div class="tts-stat">
        <div class="tts-stat-label">히트 / 미스</div>
        <div class="tts-stat-value"><span id="hit-count">0</span><small> / </small><span id="miss-count">0</span></div>
    </div>
`;

const cacheActionsDiv = cacheContent.createEl('div', { cls: 'tts-cache-actions' });

const refreshStatsBtn = cacheActionsDiv.createEl('button', { text: '통계 새로고침', cls: 'tts-btn tts-btn-primary', attr: { style: 'font-size: var(--tts-font-sm);' } });
refreshStatsBtn.onclick = () => window.updateCacheStatsDisplay?.();

const resetStatsBtn = cacheActionsDiv.createEl('button', { text: '통계 초기화', cls: 'tts-btn tts-btn-warning', attr: { style: 'font-size: var(--tts-font-sm);' } });
resetStatsBtn.onclick = function() {
    window.serverCacheManager.resetStats();
    window.updateCacheStatsDisplay?.();
    alert('캐시 통계가 초기화되었습니다.');
};

const clearOfflineBtn = cacheActionsDiv.createEl('button', { text: '오프라인 캐시 삭제', cls: 'tts-btn tts-btn-purple', attr: { style: 'font-size: var(--tts-font-sm);' } });
clearOfflineBtn.onclick = async function() {
    if (!confirm('오프라인 캐시를 모두 삭제하시겠습니까?')) return;
    try {
        const statsBefore = await window.offlineCacheManager.getCacheStats();
        await window.offlineCacheManager.clearAll();
        await window.updateCacheStatsDisplay?.();
        alert(`오프라인 캐시 ${statsBefore.count}개 (${statsBefore.totalSizeMB}MB)를 삭제했습니다.`);
    } catch (error) {
        alert(`오프라인 캐시 삭제 실패: ${error.message}`);
    }
};

const bulkGenerateBtn = cacheActionsDiv.createEl('button', { text: '전체 TTS 일괄 생성', cls: 'tts-btn tts-btn-info', attr: { style: 'font-size: var(--tts-font-sm);' } });
bulkGenerateBtn.onclick = window.bulkGenerateAllNotes;

const clearAllCacheBtn = cacheActionsDiv.createEl('button', { text: '전체 캐시 삭제', cls: 'tts-btn tts-btn-danger', attr: { style: 'font-size: var(--tts-font-sm);' } });
clearAllCacheBtn.onclick = async function() {
    if (!confirm('모든 캐시를 삭제하시겠습니까?')) return;

    const results = { server: null, offline: null };
    const useLocalEdgeTts = window.ttsEndpointConfig?.useLocalEdgeTts;
    const serverName = useLocalEdgeTts ? '로컬 Edge TTS' : 'Azure Function';

    try {
        let cacheApiEndpoint;
        if (useLocalEdgeTts && window.ttsEndpointConfig?.localEdgeTtsUrl) {
            cacheApiEndpoint = window.ttsEndpointConfig.localEdgeTtsUrl.replace(/\/api\/.*$/, '/api/cache-clear');
        } else {
            cacheApiEndpoint = window.ttsEndpointConfig.azureFunctionUrl + (config.cacheEndpoint || '/api/cache');
            cacheApiEndpoint = `${cacheApiEndpoint}-clear`;
        }

        const headers = {};
        if (!useLocalEdgeTts && window.apiKeyConfig?.usePaidApi && window.apiKeyConfig?.paidKey) {
            headers['X-Azure-Speech-Key'] = window.apiKeyConfig.paidKey;
        }

        const clearResponse = await window.fetchWithTimeout(cacheApiEndpoint, {
            method: 'DELETE', headers
        }, 15000);

        if (!clearResponse.ok) throw new Error(`HTTP ${clearResponse.status}`);
        const clearData = await clearResponse.json();
        results.server = clearData.deletedCount;
        localStorage.setItem('ttsServerCacheClearTime', Date.now().toString());
    } catch (error) {
        results.server = error.message;
        localStorage.setItem('ttsServerCacheClearTime', Date.now().toString());
    }

    try {
        const offlineStats = await window.offlineCacheManager.getCacheStats();
        await window.offlineCacheManager.clearAll();
        results.offline = offlineStats.count;
    } catch (error) {
        results.offline = error.message;
    }

    window.serverCacheManager.resetStats();
    await window.updateCacheStatsDisplay?.();

    const serverMsg = typeof results.server === 'number' ? `${results.server}개 삭제` : `실패 (${results.server})`;
    const offlineMsg = typeof results.offline === 'number' ? `${results.offline}개 삭제` : `실패 (${results.offline})`;
    alert(`캐시 삭제 결과\n\n- ${serverName}: ${serverMsg}\n- 오프라인: ${offlineMsg}`);
};

// ============================================
// 섹션 3: 노트 목록 테이블
// ============================================
const noteListHeader = mainContainer.createEl('h3', {
    text: `총 ${pages.length}개의 노트 (출제예상 + 130~137회 기출)`,
    attr: { style: 'margin: 0;' }
});

const tableDiv = mainContainer.createEl('table', { cls: 'tts-note-table' });

const thead = tableDiv.createEl('thead');
const headerTr = thead.createEl('tr');
[
    { text: '재생', cls: '', style: 'width: 50px; text-align: center;' },
    { text: '토픽', cls: 'tts-col-topic', style: '' },
    { text: '정의 (미리보기)', cls: 'tts-col-preview', style: '' },
    { text: '캐시', cls: '', style: 'width: 60px; text-align: center;' },
    { text: '관리', cls: 'tts-col-actions', style: 'width: 90px; text-align: center;' }
].forEach(col => {
    headerTr.createEl('th', {
        text: col.text,
        cls: col.cls,
        attr: { style: col.style }
    });
});

const tbody = tableDiv.createEl('tbody');

pages.forEach((p, idx) => {
    const row = tbody.createEl('tr', {
        attr: { id: `note-row-${idx}` }
    });

    // 재생 버튼
    const playCell = row.createEl('td', {
        attr: { style: 'text-align: center;' }
    });
    const playBtnItem = playCell.createEl('button', {
        text: '▶',
        cls: 'tts-btn tts-btn-primary tts-note-play-btn'
    });
    playBtnItem.onclick = function() { window.ttsPlayer.playFrom(idx); };

    // 토픽
    const topicCell = row.createEl('td', { cls: 'tts-col-topic' });
    topicCell.createEl('a', { text: p.file.name, attr: { href: p.file.path, class: 'internal-link' } });

    // 정의 미리보기
    row.createEl('td', {
        text: p.정의 ? String(p.정의).substring(0, 80) + "..." : "-",
        cls: 'tts-col-preview',
        attr: { style: 'color: var(--text-muted, #666); font-size: var(--tts-font-sm);' }
    });

    // 캐시 상태
    const cacheStatusCell = row.createEl('td', {
        attr: { style: 'text-align: center;' }
    });
    // BUG-07 (2026-07-31): text 가 attr 안에 있어 HTML 속성으로만 들어가고
    // textContent 는 설정되지 않아 캐시 컬럼이 계속 빈 칸이었음 → 최상위 옵션으로 이동
    cacheStatusCell.createEl('span', {
        text: '...',
        attr: {
            id: `cache-status-${idx}`,
            style: 'font-size: var(--tts-font-lg); cursor: help;',
            title: '캐시 상태 확인 중...'
        }
    });

    // 캐시 관리 버튼
    const actionsCell = row.createEl('td', {
        cls: 'tts-col-actions',
        attr: { style: 'text-align: center;' }
    });

    // 삭제 버튼
    const deleteCacheBtn = actionsCell.createEl('button', {
        text: '삭제',
        attr: {
            style: 'padding: 2px 6px; cursor: pointer; border: none; background: var(--tts-danger); color: white; border-radius: 3px; font-size: 11px; margin-right: 2px;',
            title: '캐시 삭제'
        }
    });
    deleteCacheBtn.onclick = async function() {
        const page = pages[idx];
        const notePath = page.file.path;
        const content = window.serverCacheManager.getNoteContent(page);
        const cacheKey = await window.serverCacheManager.generateCacheKey(notePath, content);

        const confirmed = confirm(`"${page.file.name}"의 캐시를 삭제하시겠습니까?\n\n오프라인 캐시와 서버 캐시가 모두 삭제됩니다.`);
        if (!confirmed) return;

        try {
            const result = await window.serverCacheManager.deleteCacheFromBoth(cacheKey);

            let message = `"${page.file.name}" 캐시 삭제 완료:\n`;
            if (result.offline) message += '- 오프라인 캐시 삭제됨\n';
            if (result.server) message += '- 서버 캐시 삭제됨\n';
            if (result.errors.length > 0) {
                message += '\n오류:\n' + result.errors.join('\n');
            }

            alert(message);

            if (window.updateCacheStatusForNote) {
                window.updateCacheStatusForNote(idx, cacheKey);
            } else {
                document.getElementById(`cache-status-${idx}`)?.replaceChildren('X');
            }
        } catch (error) {
            alert(`캐시 삭제 실패: ${error.message}`);
        }
    };

    // 재생성 버튼
    const regenerateCacheBtn = actionsCell.createEl('button', {
        text: '재생성',
        attr: {
            style: 'padding: 2px 6px; cursor: pointer; border: none; background: var(--tts-info); color: white; border-radius: 3px; font-size: 11px;',
            title: '캐시 재생성'
        }
    });
    regenerateCacheBtn.onclick = async function() {
        const page = pages[idx];
        const notePath = page.file.path;
        const content = window.serverCacheManager.getNoteContent(page);
        const cacheKey = await window.serverCacheManager.generateCacheKey(notePath, content);

        const confirmed = confirm(`"${page.file.name}"의 캐시를 재생성하시겠습니까?\n\n기존 캐시가 삭제되고 새로운 TTS가 생성됩니다.`);
        if (!confirmed) return;

        try {
            regenerateCacheBtn.disabled = true;
            regenerateCacheBtn.textContent = '...';
            document.getElementById(`cache-status-${idx}`)?.replaceChildren('...');

            const result = await window.serverCacheManager.regenerateCache(
                cacheKey,
                page,
                content,
                window.ttsPlayer.state?.apiEndpoint || window.getActiveBaseUrl() + (window.ttsConfig?.ttsEndpoint || '/api/tts-stream'),
                window.ttsConfig?.defaultVoice || 'ko-KR-SunHiNeural'
            );

            regenerateCacheBtn.disabled = false;
            regenerateCacheBtn.textContent = '재생성';

            let message = `"${page.file.name}" 캐시 재생성 완료:\n`;
            message += `- TTS 생성됨 (${(result.audioBlob.size / 1024).toFixed(1)} KB)`;

            alert(message);

            if (window.updateCacheStatusForNote) {
                window.updateCacheStatusForNote(idx, cacheKey);
            } else {
                document.getElementById(`cache-status-${idx}`)?.replaceChildren('OK');
            }
        } catch (error) {
            regenerateCacheBtn.disabled = false;
            regenerateCacheBtn.textContent = '재생성';
            alert(`캐시 재생성 실패: ${error.message}`);
        }
    };
});

// ============================================
// 초기 로딩
// 2026-05-04: updateAllCacheStatus() 호출 제거 — 859개 노트 진입 시 IndexedDB+HTTP
// 일괄 조회로 노트 로딩 매우 느림. 캐시 상태 표시기 ('...' 그대로) 보다 진입 속도 우선.
// 캐시 상태는 단건 작업 (재생성/삭제) 후 updateCacheStatusForNote 로 개별 갱신.
// ============================================

setTimeout(() => {
    if (window.serverCacheManager && window.serverCacheManager.stats) {
        window.updateCacheStatsDisplay?.();
    }
}, 100);

// ============================================
// 포그라운드 복귀 시 재생 상태 복원 (iOS 대응)
// dataviewjs 재실행 → DOM 재생성 후 즉시 상태 복원
// ============================================
(() => {
    const r = window.ttsPlayer.state;
    if (!r) return;

    const activeAudio = window._ttsGetActiveAudio?.();
    const wasPlaying = activeAudio && !activeAudio.paused && r.isPlaying;
    const idx = r.currentIndex;

    // 1. 재생 중인 행 하이라이트 복원
    if ((wasPlaying || r.isPlaying) && idx >= 0) {
        const row = document.getElementById(`note-row-${idx}`);
        if (row) {
            row.style.background = 'var(--tts-tint, rgba(128,128,128,.16))';
            row.style.fontWeight = 'bold';
        }
    }

    // 2. 재생/일시정지 버튼 상태 복원
    const toggleBtn = document.getElementById('tts-toggle-play-pause-btn');
    if (toggleBtn) {
        if (wasPlaying) {
            toggleBtn.textContent = '⏸️ 일시정지';
            toggleBtn.style.background = 'var(--tts-warning, #FF9800)';
        } else if (r.isPaused && r.isPlaying) {
            toggleBtn.textContent = '▶️ 재생';
            toggleBtn.style.background = '';
        }
    }

    // 3. 속도 표시 복원
    const rateDisplay = document.getElementById('rate-display');
    if (rateDisplay && r.playbackRate) {
        rateDisplay.textContent = parseFloat(r.playbackRate).toFixed(1) + 'x';
    }

    // 4. 오디오가 일시정지되었으면 재개 시도 (DOM 재빌드로 인한 중단 복구)
    if (r._wasPlayingBeforeInterruption || (r.isPlaying && !r.isPaused && !r.isStopped && activeAudio?.paused)) {
        activeAudio?.play().then(() => {
            r._wasPlayingBeforeInterruption = false;
            window.ttsLog?.('🔄 [tts-ui] DOM 재빌드 후 재생 복구 성공');
        }).catch(e => {
            window.ttsLog?.('⚠️ [tts-ui] DOM 재빌드 후 재생 복구 실패:', e.message);
        });
    }
})();

// TTS 네임스페이스 등록
if (window.TTS) {
    window.TTS.reader = window.ttsPlayer.state;
    window.TTS.stateMachine = window.audioStateMachine;
    window.TTS.watchdog = window.audioWatchdog;
    window.TTS.registerModule('ui', { version: '6.0.0' });
}

window.ttsLog('✅ [tts-ui] 모듈 로드 완료 (v6.0.0 - UI/UX 재설계)');
