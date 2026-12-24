"""Poll a department news page and expose parsed news over a local JSON API."""

import argparse
from http.server import ThreadingHTTPServer
import logging
import os
from threading import Thread
from urllib.parse import urlsplit

from news_http import make_handler
from news_source import MAX_ID
from news_worker import NewsService


LOG = logging.getLogger("news")


def validate_url(value):
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("ожидается абсолютный HTTP(S) URL")
    _ = parsed.port


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-url", default=os.environ.get("NEWS_SOURCE_URL"),
                        help="URL template, e.g. https://example.org/news/view/{id}")
    parser.add_argument("--webhook-url", default=os.environ.get("NEWS_WEBHOOK_URL"))
    parser.add_argument("--last-id", type=int, default=649,
                        help="Initial cursor for a new database (default: %(default)s)")
    parser.add_argument("--interval", type=int, default=60, help="Polling and retry interval in seconds")
    parser.add_argument("--db", default="news.sqlite3")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not args.source_url or "{id}" not in args.source_url:
        parser.error("--source-url или NEWS_SOURCE_URL должен содержать {id}")
    if not 0 <= args.last_id < MAX_ID or args.interval < 1 or not 1 <= args.port <= 65535:
        parser.error("Проверьте --last-id, --interval и --port")
    try:
        validate_url(args.source_url.format(id=1))
        if args.webhook_url:
            validate_url(args.webhook_url)
    except (ValueError, KeyError, IndexError, AttributeError) as error:
        parser.error(f"Ошибка в настройках URL: {error}")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    service = NewsService(args)
    with ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(service)) as server:
        workers = [Thread(target=service.poll_loop, name="poller")]
        if args.webhook_url:
            workers.append(Thread(target=service.delivery_loop, name="webhook"))
        for worker in workers:
            worker.start()
        LOG.info("REST API: http://127.0.0.1:%s", args.port)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            service.stop.set()
            service.delivery_ready.set()
            for worker in workers:
                worker.join()


if __name__ == "__main__":
    main()
