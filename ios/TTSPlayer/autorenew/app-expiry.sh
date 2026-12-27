#!/bin/bash
# 서명된 .app 의 실제 만료 시각(epoch) 출력 — 프로파일과 서명 인증서 중 먼저 끝나는 쪽
set -euo pipefail
APP="$(cd "$1" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PROFILE="$APP/embedded.mobileprovision"; [ -f "$PROFILE" ] || PROFILE="$APP/Contents/embedded.provisionprofile"   # macOS
P="$(security cms -D -i "$PROFILE" 2>/dev/null | plutil -extract ExpirationDate raw -)"
P="$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$P" +%s)"
(cd "$T" && codesign -d --extract-certificates "$APP" 2>/dev/null)
C="$(openssl x509 -inform DER -in "$T/codesign0" -noout -enddate | cut -d= -f2)"
C="$(LC_ALL=C date -j -u -f '%b %d %T %Y %Z' "$C" +%s)"
[ "$P" -lt "$C" ] && echo "$P" || echo "$C"
