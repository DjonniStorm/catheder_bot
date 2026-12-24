from contextlib import closing
import io
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace
import unittest
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from news_http import make_handler as news_handler
from news_worker import NewsService
from telegram_bridge import Bridge, make_handler as bridge_handler
from telegram_client import TelegramClient, TelegramError


FIXTURE = """<main><section class="view">
<h5><span class="visually-hidden">Заголовок</span><span>Консультация</span></h5>
<div class="text-secondary"><span>author</span><time>21.12.2026 15:24</time></div>
<div class="text-lead"><p>Первая строка.</p><p>Вторая строка.</p></div>
</section></main>"""


class FixtureSource(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/news":
            body = b'<a href="/news/view/657">Older</a><a href="/news/view/658">Latest</a>'
        elif self.path == "/news/view/658":
            body = self.server.fixture
        else:
            body = b"<p>News with id [659] is not found or not exists</p>"
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)


class TelegramStub:
    def __init__(self):
        self.messages = []
        self.fail_next = False

    def open(self, request, timeout):
        self.messages.append((request.full_url, json.loads(request.data)))
        if self.fail_next:
            self.fail_next = False
            raise HTTPError(request.full_url, 503, "retry", {}, io.BytesIO())
        return io.BytesIO(json.dumps({
            "ok": True, "result": {"message_id": 100 + len(self.messages)},
        }).encode())


class IntegrationTest(unittest.TestCase):
    def serve(self, handler):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        return server, f"http://127.0.0.1:{server.server_port}"

    def request(self, base, path, *, method="GET", data=None, mime=None):
        headers = {"Content-Type": mime} if mime else {}
        with urlopen(Request(base + path, data=data, headers=headers, method=method), timeout=5) as response:
            return response.read().decode()

    def token_from_panel(self, base):
        panel = self.request(base, "/")
        return re.search(r'name="csrf" value="([^"]+)"', panel).group(1)

    def form(self, base, path, **fields):
        data = urlencode({"csrf": self.token_from_panel(base), **fields}).encode()
        return self.request(base, path, method="POST", data=data, mime="application/x-www-form-urlencoded")

    def test_news_notification_and_saved_settings(self):
        scratch = Path(self.enterContext(TemporaryDirectory()))
        fixture_path = os.environ.get("TEST_NEWS_HTML")
        source, source_url = self.serve(FixtureSource)
        source.fixture = Path(fixture_path).read_bytes() if fixture_path else FIXTURE.encode()

        caller = TelegramClient()
        fake = TelegramStub()
        caller.opener = fake
        bridge_db = scratch / "telegram.sqlite3"
        bridge = Bridge(bridge_db, caller)
        bridge_server, panel_url = self.serve(bridge_handler(bridge))
        token = "123456:example_mock_token"
        with self.assertRaises(HTTPError) as invalid:
            self.request(panel_url, "/settings", method="POST", data=b"csrf=invalid",
                         mime="application/x-www-form-urlencoded")
        self.assertEqual(invalid.exception.code, 403)
        self.assertIn("Настройки сохранены", self.form(
            panel_url, "/settings", token=token, chat_id="@test_channel", enabled="1"
        ))

        worker = NewsService(SimpleNamespace(source_url=source_url + "/news/view/{id}",
            db=scratch / "news.sqlite3", last_id=657, webhook_url=panel_url + "/hook"))
        _, rest_url = self.serve(news_handler(worker))
        self.assertEqual(json.loads(self.request(rest_url, "/state"))["last_id"], 657)
        published = json.loads(self.request(rest_url, "/poll", method="POST"))
        news = published["news"]
        self.assertEqual(published["status"], "published")
        self.assertEqual(news["id"], 658)
        self.assertNotIn("Заголовок", news["title"])
        self.assertEqual(json.loads(self.request(rest_url, "/news/658")), news)
        self.assertEqual(
            json.loads(self.request(rest_url, "/poll", method="POST")),
            {"id": 659, "status": "not_found"},
        )
        self.assertEqual(json.loads(self.request(rest_url, "/state"))["last_id"], 658)
        self.assertTrue(worker.deliver_next())
        self.assertFalse(worker.deliver_next())
        self.request(panel_url, "/hook", method="POST", mime="application/json", data=json.dumps({
            "event": "news.published", "event_id": "news.published:658", "news": news,
        }).encode())
        self.assertEqual(bridge.summary()[0], 1)

        bridge_server.shutdown()
        restarted = Bridge(bridge_db, caller, news_url=rest_url)
        _, restarted_url = self.serve(bridge_handler(restarted))
        panel = self.request(restarted_url, "/")
        self.assertIn("Токен сохранён", panel)
        self.assertIn('value="@test_channel"', panel)
        self.assertNotIn(token, panel)
        self.assertTrue(restarted.settings().enabled)
        self.assertEqual(restarted.settings().token, token)
        self.form(restarted_url, "/settings", token="", chat_id="@test_channel", enabled="1")
        self.assertEqual(restarted.settings().token, token)
        fake.fail_next = True
        with self.assertRaises(TelegramError):
            restarted.deliver_next()
        self.assertEqual(restarted.summary()[0], 1)
        self.assertTrue(restarted.deliver_next())
        self.assertEqual(restarted.summary()[::2], (0, 102))
        self.assertFalse(Bridge(bridge_db, caller).deliver_next())
        self.assertEqual(fake.messages[0], fake.messages[1])
        endpoint, message = fake.messages[-1]
        self.assertEqual(endpoint, f"https://api.telegram.org/bot{token}/sendMessage")
        self.assertEqual(message["chat_id"], "@test_channel")
        self.assertEqual(message["text"].splitlines()[0], news["title"])
        self.assertNotIn("Новость №658", message["text"])
        self.assertIn(news["text"], message["text"])
        self.assertTrue(message["text"].endswith(news["url"]))
        self.assertIn("ID 103", self.form(restarted_url, "/test"))
        self.form(restarted_url, "/settings", chat_id="@test_channel")
        self.assertIn("Новость №658 отправлена", self.form(restarted_url, "/test-latest"))
        self.assertEqual(fake.messages[-1], (endpoint, message))
        self.assertEqual(restarted.summary()[::2], (0, 102))
        self.assertEqual(json.loads(self.request(rest_url, "/state"))["last_id"], 658)

    def test_failed_messages_remain_queued_after_restart(self):
        scratch = Path(self.enterContext(TemporaryDirectory()))
        path = scratch / "telegram.sqlite3"
        caller = TelegramClient()
        fake = TelegramStub()
        caller.opener = fake
        bridge = Bridge(path, caller)
        bridge.save_settings("123456:example_mock_token", "@test_channel", enabled=True)
        for news_id in (650, 651):
            bridge.receive({
                "event": "news.published",
                "event_id": f"news.published:{news_id}",
                "news": {"id": news_id, "title": f"Test {news_id}", "text": "Test news",
                         "url": f"https://example.test/news/view/{news_id}"},
            })
        fake.fail_next = True
        with self.assertRaises(TelegramError):
            bridge.deliver_next()
        self.assertEqual(bridge.summary()[::2], (2, "—"))

        restarted = Bridge(path, caller)
        self.assertEqual(restarted.summary()[::2], (2, "—"))
        self.assertTrue(restarted.deliver_next())
        self.assertEqual(fake.messages[0], fake.messages[1])
        self.assertEqual(restarted.summary()[::2], (1, 102))
        self.assertTrue(restarted.deliver_next())
        self.assertEqual(fake.messages[-1][1]["text"].splitlines()[0], "Test 651")
        self.assertEqual(restarted.summary()[::2], (0, 103))

    def test_existing_queued_news_loses_old_number_prefix(self):
        scratch = Path(self.enterContext(TemporaryDirectory()))
        path = scratch / "telegram.sqlite3"
        caller = TelegramClient()
        fake = TelegramStub()
        caller.opener = fake
        bridge = Bridge(path, caller)
        bridge.save_settings("123456:example_mock_token", "@test_channel", enabled=True)
        with closing(bridge.connect()) as db, db:
            db.execute("PRAGMA user_version = 0")
            db.execute("INSERT INTO notifications VALUES (?, ?, NULL)",
                       ("news.published:650", "Новость №650\nЗаголовок\n\nТекст"))
        self.assertTrue(Bridge(path, caller).deliver_next())
        self.assertEqual(fake.messages[-1][1]["text"], "Заголовок\n\nТекст")


if __name__ == "__main__":
    unittest.main()
