from dataclasses import dataclass
from html.parser import HTMLParser
from http.client import HTTPException
import re
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen


TIMEOUT = 15
MAX_PAGE_BYTES = 2_000_000
MAX_ID = 2**63 - 1
VOID_TAGS = set("area base br col embed hr img input link meta param source track wbr".split())
BLOCK_TAGS = set("p div li ul ol blockquote pre h1 h2 h3 h4 h5 h6 tr".split())


class SourceError(Exception):
    pass


@dataclass(frozen=True)
class News:
    id: int
    url: str
    title: str
    text: str
    author: str | None
    published_at: str | None


class NewsParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.parts = {key: [] for key in ("title", "text", "author", "published_at")}

    def handle_starttag(self, tag, attrs):
        parent = self.stack[-1][1] if self.stack else None
        attrs = dict(attrs)
        classes = set((attrs.get("class") or "").split())
        scope = parent

        if parent == "hidden" or tag in {"script", "style", "template"}:
            scope = "hidden"
        elif "visually-hidden" in classes or "hidden" in attrs:
            scope = "hidden"
        elif tag == "main":
            scope = "main"
        elif parent == "main" and tag == "section" and "view" in classes:
            scope = "news"
        elif parent == "news" and tag == "h5":
            scope = "title"
        elif parent == "news" and "text-lead" in classes:
            scope = "text"
        elif parent == "news" and "text-secondary" in classes:
            scope = "metadata"
        elif parent == "metadata" and tag == "time":
            scope = "published_at"
        elif parent == "metadata" and tag == "span":
            scope = "author"

        if parent == "text" and scope == "text" and (tag in BLOCK_TAGS or tag == "br"):
            self.parts["text"].append("\n")
        if tag not in VOID_TAGS:
            self.stack.append((tag, scope))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            open_tag, scope = self.stack[index]
            if open_tag == tag:
                if scope == "text" and tag in BLOCK_TAGS:
                    self.parts["text"].append("\n")
                del self.stack[index:]
                return

    def handle_data(self, data):
        if self.stack and self.stack[-1][1] in self.parts:
            self.parts[self.stack[-1][1]].append(re.sub(r"\s+", " ", data))

    def value(self, key):
        lines = (line.strip() for line in "".join(self.parts[key]).split("\n"))
        return "\n".join(line for line in lines if line)


def fetch_html(url):
    request = Request(url, headers={"User-Agent": "CathederNews/1.0", "Accept": "text/html"})
    try:
        try:
            response = urlopen(request, timeout=TIMEOUT)
        except HTTPError as error:
            response = error
        with response:
            status = response.code
            if status == 404:
                return status, ""
            page = response.read(MAX_PAGE_BYTES + 1)
            encoding = response.headers.get_content_charset() or "utf-8-sig"
    except (OSError, HTTPException) as error:
        raise SourceError(f"Ошибка запроса к источнику ({type(error).__name__})") from error

    if len(page) > MAX_PAGE_BYTES:
        raise SourceError("Страница превышает допустимый размер")
    try:
        return status, page.decode(encoding)
    except (UnicodeError, LookupError) as error:
        raise SourceError("Не удалось декодировать страницу источника") from error

def fetch_latest_news(source_url):
    status, html = fetch_html(urljoin(source_url, "/news"))
    if not 200 <= status < 300:
        raise SourceError(f"Список новостей ответил HTTP {status}")
    path_prefix, _, path_suffix = urlsplit(source_url).path.partition("{id}")
    pattern = rf"{re.escape(path_prefix)}([0-9]{{1,19}}){re.escape(path_suffix)}(?![0-9])"
    ids = (int(value) for value in re.findall(pattern, html, re.IGNORECASE))
    latest = max((value for value in ids if 0 < value <= MAX_ID), default=None)
    if latest is None:
        raise SourceError("В списке кафедры не найдены ссылки на новости")
    news = fetch_news(latest, source_url)
    if news is None:
        raise SourceError(f"Новость №{latest} из списка кафедры недоступна")
    return news


def fetch_news(news_id, source_url):
    url = source_url.format(id=news_id)
    status, html = fetch_html(url)
    missing = rf"News\s+with\s+id\s*\[\s*{news_id}\s*\]\s+is\s+not\s+found\s+or\s+not\s+exists"
    if status == 404 or re.search(missing, html, re.IGNORECASE):
        return None
    if not 200 <= status < 300:
        raise SourceError(f"Источник ответил HTTP {status}")

    parser = NewsParser()
    parser.feed(html)
    parser.close()
    title = parser.value("title")
    body = parser.value("text")
    if not title or not body:
        raise SourceError("В HTML не найден заголовок или текст новости")
    return News(
        news_id, url, title, body, parser.value("author") or None,
        parser.value("published_at") or None,
    )
