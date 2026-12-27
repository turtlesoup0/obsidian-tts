#!/bin/bash
# renew.sh 를 매일 21:17 + 로그인/깨어날 때 실행하는 LaunchAgent 등록
# (맥북은 잠자기가 잦아 새벽 실행 대신 저녁 + 로그인 시점으로 잡음)
# 해제: bash install-autorenew.sh --uninstall
set -euo pipefail
LABEL="com.turtlesoup0.ttsplayer.renew"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/renew.sh"
if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"; echo "해제 완료"; exit 0
fi
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$SCRIPT</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>17</integer></dict>
  <key>RunAtLoad</key><true/>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "등록 완료: 로그인 시 + 매일 21:17 확인, 만료 7일 전부터 재설치 (로그: $(dirname "$SCRIPT")/renew.log)"
