"""把田协 2026 广东 A 类名单（research/guangdong-2026-a-class.json）与数据库逐项对照。

用法（在 server/ 目录下）：
    python tools/check_a_class.py
    python tools/check_a_class.py --json

匹配规则（因为数据库里的赛事名常带冠名赞助商，例如"2026蒙牛清远马拉松赛"）：
1. 目录名去掉年份、括号、通用词（马拉松/半马/半程/赛/国际），得到"特征词"；
2. 数据库名去掉年份后必须包含该特征词；
3. 城市必须一致（目录里是"佛山 · 顺德区"这种，取第一段）；
4. 项目类型不能自相矛盾：目录只有半马时，库里名字不能只有全马；
5. 多条命中时取日期最接近的一条，并据此判断是"同一场"还是"日期冲突"。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from app.core.database import get_session_factory  # noqa: E402
from app.models.discovery import DiscoveryCandidate  # noqa: E402
from app.models.event import Event  # noqa: E402

LIST_PATH = SERVER_DIR / "research" / "guangdong-2026-a-class.json"

_GENERIC = ("半程马拉松", "半马", "马拉松", "国际", "赛")
_PAREN = re.compile(r"[（）()·、\-—\s]")
_YEAR = re.compile(r"20\d\d\s*年?")
_CITY_SPLIT = re.compile(r"[·\s/]")


def core_name(value: str) -> str:
    text = unicodedata.normalize("NFKC", value or "")
    text = _YEAR.sub("", text)
    text = _PAREN.sub("", text)
    for word in _GENERIC:
        text = text.replace(word, "")
    return text


def flat(value: str) -> str:
    """去掉年份与标点，但保留冠名商，用于"包含"判断。"""
    text = unicodedata.normalize("NFKC", value or "")
    text = _YEAR.sub("", text)
    return _PAREN.sub("", text)


def city_of(value: str) -> str:
    return _CITY_SPLIT.split((value or "").strip())[0].replace("市", "")


def half_only(project: str) -> bool:
    return "半程" in project and "全程" not in project


def full_only(project: str) -> bool:
    return "全程" in project and "半程" not in project


def load_db():
    with get_session_factory()() as session:
        events = [
            event
            for event in session.query(Event).filter(Event.deleted_at.is_(None)).all()
        ]
        drafts = [
            draft
            for draft in session.query(DiscoveryCandidate)
            .filter(
                DiscoveryCandidate.status == "pending",
                DiscoveryCandidate.proposal.isnot(None),
            )
            .all()
        ]
    return events, drafts


def _pool(events, drafts):
    pool = []
    for event in events:
        pool.append(
            {
                "kind": "published",
                "name": event.name,
                "city": event.city,
                "date": str(event.start_date)[:10],
                "flat": flat(event.name),
                "id": str(event.id),
            }
        )
    for draft in drafts:
        proposal = draft.proposal or {}
        pool.append(
            {
                "kind": "pending",
                "name": proposal.get("name") or "",
                "city": proposal.get("city") or "",
                "date": (proposal.get("start_date") or "")[:10],
                "flat": flat(proposal.get("name") or ""),
                "id": str(draft.id),
            }
        )
    return pool


def _near(catalog_date: str, other: str) -> int:
    try:
        delta = (date.fromisoformat(catalog_date) - date.fromisoformat(other)).days
    except ValueError:
        return 9999
    return abs(delta)


def classify(rows, events, drafts):
    pool = _pool(events, drafts)
    results = []
    for row in rows:
        token = core_name(row["name"])
        want_city = city_of(row["city"])
        matches = [
            item
            for item in pool
            if token
            and token in item["flat"]
            and item["city"].replace("市", "") == want_city
        ]
        if half_only(row.get("project", "")):
            matches = [m for m in matches if "半" in m["name"] or "半" not in m["name"]]
        if full_only(row.get("project", "")):
            matches = [m for m in matches if "半程" not in m["name"]]
        if not matches:
            results.append({"state": "missing", "catalog": row})
            continue
        matches.sort(key=lambda item: _near(row["date"], item["date"]))
        best = matches[0]
        results.append(
            {
                "state": best["kind"],
                "catalog": row,
                "db_name": best["name"],
                "db_city": best["city"],
                "db_date": best["date"],
                "date_conflict": best["date"] != row["date"],
                "id": best["id"],
            }
        )
    return results


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    rows = json.loads(LIST_PATH.read_text(encoding="utf-8"))
    events, drafts = load_db()
    results = classify(rows, events, drafts)

    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2))
        return 0

    counts = {"published": 0, "pending": 0, "missing": 0, "conflict": 0}
    for item in results:
        counts[item["state"]] += 1
        catalog = item["catalog"]
        if item["state"] == "missing":
            print(f"MISSING  目录 {catalog['date']} {catalog['city']} {catalog['name']}")
            continue
        label = "已发布" if item["state"] == "published" else "待审草稿"
        conflict = ""
        if item["date_conflict"]:
            counts["conflict"] += 1
            conflict = f"  [日期冲突 目录={catalog['date']} 官方={item['db_date']}]"
        print(
            f"OK {label} 目录 {catalog['date']} {catalog['city']} {catalog['name']}"
            f"  ->  {item['db_name']}（{item['db_city']} {item['db_date']}）{conflict}"
        )
    print(
        f"\n合计 {len(results)} 场 A 类：已发布 {counts['published']}，待审 {counts['pending']}，"
        f"缺 {counts['missing']}，其中日期与目录不一致 {counts['conflict']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
