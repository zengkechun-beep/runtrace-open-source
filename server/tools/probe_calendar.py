"""一次性探测：第一赛道（新中体育）赛事日历的分页与接口形态。

用法：python tools/probe_calendar.py
"""

from __future__ import annotations

import re

import httpx

UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    )
}


def main() -> int:
    client = httpx.Client(headers=UA, timeout=25, follow_redirects=True)
    response = client.get("https://www.sport-china.cn/race")
    html = response.text
    print("status", response.status_code, "len", len(html))

    print("script srcs:", re.findall(r'<script[^>]+src="([^"]+)"', html)[:8])
    print("form/action:", re.findall(r'<form[^>]*action="([^"]*)"', html)[:5])
    print("page links:", re.findall(r'href="([^"]*page[^"]*)"', html)[:10])
    print("api-ish:", sorted(set(re.findall(r'/(?:api|ajax)/[A-Za-z0-9_\-/]+', html)))[:15])
    print("more btn:", re.findall(r'<a[^>]*>\s*获取更多\s*</a>', html)[:3])
    print("detail ids:", re.findall(r"offline/detail/(\d+)", html)[:30])

    for path in ("/race?page=2", "/race/index?page=2", "/race/page/2", "/race/list"):
        try:
            other = client.get("https://www.sport-china.cn" + path)
            names = re.findall(r"2026[^<>\"]{2,30}马拉松|2027[^<>\"]{2,30}马拉松", other.text)
            print(path, other.status_code, "len", len(other.text), "races", len(set(names)))
        except Exception as error:  # noqa: BLE001
            print(path, "ERR", type(error).__name__, error)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
