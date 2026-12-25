#!/bin/bash
# ============================================
# tts-proxy 재배포: 0001(/api/playlist) + 0002(tags·obsIndex) — 맥미니에서 실행
#
# - git 작업 트리/브랜치는 건드리지 않는다 (feat/tts-normalizer 를 build/ 로 꺼내 패치 적용 후 빌드).
# - 실행 중 컨테이너의 환경변수를 그대로 복제해 재기동. 교체 전 이미지는 :pre-widget-v2-<시각> 으로 백업.
# - 0002 파일은 저장소 patches/ios-widget/ 에도 복사해 보관.
#
# 사용 (맥미니 터미널):
#   bash ~/obsidian/turtlesoup0/3_Resource/obsidian/views/tts-playlist/server/deploy-server-v2.sh
# ============================================
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${REPO:-$HOME/Projects/obsidian-tts}"
PDIR="$REPO/patches/ios-widget"
PATCH1="$PDIR/0001-tts-proxy-playlist-api.patch"
PROXY_DIR="$REPO/docker/tts-proxy"
CONTAINER="obsidian-tts-proxy"
SRC_BRANCH="feat/tts-normalizer"
STAMP="$(date +%Y%m%d-%H%M%S)"
BUILD="$PDIR/build"
LOG="$PDIR/deploy-v2-$STAMP.log"
mkdir -p "$PDIR"
exec > >(tee -a "$LOG") 2>&1

step() { printf '\n▶ %s\n' "$*"; }
die()  { printf '\n❌ %s\n' "$*"; exit 1; }

step "사전 확인"
command -v docker >/dev/null || die "docker 명령이 없습니다"
command -v python3 >/dev/null || die "python3 가 없습니다"
[ -f "$PATCH1" ] || die "0001 패치가 없습니다: $PATCH1"
docker inspect "$CONTAINER" >/dev/null 2>&1 || die "컨테이너 $CONTAINER 가 없습니다"
IMAGE="$(docker inspect -f '{{.Config.Image}}' "$CONTAINER")"
PROJECT="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$CONTAINER")"
WD="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' "$CONTAINER")"
echo "이미지: $IMAGE / 프로젝트: $PROJECT / 작업 폴더: $WD"
[ "$WD" = "$PROXY_DIR" ] || die "컨테이너 작업 폴더가 예상($PROXY_DIR)과 다릅니다: $WD"

cp "$HERE/apply_0002.py" "$HERE/test_playlist_v2.py" "$PDIR/"
echo "0002 파일 보관: $PDIR"

step "현재 실행 설정 복제"
ENVF="$PROXY_DIR/.env.widget-deploy"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$CONTAINER" \
  | grep -E '^(TTS_BACKEND_URL|TTS_MODEL|TTS_TIMEOUT|TTS_MAX_RETRIES|TTS_DISABLE_INTERNAL_CACHE|TTS_NORMALIZE_ENABLED|TTS_NORMALIZE_DICT_PATH|CORS_ORIGINS)=' \
  > "$ENVF" || true
cat "$ENVF"

step "$SRC_BRANCH 소스 추출 + 0001 + 0002 적용"
rm -rf "$BUILD"; mkdir -p "$BUILD"
git -C "$REPO" archive "$SRC_BRANCH" docker/tts-proxy | tar -x -C "$BUILD"
( cd "$BUILD" && patch -p1 --forward < "$PATCH1" )
CTX="$BUILD/docker/tts-proxy"
python3 "$PDIR/apply_0002.py" "$CTX/server.py"
cp "$PDIR/test_playlist_v2.py" "$CTX/"
[ -f "$CTX/normalizer.py" ] || die "normalizer.py 누락"
grep -q "PLAYLIST_MAX_TAGS" "$CTX/server.py" || die "0002 미적용"

step "현재 이미지 백업 태그"
BACKUP="${IMAGE%%:*}:pre-widget-v2-$STAMP"
docker tag "$IMAGE" "$BACKUP"; echo "백업: $BACKUP"

step "이미지 빌드"
docker build -t "$IMAGE" "$CTX"
EXPECTED="${PROJECT}-tts-proxy"
if [ "${IMAGE%%:*}" != "$EXPECTED" ]; then docker tag "$IMAGE" "$EXPECTED"; fi

step "컨테이너 교체"
docker compose -p "$PROJECT" -f "$CTX/docker-compose.yml" --project-directory "$PROXY_DIR" \
  --env-file "$ENVF" up -d --no-build tts-proxy

step "헬스 체크"
ok=""
for _ in $(seq 1 40); do
  if curl -fsS http://localhost:5051/health >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
ROLLBACK="docker tag $BACKUP $IMAGE && docker compose -p $PROJECT -f $CTX/docker-compose.yml --project-directory $PROXY_DIR --env-file $ENVF up -d --no-build tts-proxy"
[ -n "$ok" ] || die "서버가 응답하지 않습니다 — 롤백: $ROLLBACK"
code="$(curl -s -o /dev/null -w '%{http_code}' http://localhost:5051/api/playlist)"
echo "/api/playlist → HTTP $code"
[ "$code" = "404" ] || [ "$code" = "200" ] || die "/api/playlist 응답 이상 — 롤백: $ROLLBACK"
docker exec "$CONTAINER" grep -q PLAYLIST_MAX_TAGS /app/server.py && echo "0002 포함 ✓"
docker exec "$CONTAINER" test -f /app/normalizer.py && echo "normalizer 포함 ✓"

cat <<MSG

✅ 배포 완료 (로그: $LOG)
다음: 옵시디언 설정 > 커뮤니티 플러그인에서 'TTS Playlist Sync' 를 켜면 20초 뒤 태그 포함 재생목록이 게시됩니다.

롤백:
  $ROLLBACK
MSG
