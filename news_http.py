from dataclasses import asdict
from http.server import BaseHTTPRequestHandler
import json
import logging
import re
import sqlite3

from news_source import MAX_ID, SourceError


LOG = logging.getLogger("news")


def make_handler(service):
    class Handler(BaseHTTPRequestHandler):
        def send_json(self, status, data):
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            self.handle_api("GET")

        def do_POST(self):
            self.handle_api("POST")

        def handle_api(self, method):
            path = self.path.partition("?")[0]
            try:
                status, result = self.route(method, path)
            except SourceError as error:
                status, result = 502, {"error": str(error)}
            except sqlite3.Error as error:
                LOG.error("Ошибка базы: %s", error)
                status, result = 503, {"error": "База данных недоступна"}
            self.send_json(status, result)

        def route(self, method, path):
            if method == "POST" and path == "/poll":
                result = service.poll_once()
                return (409 if result["status"] == "busy" else 200), result
            if method == "GET" and path == "/state":
                last_id = service.last_id()
                return 200, {"last_id": last_id, "next_id": last_id + 1}
            if method == "GET" and path == "/latest":
                return 200, asdict(service.latest())
            match = re.fullmatch(r"/(news|preview)/([0-9]{1,19})", path)
            if method == "GET" and match and 0 < (news_id := int(match[2])) <= MAX_ID:
                if match[1] == "preview":
                    news = service.preview(news_id)
                    result = asdict(news) if news else None
                else:
                    result = service.get_news(news_id)
                if result is not None:
                    return 200, result
                return 404, {"error": "Новость не найдена", "id": news_id}
            return 404, {"error": "Маршрут не найден"}

    return Handler
