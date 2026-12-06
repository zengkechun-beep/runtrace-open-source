"""把田协 2026 广东目录（29 场）与数据库已发布赛事逐项对照。

匹配策略：先按日期分组，再在城市 + 名称相似度里挑最像的一条，
避免"深圳马拉松"和"深圳南山半程马拉松"这种互相顶替的误配。
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

CATALOG = SERVER_DIR / "research" / "catalog-verification.json"
NOISE = re.compile(r"[（()）·、,，\-\s—0-9]|马拉松|半程|赛事|环岛|赛$")
BRAND = re.compile(r"^[\u4e00-\u9fa5]{0,6}杯")


def core(name: str) -> str:
    value = unicodedata.normalize("NFKC", name or "")
    value = BRAND.sub("", value)
    value = NOISE.sub("", value)
    return value.lower()


def city_of(text_value: str) -> str:
    head = (text_value or "").split("·")[0].strip()
    return head.removesuffix("市")


def main() -> int:
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))["catalog_items"]
    with get_engine().connect() as conn:
        rows = list(conn.execute(text(
            "select name, city, start_date from events where deleted_at is null order by start_date"
        )))

    taken: set[str] = set()
    missing: list[dict] = []
    for item in catalog:
        candidates = [
            (name, city, str(start_date))
            for name, city, start_date in rows
            if str(start_date) == item["date"] and name not in taken
        ]
        best = None
        best_score = -1
        for name, city, _date in candidates:
            score = 0
            if city_of(city) == city_of(item["city"]):
                score += 2
            left, right = core(name), core(item["name"])
            if left and right and (left in right or right in left):
                score += 3
            score += len(set(left) & set(right))
            if score > best_score:
                best, best_score = name, score
        if best and best_score >= 3:
            taken.add(best)
            print(f"OK   {item['date']} {item['city'][:10]:10s} {item['name']}  ->  库内：{best}")
        else:
            missing.append(item)
            print(f"缺   {item['date']} {item['city'][:10]:10s} {item['name']} [{item['cert']}]")

    print(f"\n目录 {len(catalog)} 场中匹配 {len(catalog) - len(missing)} 场，缺 {len(missing)} 场")
    extra = [
        f"{date} {city} {name}"
        for name, city, date in rows
        if name not in taken
    ]
    print(f"库内有、目录没对上 {len(extra)} 场：")
    for line in extra:
        print("   多：", line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
