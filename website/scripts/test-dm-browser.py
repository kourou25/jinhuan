#!/usr/bin/env python3
"""用 Chromium 和可控的本地接口验收私信草稿与消息窗口。"""

import argparse
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


ORIGIN = 'http://127.0.0.1'
PUBLIC = Path(__file__).resolve().parents[1] / 'public'
HTML = '''<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/chat.css"><link rel="stylesheet" href="/skin.css">
<style>#root { height: 640px }</style><div id="side"></div><div id="root"></div>
<script type="module">
import {renderDmPage} from '/dm.js';
const compose = () => {
  const form = document.createElement('form');
  const input = document.createElement('textarea');
  const send = document.createElement('button');
  input.className = 'dm-input'; send.textContent = '发送'; form.append(input, send);
  return {form, input, send, hasMedia: () => window.hasAttachment,
    media: async () => [], clear: () => { window.hasAttachment = false; },
    setEnabled: value => { input.disabled = !value; },
    setEditing: value => { form.dataset.editing = String(value); }, destroy() {}};
};
window.mount = (path, standalone = false) => {
  window.leave?.();
  renderDmPage(document.querySelector('#root'), {path, me: {id: 1},
    navigate: next => mount(next, standalone), onLeave: cleanup => { window.leave = cleanup; },
    sidebarHost: standalone ? null : document.querySelector('#side'), compose});
};
mount('/dm/1');
</script>'''


class DmApi:
    def __init__(self, page, public, sizes=(50, 60)):
        self.public = public
        self.last_id = 300
        self.last_read = 0
        self.latest_size, self.older_size = sizes
        self.edits = {}
        self.updates = []
        self.reads = []
        self.cursors = []
        self.posts = []
        self.hold_poll = False
        self.pending_poll = None
        self.fail_poll = False
        self.fail_latest = False
        self.fail_edit = False
        self.fail_send = False
        page.route(f'{ORIGIN}/**', self.route)
        page.clock.install()
        page.goto(ORIGIN)

    def message(self, mid):
        return {'id': mid, 'thread_id': 1 if mid < 500 else 2, 'sender_id': 1 if mid % 2 == 0 else 2,
                'body': self.edits.get(mid, f'消息 {mid}'), 'created_at': 1700000000 + mid, 'media': []}

    def route(self, route):
        url = urlsplit(route.request.url)
        params = parse_qs(url.query)
        method = route.request.method
        if url.path == '/':
            route.fulfill(body=HTML, content_type='text/html; charset=utf-8')
        elif url.path in ('/dm.js', '/message-reference.js', '/chat.css', '/skin.css'):
            path = self.public / url.path[1:]
            route.fulfill(path=path, content_type='text/css' if path.suffix == '.css' else 'text/javascript')
        elif url.path == '/api/dm/threads':
            route.fulfill(json={'threads': [{'id': 1, 'peer_name': '甲'}, {'id': 2, 'peer_name': '乙'}]})
        elif url.path == '/api/dm/users':
            route.fulfill(json={'users': [{'id': 2, 'name': '乙', 'username': 'second'}]})
        elif match := re.fullmatch(r'/api/dm/threads/(\d+)/messages', url.path):
            thread = int(match[1])
            updates = []
            if method == 'POST':
                self.posts.append(route.request.post_data_json)
                if self.fail_send:
                    route.fulfill(status=503, json={'error': '发送暂时失败'})
                    return
                self.last_id += 2
                self.edits[self.last_id] = self.posts[-1]['body']
                route.fulfill(json={'thread_id': thread, 'message': self.message(self.last_id)})
                return
            if thread == 2:
                ids, more = range(501, 503), False
            elif 'before' in params:
                cursor = int(params['before'][0])
                self.cursors.append(('before', cursor))
                ids, more = range(max(1, cursor - self.older_size), cursor), cursor > self.older_size
            elif 'after' in params:
                cursor = int(params['after'][0])
                self.cursors.append(('after', cursor))
                if self.hold_poll:
                    self.pending_poll = route
                    return
                if self.fail_poll:
                    route.fulfill(status=503, json={'error': '轮询暂时失败'})
                    return
                ids, more = range(cursor + 1, min(self.last_id, cursor + 100) + 1), False
                updates = [self.message(mid) for mid in self.updates if mid <= cursor]
            else:
                if self.fail_latest:
                    route.fulfill(status=503, json={'error': '最新私信暂时不可用'})
                    return
                ids, more = range(max(1, self.last_id - self.latest_size + 1), self.last_id + 1), True
            route.fulfill(json={'thread': {'peer': {'name': '甲' if thread == 1 else '乙'}, 'last_read': self.last_read},
                                'messages': [self.message(mid) for mid in ids], 'updates': updates,
                                'has_more': more, 'server_now': 1700001000})
        elif re.fullmatch(r'/api/dm/threads/\d+/read', url.path):
            through = route.request.post_data_json['through']
            self.reads.append(through)
            self.last_read = max(self.last_read, through)
            route.fulfill(json={'last_read': self.last_read})
        elif match := re.fullmatch(r'/api/dm/messages/(\d+)', url.path):
            if self.fail_edit:
                route.fulfill(status=503, json={'error': '保存暂时失败'})
                return
            mid = int(match[1])
            self.edits[mid] = route.request.post_data_json['body']
            route.fulfill(json={'message': self.message(mid)})
        else:
            route.fulfill(status=404)


def check_draft(page, api):
    editor = page.locator('.dm-input')
    context = page.locator('.dm-compose-context')
    cancel = context.get_by_role('button', name='取消')
    expect(editor).to_be_enabled()
    page.locator('[data-id="299"]').get_by_role('button', name='回复').click()
    draft = '  尚未发送的草稿\n第二行  '
    editor.fill(draft)
    edit = page.locator('[data-id="300"]').get_by_role('button', name='编辑')
    page.evaluate('window.hasAttachment = true')
    edit.click()
    expect(page.locator('.dm-notice')).to_contain_text('请先发送或移除待发附件')
    expect(editor).to_have_value(draft)
    page.evaluate('window.hasAttachment = false')
    edit.click()
    expect(editor).to_have_value('消息 300')
    editor.fill('取消的改动')
    page.locator('[data-id="298"]').get_by_role('button', name='编辑').click()
    expect(editor).to_have_value('消息 298')
    cancel.click()
    expect(editor).to_have_value(draft)
    expect(context).to_contain_text('回复：消息 299')

    edit.click()
    editor.fill('保存的改动')
    send = page.get_by_role('button', name='发送', exact=True)
    api.fail_edit = True
    send.click()
    expect(page.locator('.dm-notice')).to_have_text('保存暂时失败')
    expect(editor).to_have_value('保存的改动')
    api.fail_edit = False
    send.click()
    expect(page.locator('[data-id="300"] .dm-bubble')).to_have_text('保存的改动')
    expect(editor).to_have_value(draft)
    expect(context).to_contain_text('回复：消息 299')

    api.fail_send = True
    send.click()
    expect(page.locator('.dm-notice')).to_have_text('发送暂时失败')
    edit.click()
    editor.fill('编辑中途取消')
    cancel.click()
    api.fail_send = False
    api.fail_poll = True
    with page.expect_response(re.compile(r'/messages\?after=300&')):
        send.click()
    expect(page.locator('[data-id="302"] .dm-bubble')).to_have_text(draft.strip())
    expect(page.locator('[data-id="301"]')).to_have_count(0)
    assert api.reads == [300]
    api.fail_poll = False
    with page.expect_response('**/api/dm/threads/1/read'):
        page.clock.run_for(5_100)
    assert message_ids(page)[-3:] == [300, 301, 302]
    assert len(api.posts) == 2 and api.posts[0] == api.posts[1] and api.posts[1]['reply_to'] == 299

    editor.fill('甲的另一个未发草稿')
    edit.click()
    page.get_by_role('button', name=re.compile('^乙')).click()
    expect(editor).to_have_value('')
    expect(context).to_be_hidden()
    expect(page.locator('[data-id="502"]')).to_be_visible()

    page.evaluate("mount('/dm/1', true)")
    expect(editor).to_be_enabled()
    editor.fill('甲的独立页面草稿')
    edit.click()
    root = page.locator('#root')
    root.get_by_role('searchbox').fill('乙')
    root.get_by_role('button', name='乙 · @second').click()
    expect(editor).to_have_value('')
    expect(context).to_be_hidden()
    expect(editor.locator('..')).to_have_attribute('data-editing', 'false')

    api.fail_latest = True
    page.evaluate("mount('/dm/1')")
    expect(page.locator('.dm-notice')).to_have_text('最新私信暂时不可用')
    expect(editor).to_be_disabled()
    api.fail_latest = False
    page.get_by_role('button', name=re.compile('^甲')).click()
    expect(editor).to_be_enabled()
    expect(page.locator('[data-id="302"]')).to_be_visible()


def message_ids(page):
    return page.locator('.dm-message').evaluate_all('rows => rows.map(row => Number(row.dataset.id))')


def check_history(page, api):
    feed = page.locator('.dm-feed')
    older = page.get_by_role('button', name='查看更早的消息')
    latest = page.get_by_role('button', name='回到最新')
    expect(page.locator('[data-id="300"]')).to_be_visible()
    first = 301 - api.latest_size
    assert message_ids(page) == list(range(first, 301))
    assert api.reads == [300]
    steps = (200 - api.latest_size) // api.older_size + 1
    cursors = [first - api.older_size * step for step in range(steps)]
    anchor_changes = []
    for before in cursors:
        feed.evaluate('el => { el.scrollTop = 0; }')
        anchor = page.locator(f'[data-id="{before}"]')
        y = anchor.bounding_box()['y']
        older.click()
        expect(page.locator(f'[data-id="{before - api.older_size}"]')).to_be_visible()
        anchor_changes.append(abs(anchor.bounding_box()['y'] - y))
    assert [c for c in api.cursors if c[0] == 'before'] == [('before', cursor) for cursor in cursors]
    old_first = cursors[-1] - api.older_size
    old_ids = list(range(old_first, old_first + 200))
    assert message_ids(page) == old_ids
    page.set_viewport_size({'width': 360, 'height': 720})
    page.locator('#side').evaluate('side => { side.hidden = true; }')
    page.locator('#root').evaluate("root => root.classList.add('im-dm')")
    expect(page.locator('.dm-pane-head')).to_be_hidden()
    expect(latest).to_be_visible()
    expect(latest).to_be_in_viewport()
    assert max(anchor_changes) < 2, f'分页后锚点发生位移：{anchor_changes}'
    editor = page.locator('.dm-input')
    editor.fill('翻页期间的草稿')

    api.last_id = 301
    api.edits[old_first] = '已有私信的修改'
    api.updates = [old_first]
    anchored_scroll = feed.evaluate('el => el.scrollTop')
    with page.expect_response(re.compile(r'/messages\?after=300&')):
        page.clock.run_for(5_100)
    expect(page.locator('[data-id="301"]')).to_have_count(0)
    expect(page.locator(f'[data-id="{old_first}"] .dm-bubble')).to_have_text('已有私信的修改')
    assert ('after', 300) in api.cursors
    assert api.reads == [300] and feed.evaluate('el => el.scrollTop') == anchored_scroll

    api.hold_poll = True
    poll_url = re.compile(r'/messages\?after=301&')
    with page.expect_request(poll_url):
        page.clock.run_for(5_100)
    api.fail_latest = True
    with page.expect_event('requestfailed', predicate=lambda request: poll_url.search(request.url)):
        latest.click()
    api.pending_poll.abort()
    expect(page.locator('.dm-notice')).to_have_text('最新私信暂时不可用')
    assert message_ids(page) == old_ids and api.reads == [300]
    expect(editor).to_have_value('翻页期间的草稿')
    api.fail_latest = api.hold_poll = False
    with page.expect_response('**/api/dm/threads/1/read'):
        latest.click()
    expect(page.locator('[data-id="301"]')).to_be_visible()
    expect(latest).to_be_hidden()
    expect(editor).to_have_value('翻页期间的草稿')
    assert message_ids(page) == list(range(first + 1, 302))
    assert api.reads == [300, 301]
    older.click()
    expect(page.locator(f'[data-id="{first + 1 - api.older_size}"]')).to_be_visible()
    assert message_ids(page) == list(range(first + 1 - api.older_size, 302))
    feed.evaluate('el => { el.scrollTop = el.scrollHeight; }')
    api.last_id = 302
    with page.expect_response('**/api/dm/threads/1/read'):
        page.clock.run_for(5_100)
    expect(page.locator('[data-id="302"]')).to_be_visible()
    assert api.reads == [300, 301, 302]

    api.hold_poll = True
    api.last_id = 303
    poll_url = re.compile(r'/messages\?after=302&')
    with page.expect_request(poll_url):
        page.clock.run_for(5_100)
    with page.expect_event('requestfailed', predicate=lambda request: poll_url.search(request.url)):
        page.evaluate("mount('/dm/2')")
    api.pending_poll.abort()
    expect(page.locator('[data-id="502"]')).to_be_visible()
    assert message_ids(page) == [501, 502] and 303 not in api.reads


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public-dir', type=Path, default=PUBLIC)
    parser.add_argument('--case', choices=('draft', 'history', 'all'), default='all')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        cases = [('draft', check_draft, (50, 60)), ('history', check_history, (50, 60)), ('history', check_history, (40, 40))]
        for name, check, sizes in cases:
            if args.case not in ('all', name):
                continue
            page = browser.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            check(page, DmApi(page, args.public_dir, sizes))
            assert not errors, errors
            print(f'{name} {sizes} 通过')
            page.close()
        browser.close()


if __name__ == '__main__':
    main()
