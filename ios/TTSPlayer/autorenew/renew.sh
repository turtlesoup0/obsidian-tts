#!/bin/bash
# 무료(Personal Team) 서명은 7일 만료 → 매일 시도하되 마지막 설치 후 5일이 지났을 때만 재설치.
# 아이폰이 연결(같은 Wi-Fi + Xcode 네트워크 연결 허용)되어 있지 않으면 다음 날 다시 시도.
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$DIR/autorenew/last-install"
LOG="$DIR/autorenew/renew.log"
DAYS=5
{
  echo "=== $(date '+%F %T')"
  if [ -f "$STATE" ] && [ $(( $(date +%s) - $(cat "$STATE") )) -lt $(( DAYS * 86400 )) ]; then
    echo "마지막 설치 후 ${DAYS}일 미만 — 건너뜀"; exit 0
  fi
  if bash "$DIR/build-app.sh" --install; then
    date +%s > "$STATE"; echo "재설치 성공"
  else
    echo "재설치 실패 (아이폰 미연결/잠김 등) — 내일 다시 시도"
  fi
} >> "$LOG" 2>&1
# 로그는 최근 500줄만 유지
tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
