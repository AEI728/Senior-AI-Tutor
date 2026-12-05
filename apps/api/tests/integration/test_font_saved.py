from uuid import uuid4
import pytest
from app.auth import local_token
from app.db import Work


@pytest.mark.parametrize('text,action', [('把字体放大', 'FONT_INCREASE'), ('字小一点', 'FONT_DECREASE')])
def test_font_action_requires_actual_ui_ack(http, text, action):
    result = http.post('/api/v1/agent/turns', json={
        'agent_role': 'companion', 'client_request_id': str(uuid4()),
        'message': text, 'ui_context': {'page': 'community'},
    }).json()
    assert result['state'] == 'WAITING_UI_ACK'
    assert result['ui_actions'][0]['type'] == action
    aid = result['ui_actions'][0]['id']
    ack = http.post('/api/v1/agent/ui-actions/'+aid+'/ack', json={'result': 'applied', 'font_level': 4}).json()
    assert ack['state'] == 'SUCCEEDED' and '140%' in ack['reply']['speech_text']


@pytest.mark.parametrize('text,level', [
    ('字号调整到100', 0), ('把字体放大到100%', 0), ('字号设为一百', 0),
    ('字号调整到百分之一百二十', 2), ('字号恢复默认', 0), ('字号调到140', 4),
])
def test_exact_font_target(http, text, level):
    result = http.post('/api/v1/agent/turns', json={
        'agent_role': 'companion', 'client_request_id': str(uuid4()),
        'message': text, 'ui_context': {'page': 'home'},
    }).json()
    action = result['ui_actions'][0]
    assert action['type'] == 'FONT_SET' and action['payload']['font_level'] == level
    ack = http.post('/api/v1/agent/ui-actions/'+action['id']+'/ack', json={'result': 'applied', 'font_level': level}).json()
    assert ack['state'] == 'SUCCEEDED'
    assert str(100 + level * 10) + '%' in ack['reply']['speech_text']


@pytest.mark.parametrize('text', ['字号设为105', '字号调到200', '字号一百五十'])
def test_unsupported_font_target_does_not_round_or_change(http, text):
    result = http.post('/api/v1/agent/turns', json={
        'agent_role': 'companion', 'client_request_id': str(uuid4()),
        'message': text, 'ui_context': {'page': 'home'},
    }).json()
    assert result['state'] == 'WAITING_USER' and result['ui_actions'] == []
    assert result['pending_clarification']['intent'] == 'FONT_SET'


def test_saved_list_persists_and_is_private(http):
    target = 'example:example-writing'
    http.put('/api/v1/community/threads/'+target+'/reaction', json={'liked': True, 'saved': True})
    assert [w['id'] for w in http.get('/api/v1/community/saved').json()['items']] == ['example-writing']
    mine = http.headers['Authorization']
    http.headers['Authorization'] = 'Bearer ' + local_token('other-saved-viewer')
    assert http.get('/api/v1/community/saved').json()['items'] == []
    http.headers['Authorization'] = mine
    http.put('/api/v1/community/threads/'+target+'/reaction', json={'liked': True, 'saved': False})
    assert http.get('/api/v1/community/saved').json()['items'] == []
    assert http.get('/api/v1/community/threads/'+target).json()['liked'] is True


def test_saved_works_hide_unavailable_content(http, db):
    work = http.post('/api/v1/community/works', json={
        'title': '公开作品', 'description': '分享记录', 'course_id': 'calligraphy-lines',
        'publish_confirmation': 'SHARE_THIS_WORK',
    }).json()
    w = db.get(Work, work['id'])
    w.state = 'APPROVED'
    db.commit()
    http.headers['Authorization'] = 'Bearer ' + local_token('saved-reader')
    path = '/api/v1/community/threads/work:' + work['id'] + '/reaction'
    assert http.put(path, json={'liked': False, 'saved': True}).status_code == 200
    assert len(http.get('/api/v1/community/saved').json()['items']) == 1
    w.state = 'PENDING'
    db.commit()
    assert http.get('/api/v1/community/saved').json()['items'] == []
