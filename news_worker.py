from contextlib import closing
from dataclasses import asdict
from http.client import HTTPException
import json
import logging
import sqlite3
from threading import Event, Lock
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from news_source import MAX_ID, TIMEOUT, SourceError, fetch_latest_news, fetch_news


LOG = logging.getLogger("news")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class NewsService:
    def __init__(self, args):
        self.args = args
        self.poll_lock = Lock()
        self.stop = Event()
        self.delivery_ready = Event()
        self.webhook = build_opener(NoRedirect())
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS state (
                    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                    last_id INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS news (
                    id INTEGER PRIMARY KEY,
                    payload TEXT NOT NULL,
                    delivered INTEGER NOT NULL DEFAULT 0
                );
            """)
            db.execute("INSERT OR IGNORE INTO state VALUES (1, ?)", (args.last_id,))

    def connect(self):
        return sqlite3.connect(self.args.db)

    def last_id(self):
        with closing(self.connect()) as db:
            return db.execute("SELECT last_id FROM state WHERE singleton = 1").fetchone()[0]

    def get_news(self, news_id):
        with closing(self.connect()) as db:
            row = db.execute("SELECT payload FROM news WHERE id = ?", (news_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def preview(self, news_id):
        return fetch_news(news_id, self.args.source_url)

    def latest(self):
        return fetch_latest_news(self.args.source_url)

    def poll_once(self):
        if not self.poll_lock.acquire(blocking=False):
            return {"status": "busy"}
        try:
            news_id = self.last_id() + 1
            if news_id > MAX_ID:
                raise SourceError("Достигнут максимальный ID")
            LOG.info("Запрашиваем новость #%s", news_id)
            news = self.preview(news_id)
            if news is None:
                LOG.info("Новость #%s пока отсутствует", news_id)
                return {"status": "not_found", "id": news_id}

            payload = asdict(news)
            with closing(self.connect()) as db, db:
                updated = db.execute(
                    "UPDATE state SET last_id = ? WHERE singleton = 1 AND last_id = ?",
                    (news_id, news_id - 1),
                )
                if updated.rowcount == 0:
                    return {"status": "busy"}
                db.execute(
                    "INSERT INTO news (id, payload) VALUES (?, ?)",
                    (news_id, json.dumps(payload, ensure_ascii=False)),
                )
            LOG.info("Новая новость #%s: %s", news_id, news.title)
            self.delivery_ready.set()
            return {"status": "published", "news": payload}
        finally:
            self.poll_lock.release()

    def poll_loop(self):
        LOG.info("Фоновый опрос запущен, пауза между проверками: %s с", self.args.interval)
        while not self.stop.is_set():
            try:
                self.poll_once()
            except (SourceError, sqlite3.Error) as error:
                LOG.warning("Опрос источника: %s", error)
            self.stop.wait(self.args.interval)

    def deliver_next(self):
        with closing(self.connect()) as db:
            row = db.execute(
                "SELECT id, payload FROM news WHERE delivered = 0 ORDER BY id LIMIT 1"
            ).fetchone()
        if row is None:
            return False

        news_id, payload = row
        event = {"event": "news.published", "event_id": f"news.published:{news_id}",
                 "news": json.loads(payload)}
        request = Request(
            self.args.webhook_url,
            data=json.dumps(event, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with self.webhook.open(request, timeout=TIMEOUT):
                pass
        except HTTPError as error:
            error.close()
            LOG.warning("Вебхук для #%s ответил HTTP %s", news_id, error.code)
            return False
        except (OSError, HTTPException) as error:
            LOG.warning("Ошибка доставки вебхука для #%s (%s)", news_id, type(error).__name__)
            return False
        with closing(self.connect()) as db, db:
            db.execute("UPDATE news SET delivered = 1 WHERE id = ?", (news_id,))
        return True

    def delivery_loop(self):
        while not self.stop.is_set():
            self.delivery_ready.clear()
            try:
                while not self.stop.is_set() and self.deliver_next():
                    pass
            except sqlite3.Error as error:
                LOG.warning("Очередь вебхуков: %s", error)
            self.delivery_ready.wait(self.args.interval)
