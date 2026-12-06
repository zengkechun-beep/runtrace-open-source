"""找出两个 2027 缺口赛事的可用一手页面（承办方子站上的公告/规程）。"""

from __future__ import annotations

import re
import sys
from pathlib import Path

import httpx
from sqlalchemy import select

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.models.discovery import DiscoveryCandidate

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
TAG_RE = re.compile(r"<[^>]+>")


def text_of(html: str) -> str:
    return re.sub(r"\s+", " ", TAG_RE.sub(" ", re.sub(r"<script.*?</script>|<style.*?</style>", " ", html, flags=re.S)))


def main() -> int:
    print("=== 2026 容桂草稿的证据来源（看它用了哪些站点） ===")
    with session_scope() as session:
        rows = session.execute(select(DiscoveryCandidate)).scalars().all()
        for row in rows:
            if "容桂" in (row.name or "") or "女子半程" in (row.name or ""):
                print(f"- {row.name} [{row.status}] {row.start_date}")
                for item in row.evidence or []:
                    print("   ", item.get("kind"), item.get("url"))
                    print("      ", (item.get("summary") or "")[:80])

    print()
    client = httpx.Client(headers=UA, timeout=30, follow_redirects=True)
    print("=== 粤港澳大湾区女子半马子站的 2027 相关文章 ===")
    home = client.get("https://gba-womenmarathon.sport-china.cn/").text
    for href, title in re.findall(r'href="(/news/\d+|/doc/\d+/\d+)"[^>]*>(.*?)</a>', home, re.S)[:40]:
        clean = re.sub(r"\s+", " ", TAG_RE.sub(" ", title)).strip()
        if any(word in clean for word in ("2027", "规程", "报名", "竞赛")):
            print(f"  {href}  {clean[:50]}")
    print()
    print("=== 子站首页正文里带 2027 的句子 ===")
    body = text_of(home)
    for sentence in re.split(r"[。！]", body):
        if "2027" in sentence and len(sentence) < 120:
            print("  -", sentence.strip()[:110])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
