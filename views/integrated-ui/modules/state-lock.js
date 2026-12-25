// ============================================
// StateLock: 상태 변경 시 Race Condition 완화
//
// ⚠️ 이것은 상호배제(mutual exclusion)를 *보장하지 않는다* — 의도된 fail-open 이다.
//    (BUG-14 / 2026-07-31: 이 성질이 침묵하고 있어 문서화 + 세대 카운터 추가)
//
//    두 가지 경로에서 기존 소유자를 강제로 밀어낸다:
//      1) 'manual-click' 이 진행 중인 'auto-polling' 을 선점 (사용자 조작 우선)
//      2) timeoutMs 초과 시 강제 해제 (데드락 방지 — release 누락에도 UI 가 굳지 않게)
//    두 경우 모두 *이전 소유자의 작업이 아직 진행 중일 수 있다*. UI 스크롤 정도의
//    작업이라 치명적이지 않지만, 늦게 끝난 옛 작업이 새 상태를 덮어쓰면 안 된다.
//
//    → 그래서 acquire() 가 세대 토큰을 반환한다. 긴 await 뒤에는 isStale(token) 으로
//      자신이 아직 유효한 소유자인지 확인하고, 무효면 결과를 버려야 한다.
//      release(token) 도 stale 이면 무시되므로 남의 락을 실수로 풀지 않는다.
// ============================================

if (!window.StateLock) {
    window.StateLock = class StateLock {
        constructor() {
            this.locked = false;
            this.currentOwner = null;
            this.generation = 0;   // acquire 마다 증가 — 강제 해제된 옛 소유자 식별용
        }

        /**
         * @returns {number} 세대 토큰. isStale(token) / release(token) 에 사용.
         */
        async acquire(owner, timeoutMs = 5000) {
            const deadline = Date.now() + timeoutMs;
            while (this.locked) {
                // 수동 클릭 우선순위 - 진행 중인 작업이 자동 폴링이면 취소
                if (this.currentOwner === 'auto-polling' && owner === 'manual-click') {
                    window.ttsLog?.(`🔄 [StateLock] Manual click priority: canceling auto-polling`);
                    this.locked = false;
                    break;
                }
                if (Date.now() > deadline) {
                    // fail-open: 이전 소유자의 작업이 계속 돌고 있을 수 있음.
                    // 세대가 올라가므로 그쪽의 isStale() 이 true 가 된다.
                    console.warn(`⚠️ [StateLock] Timeout: forced release (owner=${this.currentOwner}, requester=${owner})`);
                    this.locked = false;
                    break;
                }
                await new Promise(resolve => setTimeout(resolve, 10));
            }
            this.locked = true;
            this.currentOwner = owner;
            return ++this.generation;
        }

        /** 이 토큰의 소유자가 이미 밀려났는가? (밀려났으면 작업 결과를 버릴 것) */
        isStale(token) {
            return token !== undefined && token !== this.generation;
        }

        /**
         * @param {number} [token] acquire 가 반환한 토큰. 넘기면 stale 시 no-op.
         */
        release(token) {
            if (this.isStale(token)) {
                window.ttsLog?.(`⚠️ [StateLock] stale release 무시 (token=${token}, gen=${this.generation})`);
                return false;
            }
            this.locked = false;
            this.currentOwner = null;
            return true;
        }
    };

    window.ttsLog?.('✅ [integrated-ui/state-lock] 모듈 로드 완료');
}
