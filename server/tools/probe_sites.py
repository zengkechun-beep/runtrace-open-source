"""看赛事卡片 HTML 结构，为解析器定型。"""

from __future__ import annotations

import re

import httpx

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}


def main() -> int:
    client = httpx.Client(headers=UA, timeout=30, follow_redirects=True)
    html = client.get("https://www.sport-china.cn/race").text
    index = html.find("offline/detail/1130")
    print(html[max(0, index - 1500) : index + 400])
    print("=" * 60)
    sites = client.get("https://www.sport-china.cn/sites")
    print("sites page", sites.status_code, len(sites.text))
    text = re.sub(r"<[^>]+>", "\n", re.sub(r"<script.*?</script>", "", sites.text, flags=re.S))
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    print(" | ".join(lines[:100]))
    hosts = sorted(set(re.findall(r"https?://([a-z0-9\-]+\.(?:sport-china\.cn|gusto\.cn|[a-z0-9\-]+-marathon\.com|[a-z0-9\-]+marathon\.cn))", sites.text)))
    print("hosts:", len(hosts))
    print(hosts)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
