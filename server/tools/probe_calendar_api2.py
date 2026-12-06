"""从第一赛道 App 前端包里找出 /app/v1 接口清单。"""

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
    client = httpx.Client(headers=UA, timeout=30, follow_redirects=True)
    for url in (
        "https://app.sport-china.cn/race/static/js/app.2d332172.js",
        "https://app.sport-china.cn/race/static/js/chunk-vendors.b7ae66a1.js",
    ):
        text = client.get(url).text
        paths = sorted(set(re.findall(r'["\'`](/?(?:app/)?v1/[A-Za-z0-9_\-/{}\.]+)', text)))
        print("==", url.split("/")[-1], len(text), "paths:", len(paths))
        for path in paths[:60]:
            print("  ", path)
        for key in ("offline", "race", "match"):
            hits = sorted(set(re.findall(r'["\'`]([^"\'`]{0,40}%s[^"\'`]{0,40})["\'`]' % key, text)))[:15]
            print("  ~", key, hits)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
