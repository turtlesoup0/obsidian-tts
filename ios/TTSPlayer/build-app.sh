#!/bin/bash
# ============================================
# 출제예상 TTS 앱 빌드
#
#   bash build-app.sh             # 프로젝트 생성 + 서명 없이 컴파일 검사 + Xcode 열기
#   bash build-app.sh --install   # 서명 빌드 후 연결된 아이폰·아이패드 모두에 설치
#   bash build-app.sh --mac       # 서명 빌드 후 이 맥의 /Applications 에 설치
#
# 팀 ID: .team-id 파일(git 제외) 또는 TEAM_ID 환경변수
# 전제: Xcode 설치, Xcode > Settings > Accounts 에 Apple ID 로그인,
#       아이폰 '개발자 모드' 켜기 + 이 맥을 신뢰.
# ============================================
set -euo pipefail
cd "$(dirname "$0")"
DD="build/DerivedData"

# 개발 도구 경로가 Command Line Tools 를 가리키면 xcodebuild 가 실패한다 → Xcode.app 을 직접 지정
if ! xcodebuild -version >/dev/null 2>&1; then
  for x in /Applications/Xcode.app /Applications/Xcode-beta.app; do
    if [ -d "$x/Contents/Developer" ]; then
      export DEVELOPER_DIR="$x/Contents/Developer"
      echo "▶ 개발 도구 경로를 $x 로 지정 (현재 기본값: $(xcode-select -p 2>/dev/null))"
      break
    fi
  done
fi
XB="${DEVELOPER_DIR:+$DEVELOPER_DIR/usr/bin/}xcodebuild"   # sudo 는 환경변수를 지우므로 경로로 지정
if ! xcodebuild -version >/dev/null 2>&1 || ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
  echo "▶ Xcode 라이선스 동의 + 최초 실행 구성요소 설치 (관리자 암호 입력 필요)"
  sudo "$XB" -license accept
  sudo "$XB" -runFirstLaunch
fi
xcodebuild -version >/dev/null 2>&1 || { echo "❌ xcodebuild 실행 실패:"; xcodebuild -version; exit 1; }
xcodebuild -version | sed -n 1p   # head 는 파이프를 먼저 닫아 pipefail 로 죽을 수 있다

# 연결된 '실제' 아이폰·아이패드의 UDID 를 한 줄에 하나씩 출력. 이름이 같은 시뮬레이터와 unavailable 기기는 제외한다.
find_devices() {
  local json; json="$(mktemp)"
  xcrun devicectl list devices --json-output "$json" >/dev/null 2>&1 || true
  python3 - "$json" <<'PY'
import json, sys
try:
    devices = json.load(open(sys.argv[1]))["result"]["devices"]
except (OSError, ValueError, KeyError):
    devices = []
for d in devices:
    hw, conn = d.get("hardwareProperties", {}), d.get("connectionProperties", {})
    if (hw.get("deviceType") in ("iPhone", "iPad") and hw.get("reality") == "physical"
            and conn.get("pairingState") == "paired"
            and conn.get("tunnelState", "unavailable") != "unavailable"):
        print(hw["udid"])
PY
  rm -f "$json"
}

# 만료 전 프로파일이 캐시에 있으면 Xcode 가 재사용해 만료일이 늘지 않을 수 있다.
# 이 앱의 프로파일만 백업으로 옮겨 새로 발급받고, 빌드가 실패하면 되돌린다.
PROFILE_DIR="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
PROFILE_BACKUP="$PWD/build/old-profiles"
stash_profiles() {
  local p id
  rm -rf "$PROFILE_BACKUP"; mkdir -p "$PROFILE_BACKUP"
  for p in "$PROFILE_DIR"/*.mobileprovision "$PROFILE_DIR"/*.provisionprofile; do   # iOS, macOS
    [ -f "$p" ] || continue
    id="$(security cms -D -i "$p" 2>/dev/null | python3 -c 'import plistlib,sys
e = plistlib.load(sys.stdin.buffer)["Entitlements"]
print(e.get("application-identifier") or e.get("com.apple.application-identifier", ""))' 2>/dev/null || true)"
    case "$id" in
      *.com.turtlesoup0.ttsplayer|*.com.turtlesoup0.ttsplayer.widget) mv "$p" "$PROFILE_BACKUP/" ;;
    esac
  done
}
restore_profiles() {
  local p
  for p in "$PROFILE_BACKUP"/*; do
    [ -f "$p" ] && mv "$p" "$PROFILE_DIR/"
  done
  return 0
}

if [ "${1:-}" = "--install" ] || [ "${1:-}" = "--mac" ]; then
  TEAM_ID="${TEAM_ID:-$(tr -d '[:space:]' < .team-id 2>/dev/null || true)}"
  [ -n "$TEAM_ID" ] || { echo "❌ 팀 ID 가 없습니다 (.team-id 파일 또는 TEAM_ID 환경변수)"; exit 1; }
fi

if [ "${1:-}" = "--install" ]; then   # 기기가 없으면 빌드 전에 바로 끝낸다
  UDIDS="$(find_devices)"
  [ -n "$UDIDS" ] || { echo "❌ 연결된 아이폰·아이패드를 찾지 못했습니다 (xcrun devicectl list devices 확인)"; exit 1; }
fi

if ! command -v xcodegen >/dev/null; then
  echo "▶ xcodegen 설치"
  brew install xcodegen
fi

echo "▶ 프로젝트 생성"
xcodegen generate

# 서명 빌드: signed_build <destination>
# 빌드 번호가 그대로면 시스템이 예전 위젯 정보를 계속 쓸 수 있어 매번 올린다
BUILD_NO="$(date +%Y%m%d.%H%M)"
signed_build() {
  xcodebuild -project TTSPlayer.xcodeproj -scheme TTSPlayer \
    -destination "$1" -derivedDataPath "$DD" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    DEVELOPMENT_TEAM="$TEAM_ID" CURRENT_PROJECT_VERSION="$BUILD_NO" build -quiet
}

# 만료 시각을 기기별로 기록 → renew.sh 가 읽는다: record_expiry <이름> <app>
record_expiry() {
  local exp; exp="$(bash autorenew/app-expiry.sh "$2")"
  mkdir -p autorenew/expires; echo "$exp" > "autorenew/expires/$1"
  echo "만료: $(date -r "$exp" '+%F %T')"
}

case "${1:-}" in
--install)
  APP="$DD/Build/Products/Debug-iphoneos/TTSPlayer.app"
  FAILED=0
  stash_profiles
  for UDID in $UDIDS; do   # 한 대가 실패해도 나머지는 계속 설치
    echo "▶ 서명 빌드 → $UDID"
    if ! signed_build "id=$UDID"; then
      restore_profiles; echo "❌ 서명 빌드 실패"; FAILED=1; continue
    fi
    echo "▶ 설치 → $UDID"
    if xcrun devicectl device install app --timeout 300 --device "$UDID" "$APP"; then
      record_expiry "$UDID" "$APP"; echo "✅ 설치 완료: $UDID"
    else
      echo "❌ 설치 실패: $UDID"; FAILED=1
    fi
  done
  exit $FAILED
  ;;
--mac)
  APP="$DD/Build/Products/Debug/TTSPlayer.app"
  # 파일 이름은 영문이어야 한다. 한글 이름이면 시스템이 위젯 확장을 등록 DB 에서 못 찾아(-10814)
  # Mac 위젯이 목록에 안 나오고 아이폰 위젯만 보인다.
  DEST="/Applications/TTSPlayer.app"
  stash_profiles
  echo "▶ 서명 빌드 → 이 맥"
  if ! signed_build "platform=macOS,arch=$(uname -m)"; then
    restore_profiles; echo "❌ 서명 빌드 실패"; exit 1
  fi
  codesign --verify --deep --strict "$APP"
  RUNNING="^$DEST/Contents/MacOS/TTSPlayer"
  WAS_RUNNING=0
  if pgrep -f "$RUNNING" >/dev/null; then
    WAS_RUNNING=1; pkill -f "$RUNNING" || true; sleep 1
  fi
  rm -rf "$DEST"; ditto "$APP" "$DEST"
  # 빌드 폴더의 사본이 위젯 목록에 중복 등록되지 않게 등록을 풀고 지운다
  LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  "$LSREG" -u "$PWD/$APP" 2>/dev/null || true
  rm -rf "$APP" "$DD/Build/Products/Debug/TTSWidgetExtension.appex"
  "$LSREG" -f -R "$DEST"
  record_expiry mac "$DEST"
  [ "$WAS_RUNNING" = 0 ] || open -g "$DEST"
  echo "✅ 설치 완료 — 바탕화면 우클릭 → 위젯 편집 → '출제예상 TTS (Mac)'"
  ;;
*)
  echo "▶ 컴파일 검사 (서명 없이, iOS·macOS)"
  for d in iOS macOS; do
    xcodebuild -project TTSPlayer.xcodeproj -scheme TTSPlayer \
      -destination "generic/platform=$d" -derivedDataPath "build/check" \
      CODE_SIGNING_ALLOWED=NO build -quiet
  done
  rm -rf build/check/Build/Products   # 서명 없는 사본이 등록되지 않게 정리
  echo "✅ 컴파일 성공"
  open TTSPlayer.xcodeproj
  echo "Xcode 에서 실행 대상을 고르고 ▶ 실행하세요 (두 타깃의 Signing & Capabilities 에서 Team 선택)."
  ;;
esac
