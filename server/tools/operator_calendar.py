"""把第一赛道（新中体育）赛事日历与数据库对照，找出广东缺口。

思路来自用户（2026-11-26）："可以去赛事的承办公司找"。第一赛道 / 广东新中体育
是广东多场马拉松的运营方，其官网日历与各赛事子站属于承办方一手来源。

用法：
    python tools/operator_calendar.py            # 对照并打印表格
    python tools/operator_calendar.py --json     # 额外输出 JSON 到 research/operator-calendar.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

import httpx
from sqlalchemy import select

# 允许直接 `python tools/operator_calendar.py` 运行：把 server 目录加入模块搜索路径
_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import get_session_factory
from app.models.event import Event

# 广东 21 个地市（与 discovery_service.guangdong_coverage 保持一致）
GUANGDONG_CITIES = (
    "广州", "深圳", "珠海", "汕头", "佛山", "韶关", "河源", "梅州", "惠州", "汕尾",
    "东莞", "中山", "江门", "阳江", "湛江", "茂名", "肇庆", "清远", "潮州", "揭阳", "云浮",
)

CALENDAR_URL = "https://www.sport-china.cn/race"
HOME_URL = "https://www.sport-china.cn/"
UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    )
}

CARD_RE = re.compile(
    r'<a href="https://app\.sport-china\.cn/race/#/offline/detail/(\d+)"[^>]*class="race-page-card">'
    r'.*?<div class="race-page-meta">.*?<span>([^<]*)</span></span></div><h3>([^<]*)</h3>'
    r'<p class="race-page-date"><i[^>]*></i><span>([^<]*)</span>',
    re.S,
)
HOME_EVENT_RE = re.compile(r'<h3>([^<]{4,60}(?:马拉松|欢乐跑|越野|徒步|健康跑)[^<]*)</h3>')

NON_ROAD_EVENT = ("欢乐跑", "越野", "徒步", "健康跑", "亲子", "训练营", "铁人三项", "接力")


def normalize_name(name: str) -> str:
    name = re.sub(r"^20\d\d[届年]?", "", name)
    name = re.sub(r"[（(].*?[)）]", "", name)
    return re.sub(r"[\s·、\-—“”\"'’,，]", "", name)


def city_of(label: str) -> str:
    for city in GUANGDONG_CITIES:
        if city in label:
            return city
    if "广东" in label:
        return ""
    return ""


def fetch(client: httpx.Client) -> tuple[list[dict], list[str]]:
    """返回日历里的赛事列表和抓取过程中的提示。"""
    notes: list[str] = []
    html = client.get(CALENDAR_URL).text
    races = []
    for race_id, place, name, start in CARD_RE.findall(html):
        city = city_of(place)
        if not city:
            continue
        races.append(
            {
                "source": "operator-calendar",
                "operator_id": race_id,
                "name": re.sub(r"\s+", " ", name).strip(),
                "city": city,
                "place": re.sub(r"\s+", " ", place).strip(),
                "start_date": start.strip(),
                "detail_url": f"https://app.sport-china.cn/race/#/offline/detail/{race_id}",
                "kind": "road" if not any(word in name for word in NON_ROAD_EVENT) else "other",
            }
        )
    if not races:
        notes.append("日历页面没有解析出广东赛事")
    return races, notes


def load_published() -> list[dict]:
    factory = get_session_factory()
    with factory() as session:
        rows = session.execute(select(Event).where(Event.deleted_at.is_(None))).scalars().all()
    return [
        {
            "id": str(event.id),
            "name": event.name,
            "city": event.city or "",
            "start_date": event.start_date.strftime("%Y-%m-%d") if event.start_date else "",
        }
        for event in rows
    ]


def compare(race: dict, published: list[dict]) -> str:
    race_key = normalize_name(race["name"])
    for event in published:
        if event["start_date"] != race["start_date"][:10]:
            continue
        event_key = normalize_name(event["name"])
        if race_key == event_key or race_key in event_key or event_key in race_key:
            return f"已有 #{event['id'][:8]}"
    same_day = [event for event in published if event["start_date"] == race["start_date"][:10]]
    if same_day:
        return "同日不同名：" + "；".join(event["name"] for event in same_day)
    return "缺口"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    with httpx.Client(headers=UA, timeout=30, follow_redirects=True) as client:
        races, notes = fetch(client)
        home = client.get(HOME_URL).text
        home_names = {re.sub(r"&quot;", '"', name) for name in HOME_EVENT_RE.findall(home)}

    published = load_published()
    print(f"数据库未删除赛事：{len(published)} 场；承办方日历广东赛事：{len(races)} 场")
    for note in notes:
        print("提示：", note)
    print()
    print(f"{'日期':<12}{'城市':<6}{'类型':<6}{'对照':<28}赛事")
    gaps = []
    for race in sorted(races, key=lambda item: item["start_date"]):
        verdict = compare(race, published)
        if verdict == "缺口":
            gaps.append(race)
        print(f"{race['start_date'][:10]:<12}{race['city']:<6}{race['kind']:<6}{verdict:<28}{race['name']}")
    print()
    if home_names:
        print("首页赛事位（含往年/非广东，供参考）：")
        for name in sorted(home_names)[:12]:
            print("  -", name)
    print()
    print(f"缺口 {len(gaps)} 场：")
    for race in gaps:
        print("  *", race["start_date"][:10], race["city"], race["name"], race["detail_url"])

    if args.json:
        target = Path(__file__).resolve().parents[1] / "research" / "operator-calendar.json"
        with open(target, "w", encoding="utf-8") as handle:
            json.dump({"fetched_at": datetime.now().isoformat(timespec="seconds"), "races": races}, handle, ensure_ascii=False, indent=2)
        print("已写入", target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
