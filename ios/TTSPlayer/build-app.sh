#!/bin/bash
# ============================================
# 출제예상 TTS 앱 빌드
#
#   bash build-app.sh                 # 프로젝트 생성 + 서명 없이 컴파일 검사 + Xcode 열기
#   bash build-app.sh --install     # .team-id 파일(또는 TEAM_ID 환경변수)의 팀 ID 로
#                                     # 서명 빌드 후 USB/같은 Wi-Fi 로 연결된 아이폰에 설치
#
# 전제: Xcode 설치, (설치 시) Xcode > Settings > Accounts 에 Apple ID 로그인,
#       아이폰 '개발자 모드' 켜기 + 이 맥을 신뢰.
# ============================================
set -euo pipefail
cd "$(dirname "$0")"
DD="build/DerivedData"

command -v xcodebuild >/dev/null && xcodebuild -version >/dev/null 2>&1 \
  || { echo "❌ Xcode 가 없습니다. App Store 에서 Xcode 를 설치한 뒤 다시 실행하세요."; exit 1; }

if ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
  echo "▶ Xcode 최초 실행 구성요소 설치 (관리자 암호 입력 필요)"
  sudo xcodebuild -license accept
  sudo xcodebuild -runFirstLaunch
fi

if ! command -v xcodegen >/dev/null; then
  echo "▶ xcodegen 설치"
  brew install xcodegen
fi

echo "▶ 프로젝트 생성"
xcodegen generate

echo "▶ 컴파일 검사 (서명 없이, 실제 기기용 SDK)"
xcodebuild -project TTSPlayer.xcodeproj -scheme TTSPlayer \
  -destination 'generic/platform=iOS' -derivedDataPath "$DD" \
  CODE_SIGNING_ALLOWED=NO build -quiet
echo "✅ 컴파일 성공"

if [ "${1:-}" = "--install" ]; then
  TEAM_ID="${TEAM_ID:-$(cat .team-id 2>/dev/null || true)}"
  [ -n "$TEAM_ID" ] || { echo "❌ TEAM_ID 를 지정하세요 (환경변수 또는 .team-id 파일)"; exit 1; }
  UDID="$(xcrun devicectl list devices 2>/dev/null | awk '/iPhone/ && /connected|available/ {for(i=1;i<=NF;i++) if ($i ~ /^[0-9A-F-]{25,}$/) {print $i; exit}}')"
  [ -n "$UDID" ] || { echo "❌ 연결된 아이폰을 찾지 못했습니다 (xcrun devicectl list devices 확인)"; exit 1; }
  echo "▶ 서명 빌드 → $UDID"
  xcodebuild -project TTSPlayer.xcodeproj -scheme TTSPlayer \
    -destination "id=$UDID" -derivedDataPath "$DD" -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM_ID" build -quiet
  APP="$DD/Build/Products/Debug-iphoneos/TTSPlayer.app"
  echo "▶ 설치"
  xcrun devicectl device install app --device "$UDID" "$APP"
  echo "✅ 설치 완료 — 홈 화면 길게 누르기 → 위젯 추가 → '출제예상 TTS'"
else
  open TTSPlayer.xcodeproj
  echo "Xcode 에서 두 타깃의 Signing & Capabilities → Team 을 고른 뒤 아이폰을 선택하고 ▶ 실행하세요."
fi
