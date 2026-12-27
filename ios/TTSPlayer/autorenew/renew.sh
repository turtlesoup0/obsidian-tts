#!/bin/bash
# 유료 Developer Program 서명은 1년 만료 → 매일 확인하되 만료 7일 전부터 재설치.
# 인증서가 먼저 끝나면 새 인증서가 나올 때까지 매일 다시 설치한다.
# 아이폰이 연결(케이블, 또는 같은 Wi-Fi + Xcode 'Connect via network')되어 있지 않으면 다음 날 다시 시도.
export PATH="/opt/homebrew/bin:$HOME/.homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
STATE_DIR="$DIR/autorenew/expires"   # 기기별 만료 시각 (파일 이름: UDID 또는 mac)
LOG="$DIR/autorenew/renew.log"
DAYS=7
{
  echo "=== $(date '+%F %T')"
  LIMIT=$(( $(date +%s) + DAYS * 86400 ))
  MAC=0; IOS=0
  for f in "$STATE_DIR"/*; do
    [ -f "$f" ] || continue
    name="$(basename "$f")"; exp="$(cat "$f")"
    if [ "$exp" -gt "$LIMIT" ]; then echo "$name: $(date -r "$exp" '+%F') 만료 — 건너뜀"; continue; fi
    if [ "$name" = mac ]; then MAC=1; else IOS=1; fi
  done
  if [ $MAC = 1 ]; then
    bash "$DIR/build-app.sh" --mac && echo "맥 재설치 성공" || echo "맥 재설치 실패 — 다음에 다시 시도"
  fi
  if [ $IOS = 1 ]; then
    bash "$DIR/build-app.sh" --install && echo "재설치 성공" || echo "재설치 실패 (미연결/잠김 등) — 다음에 다시 시도"
  fi
} >> "$LOG" 2>&1
tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
