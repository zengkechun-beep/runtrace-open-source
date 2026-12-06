"""试探第一赛道 App 接口：赛事列表 / 赛事详情。"""

from __future__ import annotations

import json

import httpx

UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    ),
    "Origin": "https://app.sport-china.cn",
    "Referer": "https://app.sport-china.cn/race/",
}


def show(label: str, response: httpx.Response) -> None:
    body = response.text[:400].replace("\n", " ")
    print(f"{label} {response.status_code} {len(response.text)} {body}")


def main() -> int:
    client = httpx.Client(headers=UA, timeout=30, follow_redirects=True)
    bases = ("https://api.sport-china.cn/app/v1", "https://api.sport-china.cn/v1")
    for base in bases:
        for path in ("/offline/detail/list", "/offline/list", "/race/list"):
            try:
                show(base + path, client.get(base + path, params={"page": 1, "pageSize": 5, "pageSize": 5, "size": 5}))
            except Exception as error:  # noqa: BLE001
                print(base + path, "ERR", type(error).__name__)
    # 详情
    for base in bases:
        try:
            show(base + "/offline/detail/1130", client.get(base + "/offline/detail/1130"))
        except Exception as error:  # noqa: BLE001
            print(base, "ERR", type(error).__name__)
    print("--- 尝试从 www 页面 __NUXT__ 里取数据 ---")
    html = client.get("https://www.sport-china.cn/race").text
    marker = html.find("__NUXT__")
    print("nuxt marker at", marker)
    if marker > 0:
        chunk = html[marker : marker + 600]
        print(chunk)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
