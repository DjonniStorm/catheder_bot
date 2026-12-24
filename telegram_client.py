"""Telegram Bot API transport and notification text."""

import json
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from http.client import HTTPException


class TelegramError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def news_message(news):
    heading = news["title"]
    if news.get("published_at"):
        heading += f"\n{news['published_at']}"
    content = f"{heading}\n\n{news['text']}"
    link = f"\n\n{news['url']}"
    # Leave room for the link and count Unicode conservatively for Telegram.
    limit = 4096 - len(link.encode("utf-16-le")) // 2
    content_bytes = content.encode("utf-16-le")
    if len(content_bytes) > limit * 2:
        content = content_bytes[: (limit - 1) * 2].decode("utf-16-le", errors="ignore") + "…"
    return content + link


class TelegramClient:
    def __init__(self):
        self.opener = build_opener(NoRedirect())

    def send(self, token, chat_id, text):
        request = Request(
            f"https://api.telegram.org/bot{token}/sendMessage",
            data=json.dumps({"chat_id": chat_id, "text": text}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with self.opener.open(request, timeout=15) as response:
                body = json.load(response)
        except HTTPError as error:
            error.close()
            raise TelegramError(f"Telegram ответил HTTP {error.code}") from None
        except (URLError, OSError, HTTPException, ValueError):
            raise TelegramError("Telegram недоступен или вернул некорректный ответ") from None
        if not isinstance(body, dict) or body.get("ok") is not True:
            raise TelegramError("Telegram отклонил сообщение")
        result = body.get("result")
        if not isinstance(result, dict) or not isinstance(result.get("message_id"), int):
            raise TelegramError("В ответе Telegram отсутствует ID сообщения")
        return result["message_id"]
