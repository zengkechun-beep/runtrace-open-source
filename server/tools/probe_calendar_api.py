"""探测第一赛道站点用到的接口地址。"""

from __future__ import annotations

import re

import httpx

UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    )
}


def scan(client: httpx.Client, url: str) -> None:
    response = client.get(url)
    print("==", url, response.status_code, len(response.text))
    text = response.text
    for pattern in (
        r'https?://[a-z0-9\.\-]*sport-china\.cn/[A-Za-z0-9_\-/\.]{0,40}',
        r'"/api/[A-Za-z0-9_\-/\.]{0,50}"',
        r'baseURL[^,;]{0,80}',
        r'__NUXT__',
    ):
        hits = sorted(set(re.findall(pattern, text)))[:12]
        if hits:
            print("  ", pattern, "->", hits)


def main() -> int:
    client = httpx.Client(headers=UA, timeout=30, follow_redirects=True)
    scan(client, "https://www.sport-china.cn/_nuxt/DgwHHDce.js")
    scan(client, "https://app.sport-china.cn/race/static/js/app.2d332172.js")
    for candidate in (
        "https://www.sport-china.cn/api/race/list",
        "https://app.sport-china.cn/api/race/list",
        "https://app.sport-china.cn/api/offline/list",
    ):
        try:
            response = client.get(candidate)
            print("try", candidate, response.status_code, response.text[:120].replace("\n", " "))
        except Exception as error:  # noqa: BLE001
            print("try", candidate, "ERR", type(error).__name__)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
