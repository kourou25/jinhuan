#!/usr/bin/env python3
"""用独立的本地 Chromium 客户端验收群聊实时推送。"""

import argparse
import json
import os
import shutil
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


TIMEOUT = 20_000
READ_SETTLE_MS = 1_100


def wait_for(page, predicate, description):
    deadline = time.monotonic() + TIMEOUT / 1000
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        page.wait_for_timeout(50)
    raise AssertionError(description)


class Client:
    def __init__(self, browser, args, username, key, *, group=None, rpc=False):
        self.origin = args.origin
        self.group = args.group if group is None else group
        self.messages = f"/api/chat/groups/{self.group}/messages"
        self.realtime_messages = f"/api/chat/groups/{self.group}/realtime-messages"
        self.read_path = f"/api/chat/groups/{self.group}/read"
        self.requests = []
        self.frames = []
        self.rpc_enabled = rpc
        self.rpc_requests = {}
        self.rpc_replies = {}
        self.drop_rpc_body = None
        self.subscriptions = []
        self.readbacks = []
        self.read_posts = []
        self.read_updates = []
        self.held_batches = None
        self.sockets = []
        self.connections = 0
        self.connected = None
        self.repeat_body = None
        self.replayed = False
        self.last_send = 0
        self.recovery_posts = []

        self.context = browser.new_context(
            service_workers="block", viewport={"width": 1360, "height": 900}
        )
        self.context.add_init_script("""
            localStorage.setItem('guideDone', '1');
            window.addEventListener('chat-realtime-shadow', event => { window.testShadow = event.detail; });
        """)
        self.context.route_web_socket("**/*", self.route_socket)
        self.page = self.context.new_page()
        self.network = self.context.new_cdp_session(self.page)
        self.network.send("Network.enable")
        self.page.set_default_timeout(TIMEOUT)
        self.context.on("request", self.track_request)
        self.context.on("response", self.track_response)
        self.page.on("websocket", self.track_socket)

        dest = f"/chat/{self.group}"
        response = self.context.request.post(
            f"{self.origin}/auth/dev",
            form={"key": key, "username": username, "next": dest, "tl": 2},
            max_redirects=0,
        )
        assert response.status == 302, f"测试用户登录失败，HTTP {response.status}"
        me = self.context.request.get(f"{self.origin}/api/me").json()["user"]
        assert me and me["username"] == username, "测试账号与当前会话不匹配"
        self.user_id = me["id"]
        self.is_owner = me.get("owner", False)
        self.input = self.page.get_by_role("textbox", name="消息", exact=True)
        self.page.goto(f"{self.origin}{dest}", wait_until="networkidle")
        expect(self.input).to_be_visible(timeout=TIMEOUT)

    def set_poll_blocked(self, blocked):
        # 仅阻断主页面的增量轮询。Playwright 的请求路由会使原生画中画卡在加载样式时。
        urls = [f"{self.origin}{self.messages}?after=*"] if blocked else []
        self.network.send("Network.setBlockedURLs", {"urls": urls})

    def track_request(self, request):
        target = urlsplit(request.url)
        self.requests.append((request.method, target.path, parse_qs(target.query)))
        if request.method == "POST" and target.path == self.read_path:
            self.read_posts.append(request.post_data_json["id"])
        if request.method == "POST" and target.path == "/api/chat-rpc/v1":
            self.recovery_posts.append((parse_qs(target.query), request.post_data_json,
                                        request.headers.get("x-jinhuan-chat-command")))

    def track_response(self, response):
        target = urlsplit(response.url)
        if (response.ok and response.request.method == "POST"
                and target.path == self.read_path):
            self.read_updates.append(response.request.post_data_json["id"])
        elif response.request.method == "GET" and target.path == self.realtime_messages:
            self.readbacks.append((parse_qs(target.query), response))

    def track_socket(self, socket):
        if urlsplit(socket.url).path != "/api/chat/ws":
            return
        self.sockets.append(socket)

    def route_socket(self, route):
        target = urlsplit(route.url)
        if target.path != "/api/chat/ws" or f"http://{target.netloc}" != self.origin:
            route.close(code=1013, reason="本地验收当前阻止连接")
            return
        server = route.connect_to_server()
        self.connected = server
        self.connections += 1
        connection = self.connections

        def sent(raw):
            frame = json.loads(raw)
            if frame.get("type") == "subscribe" and frame.get("group") == self.group:
                self.subscriptions.append(frame)
            if frame.get("type") == "rpc_request":
                self.rpc_requests[(connection, frame["id"])] = frame
            server.send(raw)

        def forward(raw):
            frame = json.loads(raw)
            self.frames.append((connection, frame))
            if frame.get("type") == "rpc_ready" and not self.rpc_enabled:
                # 既有用例继续验证旧服务或能力不可用时的 HTTP 契约。
                return
            if frame.get("type") == "rpc_result":
                key = (connection, frame["id"])
                self.rpc_replies[key] = frame
                issued = self.rpc_requests.get(key, {})
                if self.drop_rpc_body and (issued.get("body") or {}).get("body") == self.drop_rpc_body:
                    return
            if self.held_batches is not None and frame.get("type") == "batch":
                self.held_batches.append((route, raw))
                return
            route.send(raw)
            if (self.repeat_body is not None and not self.replayed
                    and frame.get("type") == "batch"
                    and any(m.get("body") == self.repeat_body for m in frame["items"])):
                route.send(raw)
                self.replayed = True

        route.on_message(sent)
        server.on_message(forward)

    def allow_socket(self, allow):
        self.page.evaluate("""allow => {
            window.savedTestWebSocket ??= window.WebSocket;
            window.WebSocket = allow ? window.savedTestWebSocket : class extends window.savedTestWebSocket {
                constructor() { throw new Error('本地验收当前阻止重连'); }
            };
        }""", allow)

    def wait_frame(self, kind, *, after_connection=0, after_frame=0, mid=None, field="items"):
        def find():
            return next((frame for connection, frame in self.frames[after_frame:] if
                         connection > after_connection and frame.get("group") == self.group
                         and frame.get("type") == kind
                         and (mid is None or any((m.get("id") if isinstance(m, dict) else m) == mid
                                                 for m in frame.get(field, [])))), None)

        return wait_for(self.page, find, f"未观察到 WS {kind} 帧，消息编号 {mid}")

    def wait_socket_ready(self):
        return wait_for(self.page, lambda: self.connections and len(self.sockets) == self.connections
                        and not self.sockets[-1].is_closed() and any(
                            connection == self.connections and frame.get("type") == "ready"
                            and frame.get("group") == self.group for connection, frame in self.frames
                        ) and self.connections, "当前浏览器的实际 WS 连接未就绪")

    def message_gets(self, start, *, incremental=False):
        return [query for method, path, query in self.requests[start:]
                if method == "GET" and (path == self.messages or path.startswith(self.messages + "/"))
                and (not incremental or "after" in query)]

    def rpc_result(self, method, path, *, body=None):
        def find():
            return next(((request, self.rpc_replies[key]) for key, request in self.rpc_requests.items()
                         if request["method"] == method and request["path"].split("?", 1)[0] == path
                         and (body is None or request.get("body", {}).get("body") == body)
                         and key in self.rpc_replies), None)

        return wait_for(self.page, find, f"未观察到群聊 RPC {method} {path} 的回包")

    def send(self, body):
        delay = self.last_send + 1.05 - time.monotonic()
        if delay > 0:
            self.page.wait_for_timeout(delay * 1000)
        with self.page.expect_response(
            lambda r: urlsplit(r.url).path == self.messages and r.request.method == "POST"
        ) as sent:
            self.input.fill(body)
            self.page.get_by_role("button", name="发送", exact=True).click()
        response = sent.value
        assert response.ok, f"消息 POST 失败，HTTP {response.status}"
        self.last_send = time.monotonic()
        message = response.json()["message"]
        assert message["body"] == body, "POST 响应正文不匹配"
        return message["id"]

    def edit(self, mid, body):
        self.row(mid).locator(".cm-text").click(button="right")
        self.page.get_by_role("button", name="编辑", exact=True).click()
        with self.page.expect_response(
            lambda r: urlsplit(r.url).path == f"/api/chat/messages/{mid}" and r.request.method == "PATCH"
        ) as saved:
            self.input.fill(body)
            self.input.press("Enter")
        response = saved.value
        assert response.ok, f"消息 PATCH 失败，HTTP {response.status}"
        assert response.json()["message"]["body"] == body, "PATCH 响应正文不匹配"

    def row(self, mid):
        return self.page.locator(f'.cm-list .cm-row[data-row="{mid}"]')

    def go_latest(self):
        latest = self.page.locator(".cm-latest")
        down = self.page.locator(".cm-down")
        if latest.is_visible():
            latest.click()
            expect(latest).to_be_hidden(timeout=TIMEOUT)
        elif down.is_visible():
            down.click()
        self.page.wait_for_function("""() => {
            const list = document.querySelector('.cm-scroll');
            return list.querySelector('.cm-row') && list.scrollHeight - list.scrollTop - list.clientHeight < 3;
        }""")

    def see(self, mid, body):
        expect(self.row(mid)).to_have_count(1, timeout=TIMEOUT)
        expect(self.row(mid).locator(".cm-text")).to_have_text(body, timeout=TIMEOUT)

    def read_cursor(self):
        response = self.context.request.get(f"{self.origin}{self.messages}")
        assert response.ok, f"读取群聊游标失败，HTTP {response.status}"
        return response.json()["last_read"]


def wait_read(client, mid):
    wait_for(client.page, lambda: any(read >= mid for read in client.read_updates),
             f"群聊页面未成功提交消息 {mid} 的已读请求")
    assert client.read_cursor() >= mid, f"服务端已读游标未推进到消息 {mid}"


def assert_read_posts(client, start, expected, scenario):
    actual = client.read_posts[start:]
    assert actual == expected, f"{scenario}已读 POST 游标应为 {expected}，实际为 {actual}"


def check_read_burst(sender, receiver, tag, *, popout=False):
    scenario = "双窗口" if popout else "主窗口"
    receiver.page.wait_for_function("""popout => {
        const documents = popout ? [document, documentPictureInPicture.window?.document] : [document];
        return documents.every(doc => {
            const scroller = doc?.querySelector('.cm-scroll');
            return scroller?.offsetParent && !doc.hidden &&
                scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 3;
        });
    }""", arg=popout)
    # 保留真实服务端发送的各个批次，集中转发给收件端来复现短时连收。
    batches = []
    messages = []
    receiver.held_batches = batches
    try:
        for index in range(1, 4):
            body = f"浏览器{scenario}已读合并 {tag} {index}"
            mid = sender.send(body)
            receiver.wait_frame("batch", mid=mid)
            messages.append((mid, body))
    finally:
        receiver.held_batches = None

    before = len(receiver.read_posts)
    for route, raw in batches:
        route.send(raw)
        receiver.page.wait_for_timeout(60)
    for mid, body in messages:
        receiver.see(mid, body)
        if popout:
            receiver.page.wait_for_function("""({mid, body}) => {
                const doc = documentPictureInPicture.window?.document;
                const text = doc?.querySelector(`.cm-list .cm-row[data-row="${mid}"] .cm-text`);
                if (text?.textContent !== body) return false;
                const rect = text.getBoundingClientRect();
                const viewport = text.closest('.cm-scroll').getBoundingClientRect();
                return rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom;
            }""", arg={"mid": mid, "body": body})

    last = messages[-1][0]
    wait_read(receiver, last)
    receiver.page.wait_for_timeout(READ_SETTLE_MS)
    assert_read_posts(receiver, before, [last], scenario)
    assert receiver.read_cursor() == last, f"{scenario}服务端游标与最后一条消息不一致"
    print(f"通过{scenario}已读合并验收，三条消息只发一次真实 POST，最终游标 {last}")


def open_main_group(client, name):
    page = client.page
    expected = f"{client.origin}/chat/{client.group}"
    page.locator('nav[aria-label="主导航"] a[href="/chat"]').click()
    if page.url != expected:
        page.locator(".chat-groups .chat-gr").filter(has=page.get_by_text(name, exact=True)).click()
    page.wait_for_url(expected)
    expect(client.input).to_be_visible(timeout=TIMEOUT)


def check_read_leave(sender, receiver, tag):
    page = receiver.page
    group_name = page.locator(".chat-head-name strong").inner_text()
    before = len(receiver.read_posts)
    body = f"浏览器离开前已读验收 {tag}"
    read = sender.send(body)
    receiver.wait_frame("batch", mid=read)
    receiver.see(read, body)
    assert_read_posts(receiver, before, [], "仍在合并期内")
    with page.expect_request(lambda req: req.method == "POST" and urlsplit(req.url).path == receiver.read_path,
                             timeout=600) as flushed:
        page.get_by_role("link", name="图廊", exact=True).click()
    assert flushed.value.post_data_json["id"] == read, "离开时未保存已阅读的最新游标"
    wait_read(receiver, read)

    body = f"浏览器离开期间未读验收 {tag}"
    unread = sender.send(body)
    page.wait_for_timeout(READ_SETTLE_MS)
    assert_read_posts(receiver, before, [read], "离开群聊期间")
    assert receiver.read_cursor() == read, "离开后到达的消息被标记为已读"

    open_main_group(receiver, group_name)
    receiver.see(unread, body)
    expect(receiver.row(unread).locator(".cm-unread")).to_be_visible(timeout=TIMEOUT)
    page.wait_for_timeout(READ_SETTLE_MS)
    assert_read_posts(receiver, before, [read], "恢复阅读前")
    receiver.go_latest()
    wait_read(receiver, unread)
    assert_read_posts(receiver, before, [read, unread], "恢复阅读后")
    print(f"通过离开已读验收，离开时提交 {read}，新消息 {unread} 回到最新后才提交")


@contextmanager
def chat_controls(path, group):
    # 操作隔离夹具，退出验收时恢复这条配置记录。
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=rw", uri=True)) as db:
        prior = db.execute("SELECT disabled, shadow FROM chat_realtime_controls WHERE group_id=?", (group,)).fetchone()

        def change(*, disabled=False, shadow=False):
            with db:
                db.execute("""INSERT INTO chat_realtime_controls (group_id, disabled, shadow) VALUES (?, ?, ?)
                           ON CONFLICT (group_id) DO UPDATE SET disabled=excluded.disabled, shadow=excluded.shadow""",
                           (group, int(disabled), int(shadow)))

        try:
            yield change
        finally:
            with db:
                if prior is None:
                    db.execute("DELETE FROM chat_realtime_controls WHERE group_id=?", (group,))
                else:
                    db.execute("UPDATE chat_realtime_controls SET disabled=?, shadow=? WHERE group_id=?", (*prior, group))


def check_live(sender, receiver, tag):
    for client in (sender, receiver):
        client.go_latest()
        client.wait_frame("ready")
    before_send = [len(client.requests) for client in (sender, receiver)]
    body = f"浏览器实时验收 {tag}"
    receiver.repeat_body = body
    first = sender.send(body)
    sent_batch = sender.wait_frame("batch", mid=first)
    received_batch = receiver.wait_frame("batch", mid=first)
    own = next(m for m in sent_batch["items"] if m["id"] == first)
    peer = next(m for m in received_batch["items"] if m["id"] == first)
    assert own["mine"] and own.get("command_id"), "发件人未收到自己的请求编号"
    assert not peer["mine"] and "command_id" not in peer, "收件人看到了发件人的私有消息字段"
    receiver.see(first, body)
    assert receiver.replayed, "未注入重复的 WS 批次"
    second = sender.send(body)
    assert first != second, "用户有意发送相同正文时被错误合并"
    receiver.wait_frame("batch", mid=second)
    for client in (sender, receiver):
        client.see(first, body)
        client.see(second, body)
    # 观测时间长于原有 3 秒轮询，避免把下一轮轮询尚未发生误判为已停止。
    receiver.page.wait_for_timeout(4200)
    for client, start in zip((sender, receiver), before_send):
        assert client.message_gets(start) == [], "实时连接期间出现了群消息 GET"
    wait_read(receiver, second)
    print(f"通过实时 POST、重复帧去重、同文双发和已读验收，消息 {first}、{second}，两个页面新增群消息 GET 均为 0")


def check_reconnect(sender, receiver, tag):
    previous = receiver.connections
    requests_at_close = len(receiver.requests)
    receiver.allow_socket(False)
    receiver.connected.close(code=4001, reason="本地验收模拟链路短断")
    try:
        body = f"浏览器短断验收 {tag}"
        offline = sender.send(body)
        receiver.see(offline, body)
        assert receiver.message_gets(requests_at_close, incremental=True), "断线后未通过 HTTP 补收"
    finally:
        receiver.allow_socket(True)
    receiver.wait_frame("ready", after_connection=previous)

    after_ready = len(receiver.requests)
    body = f"浏览器重连验收 {tag}"
    mid = sender.send(body)
    receiver.wait_frame("batch", mid=mid, after_connection=previous)
    receiver.see(mid, body)
    assert receiver.message_gets(after_ready) == [], "重新就绪后仍在轮询消息"
    wait_read(receiver, mid)

    previous = receiver.connections
    receiver.allow_socket(False)
    receiver.set_poll_blocked(True)
    receiver.connected.close(code=4001, reason="本地验收模拟漏收消息")
    try:
        body = f"浏览器实时补收验收 {tag}"
        missed = sender.send(body)
        receiver.allow_socket(True)
        receiver.wait_frame("batch", mid=missed, after_connection=previous)
        receiver.wait_frame("ready", after_connection=previous)
        receiver.see(missed, body)
    finally:
        receiver.allow_socket(True)
        receiver.set_poll_blocked(False)
    wait_read(receiver, missed)
    print(f"通过断线 HTTP 补收、重新建立实时连接和 WS 补收验收，消息 {offline}、{mid}、{missed}")


def check_resume_from_background(sender, receiver, tag):
    page = receiver.page
    previous = receiver.wait_socket_ready()
    receiver.go_latest()
    page.evaluate("""() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        delete document.hidden;
    }""")
    assert receiver.connections == previous, "短暂切回前台时重新连接了 WS"

    # 模拟后台停留一分钟。旧连接保持打开，但消息帧不再到达页面。
    page.evaluate("""() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        const now = Date.now;
        Date.now = () => now() - 61_000;
        try {
            window.dispatchEvent(new Event('blur'));
            document.dispatchEvent(new Event('visibilitychange'));
        } finally {
            Date.now = now;
        }
    }""")
    receiver.held_batches = []
    try:
        missed_body = f"后台恢复补收验收 {tag}"
        missed = sender.send(missed_body)
        receiver.wait_frame("batch", mid=missed, after_connection=previous - 1)
        assert receiver.held_batches and not receiver.sockets[-1].is_closed(), "未复现旧连接仍打开但消息帧未送达"
        expect(receiver.row(missed)).to_have_count(0)
    finally:
        receiver.held_batches = None

    start = len(receiver.requests)
    page.evaluate("""() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        delete document.hidden;
    }""")
    receiver.wait_frame("ready", after_connection=previous)
    assert receiver.connections == previous + 1, "切回前台应只重新连接一次"
    assert receiver.message_gets(start, incremental=True), "旧连接未及时恢复时没有启动 HTTP 补拉"
    expect(receiver.row(missed)).to_have_count(1)
    receiver.row(missed).scroll_into_view_if_needed()
    receiver.see(missed, missed_body)

    after_ready = len(receiver.requests)
    resumed_body = f"后台恢复后实时验收 {tag}"
    resumed = sender.send(resumed_body)
    receiver.wait_frame("batch", mid=resumed, after_connection=previous)
    expect(receiver.row(resumed)).to_have_count(1)
    assert not receiver.message_gets(after_ready, incremental=True), "新订阅就绪后仍在轮询群消息"
    # 恢复时保留原阅读位置，离屏消息的正文要等滚到该行才会渲染。
    receiver.row(resumed).scroll_into_view_if_needed()
    receiver.see(resumed, resumed_body)
    print(f"通过后台恢复验收，旧连接未关闭时自动补回 {missed}，新连接继续推送 {resumed}")


def check_rpc_browser(sender, browser, args, key, tag):
    client = Client(browser, args, "vps_browser_rpc", key, rpc=True)
    try:
        page = client.page
        path = f"/chat/groups/{client.group}/messages"
        assert client.rpc_result("GET", path)[1]["status"] == 200
        client.wait_socket_ready()
        assert not client.message_gets(0), "可用的 WebSocket 应处理群聊首屏"
        client.go_latest()

        arriving = f"浏览器 WS 已读验收 {tag}"
        incoming = sender.send(arriving)
        client.wait_frame("batch", mid=incoming)
        client.row(incoming).scroll_into_view_if_needed()
        client.see(incoming, arriving)
        read_key = len(client.read_posts)
        wait_for(page, lambda: any(
            request["method"] == "POST" and request["path"] == f"/chat/groups/{client.group}/read"
            and request["body"]["id"] >= incoming and client.rpc_replies.get(key, {}).get("status") == 200
            for key, request in client.rpc_requests.items()
        ), "前台已读游标没有通过 WS 确认")
        assert len(client.read_posts) == read_key == 0, "前台已读走了 HTTP"

        body = f"浏览器 WS 发送验收 {tag}"
        client.input.fill(body)
        page.get_by_role("button", name="发送", exact=True).click()
        delivery, response = client.rpc_result("POST", path, body=body)
        assert response["status"] == 200
        mid = response["data"]["message"]["id"]
        assert delivery["command"] == delivery["body"]["command_id"]
        client.row(mid).scroll_into_view_if_needed()
        client.see(mid, body)

        message_path = f"/chat/messages/{mid}"
        edited = f"浏览器 WS 编辑验收 {tag}"
        client.row(mid).locator(".cm-text").click(button="right")
        page.get_by_role("button", name="编辑", exact=True).click()
        client.input.fill(edited)
        client.input.press("Enter")
        assert client.rpc_result("PATCH", message_path, body=edited)[1]["data"]["message"]["body"] == edited
        page.get_by_role("button", name="搜索聊天记录", exact=True).click()
        page.get_by_role("searchbox", name="搜索聊天记录", exact=True).fill(edited)
        search_path = f"/chat/groups/{client.group}/search"
        assert any(item["id"] == mid for item in client.rpc_result("GET", search_path)[1]["data"]["items"])
        assert not any(p in {"/api" + message_path, "/api" + search_path} or
                       (method == "POST" and p == "/api" + path) for method, p, _ in client.requests)
        page.get_by_role("button", name="关闭搜索", exact=True).click()

        # 业务已经提交，但故意丢掉发送响应，验证版本化 HTTP 重试沿用原发送编号。
        retry_body = f"浏览器 WS 丢回包验收 {tag}"
        client.drop_rpc_body = retry_body
        page.wait_for_timeout(1100)
        client.input.fill(retry_body)
        page.get_by_role("button", name="发送", exact=True).click()
        original, result = client.rpc_result("POST", path, body=retry_body)
        replay = wait_for(page, lambda: client.recovery_posts and client.recovery_posts[-1], "丢回包后没有进入版本化 HTTP 重试")
        assert replay == ({"path": [path]}, original["body"], original["command"])
        reply_id = result["data"]["message"]["id"]
        client.row(reply_id).scroll_into_view_if_needed()
        client.see(reply_id, retry_body)
        with closing(sqlite3.connect(f"{args.db.resolve().as_uri()}?mode=ro", uri=True)) as db:
            rows = db.execute("SELECT id FROM chat_messages WHERE group_id=? AND body=?", (client.group, retry_body)).fetchall()
            assert rows == [(reply_id,)], "切换传输后重复写入了群消息"
    finally:
        client.context.close()
    print("通过浏览器 WS 首屏、收发、编辑、搜索、已读与丢回应答后的安全 HTTP 重试")


def open_old_overlay(client, before):
    response = client.context.request.get(f"{client.origin}{client.messages}", params={"before": before})
    assert response.ok, f"读取历史验收消息失败，HTTP {response.status}"
    target = next((m for m in response.json()["items"] if m["body"] and len(m["body"]) <= 80
                   and m["body"].isprintable() and "@" not in m["body"] and not client.row(m["id"]).count()), None)
    assert target, "验收群缺少主列表以外的可搜索历史消息"
    page = client.page
    page.get_by_role("button", name="搜索聊天记录", exact=True).click()
    search = page.get_by_role("searchbox", name="搜索聊天记录", exact=True)
    search.fill(target["body"])
    page.locator(".cms-row").filter(has=page.get_by_text(target["body"], exact=True)).click()
    overlay = page.get_by_role("region", name="历史消息", exact=True)
    row = overlay.locator(f'.cm-row[data-row="{target["id"]}"]')
    expect(row.locator(".cm-text")).to_have_text(target["body"], timeout=TIMEOUT)
    return overlay, row


def row_top(row):
    return row.evaluate("""row => row.getBoundingClientRect().top -
        row.closest('.cm-scroll, .cm-hist-list').getBoundingClientRect().top""")


def prune_chat_events(path, group, stale, fence):
    # 只改隔离夹具的事件日志，触发与生产保留期相同的清理高水位更新。
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=rw", uri=True)) as db, db:
        assert stale < fence, "裁剪边界必须高于离线客户端的游标"
        deleted = db.execute("DELETE FROM chat_realtime_events WHERE group_id=? AND seq<=?", (group, fence)).rowcount
        floor = db.execute("SELECT seq FROM chat_realtime_pruned WHERE group_id=?", (group,)).fetchone()
        assert deleted and floor == (fence,), f"事件裁剪未把群游标边界推进到 {fence}，实际为 {floor}"


def check_expired_cursor(sender, receiver, args, tag, anchor, overlay, overlay_row, stale):
    page = receiver.page
    main_top, overlay_top = row_top(anchor), row_top(overlay_row)

    def around_response(mid):
        def matches(response):
            url = urlsplit(response.url)
            return (response.request.method == "GET" and url.path == receiver.messages
                    and parse_qs(url.query).get("around") == [mid])

        return matches

    disconnected = receiver.connections
    receiver.allow_socket(False)
    receiver.set_poll_blocked(True)
    receiver.connected.close(code=4001, reason="本地验收模拟游标离线过期")
    try:
        missed = sender.send(f"浏览器游标过期期间消息 {tag}")
        delivered = sender.wait_frame("batch", mid=missed)
        prune_chat_events(args.db, args.group, stale, delivered["cursor"])
        # 读取实际视口第一行。历史层初次跳转会居中，中心消息未必是恢复请求的锚点。
        visible_anchor = """row => {
            const scroller = row.closest('.cm-scroll, .cm-hist-list');
            const top = scroller.getBoundingClientRect().top + scroller.clientTop;
            return [...scroller.querySelectorAll('.cm-row[data-row]')]
                .find(item => item.getBoundingClientRect().bottom > top)?.dataset.row;
        }"""
        main_id = anchor.evaluate(visible_anchor)
        overlay_id = overlay_row.evaluate(visible_anchor)
        assert main_id and overlay_id and main_id != overlay_id, "主列表与历史覆盖层应有两个有效的视口锚点"
        with (page.expect_response(around_response(main_id)) as main_fetch,
              page.expect_response(around_response(overlay_id)) as overlay_fetch):
            receiver.allow_socket(True)
            reset = receiver.wait_frame("reset", after_connection=disconnected)
            receiver.set_poll_blocked(False)
    finally:
        receiver.allow_socket(True)
        receiver.set_poll_blocked(False)

    for mid, fetch in ((main_id, main_fetch), (overlay_id, overlay_fetch)):
        response = fetch.value
        assert response.ok, f"恢复锚点 {mid} 的 HTTP 请求失败，状态 {response.status}"
        assert any(str(m["id"]) == mid for m in response.json()["items"]), f"恢复请求未取回实际锚点 {mid}"
    reset_index = next(index for index, (_, frame) in enumerate(receiver.frames, 1) if frame is reset)
    ready = receiver.wait_frame("ready", after_frame=reset_index)
    assert ready["cursor"] == delivered["cursor"], "重新订阅未使用清理后的新游标"
    print(f"收到真实游标过期 reset 并重新就绪，旧游标 {stale}，新游标 {ready['cursor']}，HTTP 取回主窗锚点 {main_id} 和历史层锚点 {overlay_id}")

    expect(overlay).to_be_visible(timeout=2000)
    assert abs(row_top(anchor) - main_top) <= 3, "游标过期后主列表历史锚点跳动"
    assert abs(row_top(overlay_row) - overlay_top) <= 3, "游标过期后历史覆盖层锚点跳动"

    body = f"浏览器恢复游标后的实时消息 {tag}"
    mid = sender.send(body)
    frame = receiver.wait_frame("batch", after_frame=reset_index, mid=mid)
    assert frame["from"] == ready["cursor"], "恢复后的首条实时消息未从新游标投递"
    expect(overlay).to_be_visible(timeout=TIMEOUT)
    expect(receiver.row(missed)).to_have_count(0)
    expect(receiver.row(mid)).to_have_count(0)
    assert abs(row_top(anchor) - main_top) <= 3, "收到推送后主列表历史锚点跳动"
    assert abs(row_top(overlay_row) - overlay_top) <= 3, "收到推送后历史覆盖层锚点跳动"
    return missed, mid, body


def check_old_window(sender, receiver, args, tag):
    page = receiver.page
    oldest = int(page.locator(".cm-list .cm-row").first.get_attribute("data-row"))
    cursor = receiver.read_cursor()
    page.add_init_script(f"""localStorage.setItem('chatReading:v1', JSON.stringify({{
      [{json.dumps(f'{receiver.user_id}:{receiver.group}')}]: {{
        id: {oldest}, offset: 0, height: 40, width: 0, tail: {cursor}, bottom: false, at: Date.now()
      }}
    }}));""")
    previous = receiver.connections
    page.reload(wait_until="networkidle")
    latest = page.get_by_role("button", name="回到最新消息", exact=False)
    expect(latest).to_be_visible(timeout=TIMEOUT)
    anchor = receiver.row(oldest)
    expect(anchor).to_have_count(1, timeout=TIMEOUT)
    receiver.wait_frame("ready", after_connection=previous)
    old_top = anchor.evaluate("row => row.getBoundingClientRect().top")

    before = len(receiver.read_posts)
    body = f"浏览器旧窗口验收 {tag}"
    mid = sender.send(body)
    frame = receiver.wait_frame("batch", mid=mid, after_connection=previous)
    expect(latest).to_be_visible(timeout=TIMEOUT)
    expect(receiver.row(mid)).to_have_count(0)
    assert abs(anchor.evaluate("row => row.getBoundingClientRect().top") - old_top) <= 3, "旧阅读位置发生跳动"
    page.wait_for_timeout(READ_SETTLE_MS)
    assert_read_posts(receiver, before, [], "历史窗口")
    assert receiver.read_cursor() == cursor, "旧窗口意外推进了服务端已读游标"

    overlay, overlay_row = open_old_overlay(receiver, oldest)
    missed, mid, body = check_expired_cursor(sender, receiver, args, tag, anchor, overlay, overlay_row, frame["cursor"])
    page.wait_for_timeout(READ_SETTLE_MS)
    assert_read_posts(receiver, before, [], "过期恢复后保持历史窗口")
    assert receiver.read_cursor() == cursor, "游标过期恢复意外推进已读游标"
    overlay.get_by_role("button", name="回到当前聊天", exact=True).click()
    expect(latest).to_be_visible(timeout=TIMEOUT)
    latest.click()
    receiver.see(mid, body)
    expect(receiver.row(missed)).to_have_count(1, timeout=TIMEOUT)
    wait_read(receiver, mid)
    assert_read_posts(receiver, before, [mid], "历史窗口回到最新后")
    print(f"通过旧窗口验收，旧阅读窗口保持定位且游标为 {cursor}，回到最新后呈现并标记消息 {mid}")


def check_disabled(sender, receiver, args, tag):
    with chat_controls(args.db, args.group) as change:
        change(disabled=True)
        receiver.wait_frame("disabled")
        after_disabled = len(receiver.requests)
        body = f"浏览器回退轮询验收 {tag}"
        mid = sender.send(body)
        receiver.see(mid, body)
        assert receiver.message_gets(after_disabled, incremental=True), "关闭实时后未恢复 HTTP 消息轮询"
        assert all(not any(m.get("id") == mid for m in frame.get("items", []))
                   for _, frame in receiver.frames), "关闭后仍通过 WS 接收群消息"
    print(f"通过服务端关闭实时后的轮询验收，消息 {mid}")


def check_revoked_overlay(receiver, args):
    # 放在所有共用夹具的场景之后。恢复实时后重载页面，避开退回轮询的等待窗口。
    previous = receiver.connections
    receiver.page.reload(wait_until="networkidle")
    receiver.wait_frame("ready", after_connection=previous)
    oldest = int(receiver.page.locator(".cm-list .cm-row").first.get_attribute("data-row"))
    overlay, _ = open_old_overlay(receiver, oldest)
    before_revoke = len(receiver.frames)
    with closing(sqlite3.connect(f"{args.db.resolve().as_uri()}?mode=rw", uri=True)) as db, db:
        removed = db.execute("DELETE FROM chat_members WHERE group_id=? AND user_id=?",
                             (args.group, receiver.user_id)).rowcount
        assert removed == 1, "撤权验收缺少测试群成员"
    receiver.wait_frame("revoked", after_frame=before_revoke)
    expect(overlay).to_have_count(0, timeout=TIMEOUT)
    expect(receiver.input).to_have_count(0, timeout=TIMEOUT)
    expect(receiver.page.locator(".cm-list .cm-row")).to_have_count(0, timeout=TIMEOUT)
    response = receiver.context.request.get(f"{receiver.origin}{receiver.messages}")
    assert response.status == 403, f"撤权后的真实历史 HTTP 应拒绝访问，实际为 {response.status}"
    print("通过真实撤权验收，清除历史层和主列表，HTTP 返回 403")


def check_shadow(sender, receiver, args, tag):
    clients = (sender, receiver)
    with chat_controls(args.db, args.group) as change:
        frames = [len(client.frames) for client in clients]
        change(shadow=True)
        for client, previous in zip(clients, frames):
            client.wait_frame("ready", after_frame=previous)
            assert client.subscriptions[-1]["mode"] == "shadow"
            client.go_latest()

        page = receiver.page
        receiver.set_poll_blocked(True)
        try:
            body = f"浏览器影子比对验收 {tag}"
            shadow = sender.send(body)
            receiver.wait_frame("batch", mid=shadow, after_frame=frames[1])
            page.wait_for_function("window.testShadow?.batches > 0")
            expect(receiver.row(shadow)).to_have_count(0)
        finally:
            receiver.set_poll_blocked(False)
        receiver.see(shadow, body)
        stats = page.wait_for_function("window.testShadow?.compared > 0 && window.testShadow").json_value()
        assert stats["mismatch"] == 0, "影子阶段同快照比对发生差异"
        assert set(stats) == {"batches", "compared", "mismatch"}, "影子诊断输出了计数以外的信息"
        wait_read(receiver, shadow)

        frames = [len(client.frames) for client in clients]
        change()
        for client, previous in zip(clients, frames):
            client.wait_frame("ready", after_frame=previous)
            assert client.subscriptions[-1]["mode"] == "live"
        before_send = [len(client.requests) for client in clients]
        body = f"浏览器切换实时验收 {tag}"
        live = sender.send(body)
        receiver.wait_frame("batch", mid=live, after_frame=frames[1])
        receiver.see(live, body)
        page.wait_for_timeout(4200)
        for client, start in zip(clients, before_send):
            assert client.message_gets(start) == [], "影子切为实时后仍请求群消息 GET"
    print(f"通过影子到实时切换验收，影子比对 {stats['compared']} 条、差异 {stats['mismatch']} 条，消息 {shadow}、{live}")


def check_popout(sender, receiver, tag):
    page = receiver.page
    assert page.evaluate("typeof window.documentPictureInPicture?.requestWindow === 'function'"), "本机 Chromium 缺少文档画中画能力"
    page.get_by_role("link", name="图廊", exact=True).click()
    page.get_by_role("button", name="打开群聊", exact=True).click()
    pick = page.get_by_role("combobox", name="切换群", exact=True)
    if pick.is_visible():
        pick.select_option(str(receiver.group))
    page.get_by_role("button", name="置顶浮窗", exact=False).click()
    page.wait_for_function("""() => {
        const doc = documentPictureInPicture.window?.document;
        return doc?.querySelector('link[href*="/chat.css"]')?.sheet && doc.querySelector('.cm-list .cm-row');
    }""")
    connection = receiver.wait_socket_ready()
    try:
        group_name = page.evaluate("documentPictureInPicture.window.document.querySelector('.pip-name').textContent")
        open_main_group(receiver, group_name)
        receiver.go_latest()
        assert receiver.wait_socket_ready() == connection, "打开主窗后建立了额外的 WS 连接"
        assert sum(not s.is_closed() for s in receiver.sockets) == 1, "两窗没有共用一个实际 WS 连接"
        check_read_burst(sender, receiver, tag, popout=True)
        assert receiver.connections == connection, "双窗口收消息时建立了额外的 WS 连接"
    finally:
        page.evaluate("documentPictureInPicture.window?.close()")
        page.wait_for_function("!documentPictureInPicture.window")

    before_send = len(receiver.requests)
    body = f"浏览器关闭浮窗验收 {tag}"
    after = sender.send(body)
    receiver.wait_frame("batch", mid=after, after_connection=connection - 1)
    receiver.see(after, body)
    assert receiver.connections == connection and not receiver.sockets[-1].is_closed(), "关闭浮窗影响了主窗 WS 连接"
    assert receiver.message_gets(before_send) == [], "关闭浮窗后主窗恢复了群消息 GET"
    print(f"通过原生文档画中画验收，两窗共用一个实际 WS 连接，关闭浮窗后原连接继续推送，消息 {after}")


def check_anon_delivery(owner, member, args, role_name, mid, body, readbacks_from, *, edited=False):
    id_field = "changed_ids" if edited else "item_ids"
    notice = owner.wait_frame("notify", mid=mid, field=id_field, after_frame=0)
    numeric_fields = {"group", "subscription", "from", "cursor", "state_cursor"}
    metadata = {name: value for name, value in notice.items()
                if name not in {"type", "item_ids", "changed_ids"}}
    assert numeric_fields <= metadata.keys() <= numeric_fields | {"now"}, "站长 WS 通知字段超出预期元数据"
    assert all(type(value) is int for value in metadata.values()), "站长 WS 通知元数据应为整数"
    assert notice["item_ids"] == ([] if edited else [mid]), "站长 WS 通知的新消息编号不匹配"
    assert notice["changed_ids"] == ([mid] if edited else []), "站长 WS 通知的变更消息编号不匹配"

    subscription = wait_for(owner.page, lambda: next(
        (sub for sub in reversed(owner.subscriptions) if sub["subscription"] == notice["subscription"]), None
    ), "未观察到站长页面发送的 WS 订阅")
    ids = [",".join(str(message_id) for message_id in notice["item_ids"] + notice["changed_ids"])]
    query, response = wait_for(owner.page, lambda: next(
        ((query, response) for query, response in owner.readbacks[readbacks_from:] if query.get("ids") == ids), None
    ), f"站长页面未回读 WS 通知中的消息 {mid}")
    assert query == {"ids": ids, "generation": [subscription["generation"]]}, "回读应使用通知编号与同一订阅的代次"
    assert response.ok, f"站长页面回读失败，HTTP {response.status}"
    items = response.json()["items"]
    assert [item["id"] for item in items] == [mid] and items[0]["body"] == body, "站长回读未取回对应消息版本"
    real = items[0]["user"]
    assert (real["id"], real["username"], real["name"], real["avatar"]) == (
        args.anon_author_id, args.anon_author, args.anon_author_name, args.anon_author_avatar
    ), "站长 HTTP 回读未提供发言者的实名资料"
    assert real["anon"]["owner"] and real["anon"]["name"] == role_name, "站长回读缺少匿名角色标记"

    field = "changed" if edited else "items"
    batch = member.wait_frame("batch", mid=mid, field=field)
    item = next(item for item in batch[field] if item["id"] == mid)
    alias = item["user"]
    assert item["body"] == body and alias["name"] == alias["username"] == role_name, "群友 WS 消息未使用匿名角色"
    assert alias["anon"]["name"] == role_name and "owner" not in alias["anon"], "群友 WS 匿名角色标记不匹配"

    owner_row, member_row = owner.row(mid), member.row(mid)
    visible_body = body + ("（已编辑）" if edited else "")
    owner.see(mid, visible_body)
    member.see(mid, visible_body)
    expect(owner_row.locator(".cm-name")).to_have_text(args.anon_author_name)
    expect(owner_row.locator(".anon-tag")).to_have_text(role_name)
    expect(member_row.locator(".cm-name")).to_have_text(role_name)
    expect(member_row.locator(".anon-tag")).to_have_count(0)
    masked = json.dumps(item, ensure_ascii=False) + member_row.inner_html()
    protected = (str(args.anon_author_id), args.anon_author, args.anon_author_name, args.anon_author_avatar)
    assert all(marker not in masked for marker in protected), "群友的 WS 消息或消息行暴露了发言者的实名资料"


def check_anon_owner(sender_browser, receiver_browser, args, key, tag):
    author = Client(sender_browser, args, args.anon_author, key, group=1)
    settings = author.context.request.put(
        f"{author.origin}/api/chat/groups/{author.group}/anon",
        headers={"Origin": author.origin},
        data={"enabled": True},
    )
    assert settings.ok, f"测试作者开启匿名失败，HTTP {settings.status}"
    anon = settings.json()
    assert anon["active"] and anon["identity"]["name"], "测试作者应持有已生效的匿名角色"
    role_name = anon["identity"]["name"]
    author.page.reload(wait_until="networkidle")
    owner = Client(receiver_browser, args, args.anon_owner, key, group=1)
    member = Client(receiver_browser, args, args.anon_member, key, group=1)
    assert owner.is_owner and not member.is_owner and not author.is_owner, "测试账号的站长状态与夹具不匹配"
    assert author.user_id == args.anon_author_id, "测试作者编号与夹具不匹配"

    for client in (author, owner, member):
        client.go_latest()
        client.wait_socket_ready()

    # 先由群友发一条消息，避免站长界面把同一发言者的相邻消息折叠为没有署名的续行。
    separator_body = f"浏览器匿名群发言分隔 {tag}"
    separator = member.send(separator_body)
    for client in (author, owner, member):
        client.see(separator, separator_body)

    owner_frames = len(owner.frames)
    member_readbacks = len(member.readbacks)
    request_starts = [len(client.requests) for client in (owner, member)]
    for client in (owner, member):
        client.set_poll_blocked(True)
    try:
        before = len(owner.readbacks)
        body = f"浏览器匿名群站长实时验收 {tag}"
        mid = author.send(body)
        check_anon_delivery(owner, member, args, role_name, mid, body, before)

        before = len(owner.readbacks)
        edited_body = f"浏览器匿名群站长编辑验收 {tag}"
        author.edit(mid, edited_body)
        check_anon_delivery(owner, member, args, role_name, mid, edited_body, before, edited=True)
        assert all(frame.get("type") != "batch" for _, frame in owner.frames[owner_frames:]), "站长 WS 收到了完整消息批次"
        assert len(member.readbacks) == member_readbacks, "群友页面意外使用站长回读接口"
        for client, start in zip((owner, member), request_starts):
            assert client.message_gets(start, incremental=True) == [], "验收过程中发生了增量消息轮询"
    finally:
        for client in (owner, member):
            client.set_poll_blocked(False)
    print(f"通过匿名群站长 Chromium 验收，实时与编辑通知只含元数据，页面回读消息 {mid} 并显示实名，群友只看到角色")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default="http://localhost:18794", help="本机验收服务地址")
    parser.add_argument("--group", type=int, default=7, help="启用实时且预先填充历史的测试群 ID")
    parser.add_argument("--sender", default="vps_browser_a", help="已加入测试群的发件账号")
    parser.add_argument("--receiver", default="vps_browser_b", help="已加入测试群的收件账号")
    parser.add_argument("--key-file", type=Path, help="包含 DEV_LOGIN_KEY 的本机 .env 文件")
    parser.add_argument("--db", required=True, type=Path, help="一次性隔离 SQLite 数据库，会裁剪测试群事件并撤销测试成员资格")
    parser.add_argument("--chromium", default=shutil.which("chromium"), help="本机 Chromium 可执行文件路径")
    parser.add_argument("--anon-owner", help="匿名群测试站长账号")
    parser.add_argument("--anon-member", help="匿名群测试普通成员账号")
    parser.add_argument("--anon-author", help="匿名群测试发言账号")
    parser.add_argument("--anon-author-id", type=int, help="匿名群测试发言者的实名编号")
    parser.add_argument("--anon-author-name", help="匿名群测试发言者的实名昵称")
    parser.add_argument("--anon-author-avatar", help="匿名群测试发言者的实名头像地址")
    args = parser.parse_args()
    args.origin = args.origin.rstrip("/")
    origin = urlsplit(args.origin)
    if (origin.scheme != "http" or origin.hostname not in {"localhost", "127.0.0.1", "::1"}
            or origin.username or origin.path or origin.query or origin.fragment):
        parser.error("仅允许测试本机 HTTP 服务地址")
    if args.sender == args.receiver:
        parser.error("发件与收件账号必须不同")
    anon_fixture = (args.anon_owner, args.anon_member, args.anon_author, args.anon_author_id,
                    args.anon_author_name, args.anon_author_avatar)
    if any(anon_fixture) and not all(anon_fixture):
        parser.error("匿名群验收需要完整的站长、普通成员与发言者夹具参数")
    if args.anon_owner and len({args.anon_owner, args.anon_member, args.anon_author}) != 3:
        parser.error("匿名群验收的三个测试账号必须不同")
    key = os.environ.get("CHAT_TEST_KEY")
    if not key and args.key_file:
        for line in args.key_file.read_text().splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "DEV_LOGIN_KEY":
                key = value.strip().strip("'\"")
                break
    if not key:
        parser.error("请通过 --key-file 或 CHAT_TEST_KEY 提供本地测试口令")

    tag = uuid4().hex[:10]
    with sync_playwright() as p:
        # Chromium 直接连接环回地址，其余流量交给本机不可用的代理端口。
        launch = {"headless": True, "executable_path": args.chromium, "args": ["--proxy-server=http://127.0.0.1:1"]}
        sender_browser = p.chromium.launch(**launch)
        receiver_browser = p.chromium.launch(**launch)
        try:
            sender = Client(sender_browser, args, args.sender, key)
            receiver = Client(receiver_browser, args, args.receiver, key)
            check_live(sender, receiver, tag)
            check_read_burst(sender, receiver, tag)
            check_read_leave(sender, receiver, tag)
            check_reconnect(sender, receiver, tag)
            check_resume_from_background(sender, receiver, tag)
            check_old_window(sender, receiver, args, tag)
            check_shadow(sender, receiver, args, tag)
            check_popout(sender, receiver, tag)
            check_disabled(sender, receiver, args, tag)
            check_revoked_overlay(receiver, args)
            if args.anon_owner:
                check_anon_owner(sender_browser, receiver_browser, args, key, tag)
            check_rpc_browser(sender, sender_browser, args, key, tag)
        finally:
            receiver_browser.close()
            sender_browser.close()


if __name__ == "__main__":
    main()
