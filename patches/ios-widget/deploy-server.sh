#!/bin/bash
# ============================================
# tts-proxy 에 /api/playlist 패치 배포 (iOS 위젯 앱용)
#
# - git 작업 트리/브랜치는 건드리지 않는다.
#   feat/tts-normalizer 의 docker/tts-proxy 를 build/ 로 꺼내 패치를 적용하고 그걸로 빌드.
# - 실행 중 컨테이너의 환경변수(백엔드 URL, 정규화, CORS 등)를 그대로 복제해 재기동.
# - 교체 전 현재 이미지를 :pre-widget-<시각> 태그로 백업 → 롤백 명령을 마지막에 출력.
#
# 사용: bash ~/Projects/obsidian-tts/patches/ios-widget/deploy-server.sh
# ============================================
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PATCH="$HERE/0001-tts-proxy-playlist-api.patch"
PROXY_DIR="$REPO/docker/tts-proxy"
CONTAINER="obsidian-tts-proxy"
SRC_BRANCH="feat/tts-normalizer"
STAMP="$(date +%Y%m%d-%H%M%S)"
BUILD="$HERE/build"
LOG="$HERE/deploy-$STAMP.log"
exec > >(tee -a "$LOG") 2>&1

step() { printf '\n▶ %s\n' "$*"; }
die()  { printf '\n❌ %s\n' "$*"; exit 1; }

step "사전 확인"
command -v docker >/dev/null || die "docker 명령이 없습니다"
docker inspect "$CONTAINER" >/dev/null 2>&1 || die "컨테이너 $CONTAINER 가 없습니다"
IMAGE="$(docker inspect -f '{{.Config.Image}}' "$CONTAINER")"
PROJECT="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$CONTAINER")"
WD="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' "$CONTAINER")"
echo "이미지: $IMAGE / compose 프로젝트: $PROJECT / 작업 폴더: $WD"
[ -n "$PROJECT" ] || die "compose 프로젝트 라벨이 없습니다 (compose 로 띄운 컨테이너가 아님)"
[ "$WD" = "$PROXY_DIR" ] || die "컨테이너 작업 폴더가 예상($PROXY_DIR)과 다릅니다: $WD"

step "현재 실행 설정 복제"
ENVF="$PROXY_DIR/.env.widget-deploy"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$CONTAINER" \
  | grep -E '^(TTS_BACKEND_URL|TTS_MODEL|TTS_TIMEOUT|TTS_MAX_RETRIES|TTS_DISABLE_INTERNAL_CACHE|TTS_NORMALIZE_ENABLED|TTS_NORMALIZE_DICT_PATH|CORS_ORIGINS)=' \
  > "$ENVF" || true
cat "$ENVF"

step "$SRC_BRANCH 소스 추출 + 패치 적용 → $BUILD"
rm -rf "$BUILD"; mkdir -p "$BUILD"
git -C "$REPO" archive "$SRC_BRANCH" docker/tts-proxy | tar -x -C "$BUILD"
( cd "$BUILD" && patch -p1 --forward < "$PATCH" )
CTX="$BUILD/docker/tts-proxy"
[ -f "$CTX/normalizer.py" ] || die "추출 소스에 normalizer.py 가 없습니다"
grep -q "/api/playlist" "$CTX/server.py" || die "패치가 적용되지 않았습니다"

step "현재 이미지 백업 태그"
BACKUP="${IMAGE%%:*}:pre-widget-$STAMP"
docker tag "$IMAGE" "$BACKUP"
echo "백업: $BACKUP"

step "이미지 빌드"
docker build -t "$IMAGE" "$CTX"
# compose 가 --no-build 일 때 찾는 이름(<프로젝트>-<서비스>)과 다르면 그 이름에도 태그
EXPECTED="${PROJECT}-tts-proxy"
if [ "${IMAGE%%:*}" != "$EXPECTED" ]; then docker tag "$IMAGE" "$EXPECTED"; fi

step "컨테이너 교체 (데이터 폴더·네트워크는 기존 그대로)"
docker compose -p "$PROJECT" -f "$CTX/docker-compose.yml" --project-directory "$PROXY_DIR" \
  --env-file "$ENVF" up -d --no-build tts-proxy

step "헬스 체크"
ok=""
for _ in $(seq 1 40); do
  if curl -fsS http://localhost:5051/health >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
[ -n "$ok" ] || die "서버가 응답하지 않습니다 — 아래 롤백 명령을 실행하세요:
  docker tag $BACKUP $IMAGE && docker compose -p $PROJECT -f $CTX/docker-compose.yml --project-directory $PROXY_DIR --env-file $ENVF up -d --no-build tts-proxy"
curl -fsS http://localhost:5051/health; echo
code="$(curl -s -o /dev/null -w '%{http_code}' http://localhost:5051/api/playlist)"
echo "/api/playlist → HTTP $code (404 = 아직 게시 전, 200 = 게시됨)"
[ "$code" = "404" ] || [ "$code" = "200" ] || die "/api/playlist 응답 이상"
docker exec "$CONTAINER" test -f /app/normalizer.py && echo "normalizer 포함 ✓"
pos="$(curl -s http://localhost:5051/api/playback-position)"
echo "재생 위치 유지 확인: $pos"

cat <<MSG

✅ 배포 완료 (로그: $LOG)

롤백:
  docker tag $BACKUP $IMAGE
  docker compose -p $PROJECT -f $CTX/docker-compose.yml --project-directory $PROXY_DIR --env-file $ENVF up -d --no-build tts-proxy

참고: 소스 저장소에는 아직 커밋되지 않았습니다. 영구 반영하려면 $SRC_BRANCH 에 패치를 커밋하세요.
MSG
