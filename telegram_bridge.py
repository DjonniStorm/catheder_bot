"""Local webhook client for forwarding news_service events to Telegram."""

import argparse
from contextlib import closing
from dataclasses import dataclass
from html import escape
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
from pathlib import Path
import re
import secrets
import sqlite3
from string import Template
from threading import Event, Thread
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

from telegram_client import TelegramClient, TelegramError, news_message


LOG = logging.getLogger("telegram_bridge")
PANEL = Template(Path(__file__).with_name("telegram_panel.html").read_text(encoding="utf-8"))
MAX_REQUEST = 4_000_000


@dataclass(frozen=True)
class Settings:
    token: str = ""
    chat_id: str = ""
    enabled: bool = False


class Bridge:
    def __init__(self, path, client, retry_interval=30, news_url="http://127.0.0.1:8000"):
        self.path = path
        self.client = client
        self.retry_interval = retry_interval
        self.news_url = news_url.rstrip("/")
        self.stop = Event()
        self.ready = Event()
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS settings (
                    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                    token TEXT NOT NULL,
                    chat_id TEXT NOT NULL,
                    enabled INTEGER NOT NULL
                );
                INSERT OR IGNORE INTO settings VALUES (1, '', '', 0);
                CREATE TABLE IF NOT EXISTS notifications (
                    event_id TEXT PRIMARY KEY NOT NULL,
                    text TEXT NOT NULL,
                    message_id INTEGER
                );
            """)
            db.execute("BEGIN IMMEDIATE")
            if db.execute("PRAGMA user_version").fetchone()[0] == 0:
                # Existing queued messages already contain the old rendered heading.
                db.execute("""
                    WITH legacy(event_id, prefix) AS (
                        SELECT event_id,
                               'Новость №' || substr(event_id, length('news.published:') + 1) || char(10)
                        FROM notifications
                        WHERE message_id IS NULL AND event_id LIKE 'news.published:%'
                    )
                    UPDATE notifications
                    SET text = substr(text, length(legacy.prefix) + 1)
                    FROM legacy
                    WHERE notifications.event_id = legacy.event_id
                        AND substr(text, 1, length(legacy.prefix)) = legacy.prefix
                """)
                db.execute("PRAGMA user_version = 1")

    def connect(self):
        return sqlite3.connect(self.path)

    def settings(self):
        with closing(self.connect()) as db:
            token, chat_id, enabled = db.execute(
                "SELECT token, chat_id, enabled FROM settings WHERE singleton = 1"
            ).fetchone()
        return Settings(token, chat_id, bool(enabled))

    def save_settings(self, token, chat_id, enabled, clear_token=False):
        if token and not re.fullmatch(r"[0-9]{1,32}:[A-Za-z0-9_-]{1,128}", token):
            raise ValueError("Проверьте формат токена BotFather")
        if chat_id and not re.fullmatch(r"(?:@[A-Za-z0-9_]{1,64}|-?[0-9]{1,20})", chat_id):
            raise ValueError("Укажите канал в формате @username или числовой chat ID")
        if clear_token and token:
            raise ValueError("Чтобы заменить токен, снимите флажок удаления")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            current_token = db.execute("SELECT token FROM settings WHERE singleton = 1").fetchone()[0]
            token = "" if clear_token else (token or current_token)
            if enabled and not (token and chat_id):
                raise ValueError("Для автопубликации нужны токен и канал")
            db.execute(
                "UPDATE settings SET token = ?, chat_id = ?, enabled = ? WHERE singleton = 1",
                (token, chat_id, enabled),
            )
        self.ready.set()

    def receive(self, event):
        if not isinstance(event, dict) or event.get("event") != "news.published":
            raise ValueError("Ожидается событие news.published")
        news = event.get("news")
        if not isinstance(news, dict) or type(news.get("id")) is not int or news["id"] <= 0:
            raise ValueError("В событии отсутствует ID новости")
        event_id = f"news.published:{news['id']}"
        if event.get("event_id") != event_id:
            raise ValueError("event_id не совпадает с ID новости")
        if any(not isinstance(news.get(key), str) or not news[key] for key in ("title", "text", "url")):
            raise ValueError("В событии отсутствует заголовок, текст или ссылка")
        if len(news["url"]) > 1000 or urlsplit(news["url"]).scheme not in {"https", "http"}:
            raise ValueError("В событии некорректная ссылка")
        with closing(self.connect()) as db, db:
            db.execute(
                "INSERT OR IGNORE INTO notifications (event_id, text) VALUES (?, ?)",
                (event_id, news_message(news)),
            )
        self.ready.set()

    def summary(self):
        with closing(self.connect()) as db:
            pending = db.execute(
                "SELECT count(*) FROM notifications WHERE message_id IS NULL"
            ).fetchone()[0]
            latest = db.execute("SELECT text FROM notifications ORDER BY rowid DESC LIMIT 1").fetchone()
            sent = db.execute(
                "SELECT message_id FROM notifications WHERE message_id IS NOT NULL ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
        return pending, latest[0] if latest else "", sent[0] if sent else "—"

    def send_test(self):
        config = self.settings()
        if not config.token or not config.chat_id:
            raise ValueError("Сначала сохраните токен и канал")
        return self.client.send(config.token, config.chat_id, "Тестовое сообщение бота новостей.")

    def send_latest_test(self):
        config = self.settings()
        if not config.token or not config.chat_id:
            raise ValueError("Сначала сохраните токен и канал")
        try:
            with urlopen(f"{self.news_url}/latest", timeout=35) as response:
                news = json.load(response)
            text = news_message(news)
        except HTTPError as error:
            error.close()
            raise TelegramError(f"REST-сервис ответил HTTP {error.code} при получении последней новости") from None
        except (OSError, HTTPException, ValueError, KeyError, TypeError):
            raise TelegramError("Не удалось получить последнюю новость из REST-сервиса") from None
        return news["id"], self.client.send(config.token, config.chat_id, text)

    def deliver_next(self):
        config = self.settings()
        if not config.enabled:
            return False
        with closing(self.connect()) as db:
            row = db.execute(
                "SELECT event_id, text FROM notifications WHERE message_id IS NULL ORDER BY rowid LIMIT 1"
            ).fetchone()
        if row is None:
            return False
        event_id, text = row
        message_id = self.client.send(config.token, config.chat_id, text)
        with closing(self.connect()) as db, db:
            db.execute("UPDATE notifications SET message_id = ? WHERE event_id = ?", (message_id, event_id))
        LOG.info("Опубликовано %s, message_id=%s", event_id, message_id)
        return True

    def run(self):
        while not self.stop.is_set():
            self.ready.clear()
            try:
                while not self.stop.is_set() and self.deliver_next():
                    pass
            except (TelegramError, sqlite3.Error) as error:
                LOG.warning("Очередь Telegram: %s", error)
            self.ready.wait(self.retry_interval)


def make_handler(bridge):
    csrf_token = secrets.token_urlsafe(32)

    class Handler(BaseHTTPRequestHandler):
        def respond(self, status, content=b"", content_type="text/plain; charset=utf-8"):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy",
                             "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; "
                             "base-uri 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(content)

        def local_host(self):
            host = self.headers.get("Host", "").partition(":")[0].lower()
            if host in {"127.0.0.1", "localhost"}:
                return True
            self.respond(403, b"Local client only")
            return False

        def panel(self, status=200, notice=""):
            config = bridge.settings()
            pending, preview, message_id = bridge.summary()
            html = PANEL.substitute(
                csrf=csrf_token, notice=escape(notice), chat_id=escape(config.chat_id, quote=True),
                token_status="Токен сохранён" if config.token else "Токен ещё не задан",
                checked="checked" if config.enabled else "",
                pending=pending, message_id=message_id,
                preview=escape(preview or "Сервис ещё не передал ни одной новости."),
            )
            self.respond(status, html.encode(), "text/html; charset=utf-8")

        def do_GET(self):
            if self.local_host():
                if self.path == "/":
                    self.panel()
                else:
                    self.respond(404)

        def do_POST(self):
            if not self.local_host():
                return
            if self.path not in {"/hook", "/settings", "/test", "/test-latest"}:
                self.respond(404)
                return
            try:
                size = int(self.headers.get("Content-Length", "-1"))
                if not 0 <= size <= MAX_REQUEST:
                    raise ValueError("Некорректный размер запроса")
                mime = "application/json" if self.path == "/hook" else "application/x-www-form-urlencoded"
                if self.headers.get_content_type() != mime:
                    self.respond(415)
                    return
                raw = self.rfile.read(size).decode("utf-8")
                if self.path == "/hook":
                    bridge.receive(json.loads(raw))
                    self.respond(204)
                    return

                fields = {key: values[0] for key, values in parse_qs(
                    raw, keep_blank_values=True, max_num_fields=8
                ).items()}
                if not secrets.compare_digest(fields.get("csrf", "").encode(), csrf_token.encode()):
                    self.respond(403)
                    return
                if self.path == "/settings":
                    bridge.save_settings(
                        fields.get("token", "").strip(), fields.get("chat_id", "").strip(),
                        fields.get("enabled") == "1", fields.get("clear_token") == "1",
                    )
                    self.panel(notice="Настройки сохранены")
                elif self.path == "/test":
                    message_id = bridge.send_test()
                    self.panel(notice=f"Тестовое сообщение отправлено, ID {message_id}")
                else:
                    news_id, message_id = bridge.send_latest_test()
                    self.panel(notice=f"Новость №{news_id} отправлена в Telegram, ID сообщения {message_id}")
            except TelegramError as error:
                self.panel(502, str(error))
            except (UnicodeError, ValueError) as error:
                if self.path == "/hook":
                    self.respond(400, b"Invalid news event")
                else:
                    self.panel(400, str(error))
            except sqlite3.Error:
                LOG.exception("Ошибка базы Telegram-клиента")
                self.respond(503, b"Database unavailable")

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default="telegram.sqlite3")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--news-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port должен быть от 1 до 65535")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    bridge = Bridge(args.db, TelegramClient(), news_url=args.news_url)
    with ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(bridge)) as server:
        worker = Thread(target=bridge.run, name="telegram-delivery")
        worker.start()
        LOG.info("Панель Telegram http://127.0.0.1:%s/", args.port)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            bridge.stop.set()
            bridge.ready.set()
            worker.join()


if __name__ == "__main__":
    main()
