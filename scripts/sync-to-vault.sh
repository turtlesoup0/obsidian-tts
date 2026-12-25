#!/bin/bash
# ============================================
# Projects → Obsidian vault 단방향 동기화
# ============================================
# Projects 가 git SoT, vault 는 Obsidian 런타임 복사본.
# Projects 에서 코드 수정/커밋 후 이 스크립트로 vault 로 내려보냄.
#
# Usage:
#   ./scripts/sync-to-vault.sh           # 실제 동기화
#   ./scripts/sync-to-vault.sh --dry-run # 변경 미리보기
#   ./scripts/sync-to-vault.sh --force   # 볼트에만 있는 수정을 버리고 덮어쓰기
#
# 볼트에 git 에 없는 수정이 있으면 멈춘다 (2026-07~12 에 볼트에서만 고친 코드를 덮어쓸 뻔함).
# ============================================

set -e

SRC="$(cd "$(dirname "$0")/.." && pwd)/views/"
DST="${VAULT_VIEWS:-$HOME/obsidian/turtlesoup0/3_Resource/obsidian/views}/"

if [ ! -d "$SRC" ]; then
    echo "❌ SRC not found: $SRC"
    exit 1
fi
if [ ! -d "$DST" ]; then
    echo "❌ DST not found: $DST"
    exit 1
fi

DRY=""
if [ "$1" = "--dry-run" ]; then
    DRY="--dry-run"
    echo "🧪 DRY RUN — 실제 파일 변경 없음"
fi

echo "📤 $SRC"
echo "📥 $DST"
echo ""

# 볼트에서 직접 관리하거나 볼트에만 두는 파일: 덮어쓰지도 지우지도 않는다
EXCLUDES=('.DS_Store' '*.bak*' '*.broken-*' 'obsidian-tts-config.md' 'TTS 발음 사전.md' 'CODE-ANALYSIS-*.md')

RSYNC_EX=(); FIND_EX=()
for e in "${EXCLUDES[@]}"; do RSYNC_EX+=(--exclude="$e"); FIND_EX+=(! -name "$e"); done

# 볼트 파일이 프로젝트와 다르고, 그 내용이 git 에 저장된 적도 없으면 볼트에서만 고친 것이다
UNSAVED=()
while IFS= read -r -d '' f; do
    rel="${f#"$DST"}"
    cmp -s "$f" "$SRC$rel" && continue
    git -C "$SRC" cat-file -e "$(git -C "$SRC" hash-object --no-filters "$f")" 2>/dev/null || UNSAVED+=("$rel")
done < <(find "$DST" -type f "${FIND_EX[@]}" -print0)

if [ ${#UNSAVED[@]} -gt 0 ]; then
    echo "⚠️  볼트에만 있는 수정 ${#UNSAVED[@]}개 (git 에 없음):"
    printf '   %s\n' "${UNSAVED[@]}"
    if [ "$1" != "--force" ] && [ -z "$DRY" ]; then
        echo "❌ 중단: 먼저 프로젝트로 가져와 커밋하세요. 버려도 되면 --force 로 다시 실행하세요."
        exit 1
    fi
fi

rsync -a --delete $DRY "${RSYNC_EX[@]}" -v "$SRC" "$DST" | tail -30

if [ -z "$DRY" ]; then
    echo ""
    echo "✅ 동기화 완료 ($(date '+%Y-%m-%d %H:%M:%S'))"
    echo "   Obsidian 재로드 필요 (노트 Cmd+R 또는 앱 재기동)"
else
    echo ""
    echo "(dry-run 모드 — 실제 반영하려면 --dry-run 제외하고 재실행)"
fi
