"""用中国马拉松官方平台（chinamarathon.com）的赛事日历做广东查漏。

平台首页按日期倒序分页（`?page=N`，每页 24 场），每张卡片给：名称、日期、
"省・市・场地"。本脚本抓取到指定页数为止，只留广东的赛事，再与数据库比对，
输出"平台有、库里没有"（缺口）和"库里有、平台没收录"（可能是本地赛事或 2027 届）。

用法：
    python tools/scan_official_calendar.py                # 默认抓到日期早于 2026-01-01 为止
    python tools/scan_official_calendar.py --pages 40     # 最多抓 40 页
    python tools/scan_official_calendar.py --until 2027-01-01
    python tools/scan_official_calendar.py --json out.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import unicodedata
from dataclasses import dataclass, asdict
from datetime import date
from pathlib import Path

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope  # noqa: E402
from app.services.discovery_fetch import fetch_public_document  # noqa: E402

BASE = "https://chinamarathon.com"
CARD_RE = re.compile(
    r'href="https://chinamarathon\.com/events/(?P<id>\d+)".*?'
    r"<h3[^>]*>(?P<name>.*?)</h3>.*?"
    r"<span>\s*(?P<date>\d{4})年(?P<month>\d{2})月(?P<day>\d{2})日\s*</span>.*?"
    r'<span class="line-clamp-1">\s*(?P<place>[^<]*?)\s*</span>',
    re.S,
)
GUANGDONG = "广东"
# 口径：只比全马/半马路跑。迷你马、10 公里、越野、欢乐跑、彩跑都不算"广东马拉松赛事"，
# 出现在平台上也不该当成缺口，否则清单会被无关赛事灌满。
ROAD_KEYWORD = "马拉松"
NON_ROAD_KEYWORDS = (
    "10km",
    "10公里",
    "5km",
    "5公里",
    "越野",
    "垂直",
    "欢乐跑",
    "健康跑",
    "亲子",
    "徒步",
    "迷你",
    "color run",
    "彩色跑",
    "铁人",
    "接力",
    "训练营",
)


def is_road_race(name: str) -> bool:
    lowered = name.lower()
    if ROAD_KEYWORD not in name:
        return False
    return not any(word in lowered for word in NON_ROAD_KEYWORDS)


@dataclass(frozen=True)
class Card:
    event_id: str
    name: str
    day: str
    place: str
    city: str

    @property
    def key(self) -> str:
        return f"{normalize_name(self.name)}|{self.day}"


def normalize_name(value: str) -> str:
    text = unicodedata.normalize("NFKC", value or "")
    text = re.sub(r"20\d{2}\s*年?", "", text)
    text = re.sub(r"[\s（）()·・、，,．.。\-—―:：\"'“”‘’《》<>]", "", text)
    return text.strip()


def city_of(place: str) -> str:
    parts = [item for item in re.split(r"[・·]", place) if item.strip()]
    if len(parts) >= 2:
        city = parts[1]
        city = re.sub(r"市$", "", city)
        city = re.sub(r"(地区|自治州|盟)$", "", city)
        return city
    return ""


def fetch_page(page: int) -> tuple[list[Card], int]:
    url = f"{BASE}?page={page}"
    html = fetch_public_document(url)
    cards: list[Card] = []
    for match in CARD_RE.finditer(html):
        day = f"{match['date']}-{match['month']}-{match['day']}"
        place = re.sub(r"\s+", "", match["place"])
        name = re.sub(r"<[^>]+>", "", match["name"]).strip()
        cards.append(
            Card(
                event_id=match["id"],
                name=name,
                day=day,
                place=place,
                city=city_of(place),
            )
        )
    return cards, len(html)


def crawl(pages: int, until: date, pause: float = 0.4) -> tuple[list[Card], list[str]]:
    found: list[Card] = []
    errors: list[str] = []
    for page in range(1, pages + 1):
        try:
            cards, _ = fetch_page(page)
        except Exception as error:  # noqa: BLE001 - 抓取失败要记录，不要中断
            errors.append(f"第 {page} 页抓取失败：{error}")
            break
        if not cards:
            errors.append(f"第 {page} 页没有解析到赛事卡片，停止")
            break
        found.extend(cards)
        oldest = min(item.day for item in cards)
        print(f"[page {page}] {len(cards)} 场，最早 {oldest}", flush=True)
        if date.fromisoformat(oldest) < until:
            print(f"[page {page}] 已早于 {until}，停止翻页", flush=True)
            break
        time.sleep(pause)
    return found, errors


def load_db_events() -> tuple[list[dict], list[dict]]:
    """返回 (已发布赛事, 待审草稿)。

    待审草稿也要算"已整理"，否则同一个赛事已经在等审核，查漏还会把它报成缺口。
    """

    from sqlalchemy import select

    from app.models.discovery import DiscoveryCandidate
    from app.models.event import Event

    events: list[dict] = []
    drafts: list[dict] = []
    with session_scope() as session:
        for event in session.execute(
            select(Event).where(Event.deleted_at.is_(None))
        ).scalars():
            events.append(
                {
                    "name": event.name,
                    "day": event.start_date.isoformat() if event.start_date else "",
                    "city": event.city or "",
                }
            )
        for candidate in session.execute(
            select(DiscoveryCandidate).where(DiscoveryCandidate.status == "pending")
        ).scalars():
            proposal = candidate.proposal or {}
            drafts.append(
                {
                    "name": candidate.name or proposal.get("name") or "",
                    "day": candidate.start_date.isoformat()
                    if candidate.start_date
                    else proposal.get("start_date") or "",
                    "city": candidate.city or proposal.get("city") or "",
                }
            )
    return events, drafts


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages", type=int, default=60, help="最多翻多少页（每页 24 场）")
    parser.add_argument("--until", type=str, default="2026-01-01", help="翻到早于这个日期就停")
    parser.add_argument("--json", type=str, default="", help="把结果另存为 JSON")
    parser.add_argument("--all", action="store_true", help="不只广东，打印全国分布概况")
    args = parser.parse_args()

    until = date.fromisoformat(args.until)
    print(f"抓取 {BASE} 的赛事日历，最多 {args.pages} 页，翻到早于 {until} 为止…", flush=True)
    cards, errors = crawl(args.pages, until)

    unique: dict[str, Card] = {}
    for card in cards:
        unique.setdefault(card.key, card)
    print(f"\n共抓到 {len(cards)} 张卡片，去重后 {len(unique)} 场")

    if args.all:
        by_province: dict[str, int] = {}
        for card in unique.values():
            province = re.split(r"[・·]", card.place)[0]
            by_province[province] = by_province.get(province, 0) + 1
        print("\n各省数量（前 15）：")
        for province, count in sorted(by_province.items(), key=lambda item: -item[1])[:15]:
            print(f"  {province}: {count}")

    gd_all = [card for card in unique.values() if card.place.startswith(GUANGDONG)]
    gd = [card for card in gd_all if is_road_race(card.name)]
    gd.sort(key=lambda item: item.day)
    skipped = len(gd_all) - len(gd)
    print(f"\n广东相关卡片 {len(gd_all)} 场，其中全马/半马路跑 {len(gd)} 场（另有 {skipped} 场迷你/10 公里/越野等不计入）")

    db_events, db_drafts = load_db_events()
    known = db_events + db_drafts
    db_keys = {f"{normalize_name(item['name'])}|{item['day']}" for item in known}
    db_norm = {normalize_name(item["name"]): item for item in known}
    draft_names = {normalize_name(item["name"]) for item in db_drafts}

    missing: list[Card] = []
    matched: list[Card] = []
    for card in gd:
        if card.key in db_keys or normalize_name(card.name) in db_norm:
            matched.append(card)
        else:
            missing.append(card)

    print(f"\n已覆盖 {len(matched)} 场（含待审草稿），缺口 {len(missing)} 场")
    if missing:
        print("\n缺口（平台有、库里没有）：")
        for card in missing:
            print(
                f"  {card.day}  {card.city:<4}  {card.name}  ({card.place})  "
                f"{BASE}/events/{card.event_id}"
            )

    platform_keys = {card.key for card in gd}
    platform_names = {normalize_name(card.name) for card in gd}
    db_only = [
        item
        for item in db_events
        if item["name"]
        and normalize_name(item["name"]) not in platform_names
        and f"{normalize_name(item['name'])}|{item['day']}" not in platform_keys
    ]
    if db_only:
        print("\n库里有、该平台未收录（可能是 2027 届、本地赛事或已取消）：")
        for item in sorted(db_only, key=lambda row: row["day"]):
            print(f"  {item['day']}  {item['city']:<4}  {item['name']}")
    if errors:
        print("\n抓取问题：")
        for item in errors:
            print("  -", item)

    if args.json:
        target = Path(args.json)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            json.dumps(
                {
                    "fetched_at": date.today().isoformat(),
                    "platform": BASE,
                    "guangdong": [asdict(card) for card in gd],
                    "missing": [asdict(card) for card in missing],
                    "db_only": db_only,
                    "errors": errors,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        print(f"\n结果已写入 {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
