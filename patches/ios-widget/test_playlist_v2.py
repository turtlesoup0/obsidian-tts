"""0002: /api/playlist 의 tags · obsIndex 선택 필드 테스트 (test_playlist.py 와 같은 픽스처 방식)"""
import importlib
import json
import sys
import types

import pytest


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv('TTS_DATA_DIR', str(tmp_path))
    stub = types.ModuleType('vad_processor')
    stub.trim_silence = lambda b: b
    stub.VAD_ENABLED = False
    stub.is_loaded = lambda: False
    stub.preload = lambda: None
    monkeypatch.setitem(sys.modules, 'vad_processor', stub)
    sys.modules.pop('server', None)
    server = importlib.import_module('server')
    server.app.config['TESTING'] = True
    with server.app.test_client() as c:
        c.server = server
        yield c


def _item(i, **over):
    it = {'title': f'토픽 {i}', 'notePath': f'a/토픽 {i}.md', 'cacheKey': f'k{i:03d}-x', 'text': f'주제 {i}'}
    it.update(over)
    return it


def test_tags_and_obsindex_roundtrip(client):
    items = [_item(0, tags=['#출제예상', '#135관'], obsIndex=3), _item(1, obsIndex=-1), _item(2)]
    r = client.put('/api/playlist', json={'items': items})
    assert r.status_code == 200
    data = json.loads(client.get('/api/playlist').data)
    assert data['items'][0]['tags'] == ['#출제예상', '#135관'] and data['items'][0]['obsIndex'] == 3
    assert data['items'][1]['obsIndex'] == -1 and 'tags' not in data['items'][1]
    assert set(data['items'][2]) == {'title', 'notePath', 'cacheKey', 'text'}


def test_tag_change_changes_etag(client):
    a = client.put('/api/playlist', json={'items': [_item(0, tags=['#a'])]}).get_json()
    b = client.put('/api/playlist', json={'items': [_item(0, tags=['#b'])]}).get_json()
    assert b['changed'] is True and a['etag'] != b['etag']


@pytest.mark.parametrize('bad, msg', [
    ({'tags': '#a'}, 'invalid tags'),
    ({'tags': [1]}, 'invalid tags'),
    ({'tags': ['#x'] * 51}, 'invalid tags'),
    ({'tags': ['#' + 'x' * 200]}, 'invalid tags'),
    ({'obsIndex': -2}, 'invalid obsIndex'),
    ({'obsIndex': '3'}, 'invalid obsIndex'),
    ({'obsIndex': True}, 'invalid obsIndex'),
])
def test_invalid(client, bad, msg):
    r = client.put('/api/playlist', json={'items': [_item(0, **bad)]})
    assert r.status_code == 400 and msg in r.get_json()['error']


def test_put_reports_schema_2(client):
    a = client.put('/api/playlist', json={'items': [_item(0)]}).get_json()
    b = client.put('/api/playlist', json={'items': [_item(0)]}).get_json()   # 변경 없음 응답도
    assert a['schema'] == 2 and b['schema'] == 2 and b['changed'] is False
