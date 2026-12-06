"""限量读取公开 HTTPS 页面，抽取结构化 Event 和赛事链接。

页面内容只形成待核实候选；不能直接进入同步表。网络请求仅由管理密钥保护的扫描操作触发。
"""

from __future__ import annotations

import ipaddress
import json
import re
import socket
from dataclasses import dataclass
from datetime import date
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urldefrag, urljoin, urlsplit, urlunsplit

import httpx

from app.core.errors import ValidationFailedError

MAX_BYTES = 512 * 1024
MAX_LINKS = 30
RACE_WORDS = re.compile(r"马拉松|半马|越野|路跑|跑步|marathon|trail\s*run|road\s*race", re.I)


def _assert_public_host(hostname: str, port: int) -> None:
    """域名必须解析到公网地址；否则拒绝，避免把管理接口变成内网代理。"""

    try:
        addresses = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
        if not addresses or any(
            not ipaddress.ip_address(item[4][0]).is_global for item in addresses
        ):
            raise ValueError("private address")
    except (OSError, ValueError) as error:
        raise ValidationFailedError("来源域名无法解析或指向非公网地址") from error


def public_https_url(value: str) -> str:
    """拒绝本机/内网目标与跳转，避免把管理扫描接口变成内网代理。"""

    url = urldefrag(value.strip())[0]
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValidationFailedError("发现来源必须是公开的 HTTPS 网页")
    if parsed.port not in (None, 443):
        raise ValidationFailedError("发现来源只允许 443 端口")
    _assert_public_host(parsed.hostname, 443)
    return url


def fetch_public_page(url: str) -> str:
    url = public_https_url(url)
    return _read_document(url)


_META_CHARSET = re.compile(rb'<meta[^>]+charset=["\']?([\w-]+)', re.I)


def _decode(body: bytes, declared: str | None) -> str:
    """按 声明编码 → meta charset → utf-8 → gb18030 的顺序解码。

    广东省内不少政府站仍用 GBK/GB2312，而响应头经常写错成 utf-8，
    直接按响应头解会把中文变成乱码，模型就看不懂公告了。
    """

    candidates: list[str] = []
    if declared:
        candidates.append(declared)
    meta = _META_CHARSET.search(body[:4096])
    if meta:
        candidates.append(meta.group(1).decode("ascii", "ignore"))
    candidates.extend(["utf-8", "gb18030"])
    for charset in candidates:
        try:
            return body.decode(charset)
        except (LookupError, UnicodeDecodeError):
            continue
    return body.decode("utf-8", errors="replace")


def _read_document(url: str) -> str:
    try:
        with httpx.Client(timeout=12, follow_redirects=True, max_redirects=3, trust_env=False) as client:
            with client.stream("GET", url, headers=BROWSER_HEADERS) as response:
                if response.status_code != 200:
                    raise ValidationFailedError(f"来源页面返回 HTTP {response.status_code}")
                final_host = urlsplit(str(response.url)).hostname
                if final_host:
                    _assert_public_host(final_host, 443)
                content_type = response.headers.get("content-type", "").lower()
                if "html" not in content_type and "text/plain" not in content_type:
                    raise ValidationFailedError("来源页面不是 HTML 正文")
                chunks = []
                length = 0
                for chunk in response.iter_bytes():
                    length += len(chunk)
                    if length > MAX_BYTES:
                        raise ValidationFailedError("来源页面过大，已停止读取")
                    chunks.append(chunk)
                return _decode(b"".join(chunks), response.encoding)
    except httpx.HTTPError as error:
        raise ValidationFailedError("无法访问来源页面，请检查网址或稍后重试") from error


def fetch_public_document(url: str) -> str:
    """研究流水线读正文用：接受 http/https 与常见端口，但仍强制公网主机。

    只放宽协议与端口，不放宽"必须是公网地址"：仍然是 SSRF 防护，
    只是承认广东省大量官方公告挂在 http 站点上。
    """

    return _read_document(public_research_url(url))


def public_research_url(value: str) -> str:
    """校验"可公开访问的网页地址"，用于保存线索与官网；不读取网页内容。

    广东省内不少官方站点仍是 http（如 hakka.sport-china.cn），部分政府站还用
    8085、8443 等端口。只认 443 会让真实赛事无法进入赛事库，故这里接受 http/https
    的任意端口，但仍强制公网 DNS 校验、拒绝带账号密码的链接；
    真正抓取正文的 fetch_public_page 依旧只走 https:443。
    """

    url = urldefrag(value.strip())[0]
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValidationFailedError("官网或公告地址必须是公开网页（http 或 https）")
    if parsed.username or parsed.password:
        raise ValidationFailedError("官网或公告地址不能包含账号或密码")
    default_port = 443 if parsed.scheme == "https" else 80
    _assert_public_host(parsed.hostname, parsed.port or default_port)
    return url


# ---- 网页搜索 ---------------------------------------------------------
# 目的只有一个：给 lead 任务找到"真实存在、能打开"的当届公告页面。
# 国内可用的免费搜索结果并不稳定（Bing 会丢中文关键词、Sogou 会出验证码、
# 360 的真实地址藏在无法解析的跳转里），所以这里多引擎依次尝试，全部失败时
# 由调用方明确 blocked，并提示审核人直接贴官方网址。

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9",
}
# 搜索结果里的日历、百科、搜索引擎自身页面都不是赛事来源。
SEARCH_NOISE_HOSTS = (
    "bing.com",
    "sogou.com",
    "so.com",
    "baidu.com",
    "google.",
    "rili.",
    "wannianli",
    "zhihu.com",
    "douban.com",
    "sohu.com/a/",
)


@dataclass(frozen=True)
class SearchHit:
    url: str
    title: str
    engine: str


def _usable_result(href: str, base: str) -> str | None:
    """把搜索结果里的链接规范成可抓取的公网地址；跳转壳与噪声站直接丢弃。"""

    link = urldefrag(urljoin(base, (href or "").strip()))[0]
    parsed = urlsplit(link)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    host = parsed.hostname.lower()
    if any(token in host for token in SEARCH_NOISE_HOSTS):
        return None
    if host.endswith(".so.com") or "so.com/link" in link:
        return None
    if len(link) > 500:
        return None
    return link


def search_bing(query: str, limit: int = 5) -> list[SearchHit]:
    """Bing 的 RSS 结果带真实地址，虽然相关性一般，但链接可用。"""

    response = httpx.get(
        "https://cn.bing.com/search",
        params={"q": query, "format": "rss", "setmkt": "zh-CN"},
        timeout=15,
        follow_redirects=True,
        headers=BROWSER_HEADERS,
    )
    if response.status_code != 200:
        return []
    hits: list[SearchHit] = []
    for item in re.findall(r"<item>(.*?)</item>", response.text, re.S):
        title_match = re.search(r"<title>(.*?)</title>", item, re.S)
        link_match = re.search(r"<link>(.*?)</link>", item, re.S)
        if not link_match:
            continue
        url = _usable_result(unescape(link_match.group(1)), "https://cn.bing.com/")
        if url is None:
            continue
        title = unescape(re.sub(r"<[^>]+>", "", title_match.group(1))).strip() if title_match else ""
        hits.append(SearchHit(url=url, title=title[:200], engine="bing"))
        if len(hits) >= limit:
            break
    return hits


def search_sogou(query: str, limit: int = 5) -> list[SearchHit]:
    """Sogou 结果相关度高，但连续请求会触发验证码；识别到验证码页就返回空。"""

    response = httpx.get(
        "https://www.sogou.com/web",
        params={"query": query},
        timeout=15,
        follow_redirects=True,
        headers=BROWSER_HEADERS,
    )
    if response.status_code != 200 or "anticaptcha" in response.text:
        return []
    hits: list[SearchHit] = []
    for block in re.findall(r"<h3[^>]*>(.*?)</h3>", response.text, re.S):
        href_match = re.search(r'href="([^"]+)"', block)
        if not href_match:
            continue
        url = _usable_result(unescape(href_match.group(1)), "https://www.sogou.com/web")
        if url is None:
            continue
        title = unescape(re.sub(r"<[^>]+>", "", block)).strip()
        hits.append(SearchHit(url=url, title=title[:200], engine="sogou"))
        if len(hits) >= limit:
            break
    return hits


def search_360(query: str, limit: int = 5) -> list[SearchHit]:
    """360 的相关性最好，但多数结果被包在 so.com/link 跳转里，只能取直链。"""

    response = httpx.get(
        "https://www.so.com/s",
        params={"q": query},
        timeout=15,
        follow_redirects=True,
        headers=BROWSER_HEADERS,
    )
    if response.status_code != 200:
        return []
    hits: list[SearchHit] = []
    for block in re.findall(r"<h3[^>]*>(.*?)</h3>", response.text, re.S):
        href_match = re.search(r'href="([^"]+)"', block)
        if not href_match:
            continue
        url = _usable_result(unescape(href_match.group(1)), "https://www.so.com/")
        if url is None:
            continue
        title = unescape(re.sub(r"<[^>]+>", "", block)).strip()
        hits.append(SearchHit(url=url, title=title[:200], engine="360"))
        if len(hits) >= limit:
            break
    return hits


def search_web(queries: list[str], limit: int = 6) -> tuple[list[SearchHit], list[str]]:
    """依次尝试各搜索引擎，返回去重后的命中与失败说明。"""

    hits: list[SearchHit] = []
    errors: list[str] = []
    seen: set[str] = set()
    for query in queries:
        for name, engine in (("Bing", search_bing), ("Sogou", search_sogou), ("360", search_360)):
            try:
                found = engine(query)
            except Exception as error:  # noqa: BLE001 - 单个引擎失败不影响其他引擎
                errors.append(f"{name}「{query}」：{error.__class__.__name__}")
                continue
            if not found:
                errors.append(f"{name}「{query}」：没有返回可用结果")
                continue
            for hit in found:
                if hit.url in seen:
                    continue
                seen.add(hit.url)
                hits.append(hit)
            if len(hits) >= limit:
                return hits[:limit], errors
    return hits[:limit], errors


class _TextParser(HTMLParser):
    """提取页面可见正文，跳过脚本、样式与无语义标签里的内容。"""

    SKIP = ("script", "style", "noscript", "template")

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self.SKIP:
            self._skip += 1
        elif tag in ("p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "section", "article"):
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self.SKIP and self._skip:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if self._skip:
            return
        text = re.sub(r"\s+", " ", data).strip()
        if text:
            self.parts.append(text)


_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)


def parse_page(html: str, limit: int = 6000) -> tuple[str, str]:
    """返回 (标题, 正文)。正文按可见文本拼接并压到 limit 字符以内。"""

    title_match = _TITLE.search(html)
    title = re.sub(r"\s+", " ", title_match.group(1)).strip()[:200] if title_match else ""
    parser = _TextParser()
    parser.feed(html)
    text = re.sub(r"\n{2,}", "\n", "".join(parser.parts))
    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    return title, text[:limit]


class _PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.scripts: list[str] = []
        self.links: list[tuple[str, str]] = []
        self._tag = ""
        self._href = ""
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "title" or (tag == "script" and "ld+json" in (attributes.get("type") or "")):
            self._tag = tag
            self._parts = []
        elif tag == "a" and attributes.get("href"):
            self._tag = "a"
            self._href = attributes["href"] or ""
            self._parts = []

    def handle_data(self, data: str) -> None:
        if self._tag:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag != self._tag:
            return
        value = " ".join(self._parts).strip()
        if tag == "title":
            self.title = value
        elif tag == "script":
            self.scripts.append(value)
        elif tag == "a":
            self.links.append((self._href, value))
        self._tag = ""
        self._parts = []


def _event_nodes(value: object) -> list[dict]:
    if isinstance(value, list):
        return [node for item in value for node in _event_nodes(item)]
    if not isinstance(value, dict):
        return []
    nodes = [value]
    nodes.extend(_event_nodes(value.get("@graph")))
    kind = value.get("@type", "")
    if isinstance(kind, list):
        matching = "Event" in kind or "SportsEvent" in kind
    else:
        matching = kind in ("Event", "SportsEvent")
    return [value] if matching else [node for node in nodes[1:] if node]


def extract_candidates(html: str, page_url: str) -> list[dict]:
    parser = _PageParser()
    parser.feed(html)
    host = urlsplit(page_url).hostname
    found: dict[str, dict] = {}
    for script in parser.scripts:
        try:
            nodes = _event_nodes(json.loads(script))
        except (ValueError, TypeError):
            continue
        for node in nodes:
            name = str(node.get("name") or "").strip()[:200]
            if not name or not RACE_WORDS.search(name):
                continue
            link = urljoin(page_url, str(node.get("url") or page_url))
            if urlsplit(link).hostname != host or urlsplit(link).scheme != "https":
                link = page_url
            link = urldefrag(link)[0]
            raw_date = str(node.get("startDate") or "")[:10]
            try:
                start_date = date.fromisoformat(raw_date)
            except ValueError:
                start_date = None
            location = node.get("location")
            address = location.get("address") if isinstance(location, dict) else None
            city = address.get("addressLocality") if isinstance(address, dict) else None
            found[link] = {
                "url": link[:500], "name": name, "start_date": start_date,
                "city": str(city)[:64] if city else None,
                "description": str(node.get("description") or "")[:2000] or None,
            }
    for href, title in parser.links:
        if len(found) >= MAX_LINKS:
            break
        link = urldefrag(urljoin(page_url, href))[0]
        if urlsplit(link).scheme != "https" or urlsplit(link).hostname != host:
            continue
        if RACE_WORDS.search(title) and link not in found and len(link) <= 500:
            found[link] = {"url": link, "name": title.strip()[:200], "city": None,
                           "start_date": None, "description": None}
    return list(found.values())[:MAX_LINKS]
