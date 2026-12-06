"""解析第一赛道赛事日历卡片（含分页试探）。"""

from __future__ import annotations

import json
import re

import httpx

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}

CARD_RE = re.compile(
    r'<a href="https://app\.sport-china\.cn/race/#/offline/detail/(\d+)"[^>]*class="race-page-card">'
    r'.*?<div class="race-page-meta">.*?<span>([^<]*)</span></span></div><h3>([^<]*)</h3>'
    r'<p class="race-page-date"><i[^>]*></i><span>([^<]*)</span>',
    re.S,
)


def parse(html: str) -> list[tuple[str, str, str, str]]:
    return CARD_RE.findall(html)


def main() -> int:
    client = httpx.Client(headers=UA, timeout=30, follow_redirects=True)
    base = "https://www.sport-china.cn/race"
    first = client.get(base).text
    cards = parse(first)
    print("cards on page1:", len(cards))
    for card in cards[:5]:
        print("  ", card)

    # 分页试探
    seen = {card[0] for card in cards}
    for query in ("?page=2", "?p=2", "?pageNum=2", "?current=2"):
        html = client.get(base + query).text
        got = parse(html)
        ids = {card[0] for card in got}
        print(query, "cards", len(got), "new ids", len(ids - seen))
        for card in got:
            if card[0] not in seen:
                print("   new:", card)
        seen |= ids

    # NUXT 数据里 raceList 大小
    marker = first.find("__NUXT_DATA__")
    blob = first[marker : marker + 200000]
    print("raceList marker:", blob.find('"raceList"'))
    payload_path = "C:/Users/zkc/AppData/Local/Temp/race_page.html"
    with open(payload_path, "w", encoding="utf-8") as handle:
        handle.write(first)
    print("saved page to", payload_path)
    print("json test:", json.dumps(cards[:2], ensure_ascii=False)[:200])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
