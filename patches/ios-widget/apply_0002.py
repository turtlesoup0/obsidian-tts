#!/usr/bin/env python3
"""
0002: /api/playlist 항목에 선택 필드 tags(앱 필터용) · obsIndex(옵시디언 목록 번호) 허용.
0001 이 적용된 server.py 를 제자리 수정한다. 이미 적용돼 있으면 아무것도 하지 않는다.
사용: python3 apply_0002.py <server.py 경로>
"""
import sys

path = sys.argv[1]
src = open(path, encoding='utf-8').read()

if 'PLAYLIST_MAX_TAGS' in src:
    print('0002 이미 적용됨')
    sys.exit(0)

edits = [
    ("PLAYLIST_MAX_META = 128\n",
     "PLAYLIST_MAX_META = 128\nPLAYLIST_MAX_TAGS = 50\n"),
    ("        items.append({'title': title, 'notePath': note_path, 'cacheKey': cache_key, 'text': text})\n",
     "        item = {'title': title, 'notePath': note_path, 'cacheKey': cache_key, 'text': text}\n"
     "        # 0002: 앱 필터용 태그 + 옵시디언 현재 목록에서의 번호 (둘 다 선택 필드)\n"
     "        tags = it.get('tags')\n"
     "        if tags is not None:\n"
     "            if (not isinstance(tags, list) or len(tags) > PLAYLIST_MAX_TAGS\n"
     "                    or not all(isinstance(t, str) and len(t) <= PLAYLIST_MAX_META for t in tags)):\n"
     "                return None, None, f'items[{i}]: invalid tags'\n"
     "            item['tags'] = tags\n"
     "        obs_index = it.get('obsIndex')\n"
     "        if obs_index is not None:\n"
     "            if isinstance(obs_index, bool) or not isinstance(obs_index, int) or obs_index < -1:\n"
     "                return None, None, f'items[{i}]: invalid obsIndex'\n"
     "            item['obsIndex'] = obs_index\n"
     "        items.append(item)\n"),
]
for old, new in edits:
    if src.count(old) != 1:
        sys.exit(f'0002 적용 실패: 기준 코드를 찾지 못함 →\n{old}')
    src = src.replace(old, new)

# PUT 응답에 schema: 2 표시 → 게시 모듈이 tags 지원 서버에 게시됐을 때만 '완료' 로 기록
start = src.find('def save_playlist(')
end = src.find('\n# ====', start)
if start < 0 or end < 0:
    sys.exit('0002 적용 실패: save_playlist 범위를 찾지 못함')
body = src[start:end]
if body.count("'success': True,") != 2:
    sys.exit('0002 적용 실패: save_playlist 응답 형식이 예상과 다름')
src = src[:start] + body.replace("'success': True,", "'success': True, 'schema': 2,") + src[end:]

open(path, 'w', encoding='utf-8').write(src)
print('0002 적용 완료')
