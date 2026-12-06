"""当前数据面：发布数、待审、城市覆盖、周边与来源。"""

from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

CITIES = [
    "广州", "深圳", "珠海", "汕头", "佛山", "韶关", "湛江", "肇庆", "江门", "茂名",
    "惠州", "梅州", "汕尾", "河源", "阳江", "清远", "东莞", "中山", "潮州", "揭阳", "云浮",
]


def main() -> int:
    with get_engine().connect() as conn:
        published = conn.execute(text(
            "select city, left(name, 40), start_date from events "
            "where deleted_at is null order by start_date"
        )).all()
        pending = conn.execute(text(
            "select count(*) from discovery_candidates where status = 'pending'"
        )).scalar()
        rejected = conn.execute(text(
            "select count(*) from discovery_candidates where status = 'rejected'"
        )).scalar()
        nearby = conn.execute(text(
            "select count(*) from events where deleted_at is null "
            "and coalesce(jsonb_array_length(nearby_places), 0) > 0"
        )).scalar()
        sources = conn.execute(text("select count(*) from discovery_sources")).scalar()
        venues = conn.execute(text(
            "select count(distinct e.id) from events e join race_categories rc "
            "on rc.event_id = e.id where e.deleted_at is null "
            "and (rc.start_venue is not null or rc.finish_venue is not null)"
        )).scalar()

    print(f"已发布 {len(published)} / 待审草稿 {pending} / 已退回 {rejected}")
    print(f"有周边资料 {nearby} 场 / 有项目起终点 {venues} 场 / 登记来源 {sources} 个")
    by_city: dict[str, int] = {}
    for city, _name, _date in published:
        by_city[city] = by_city.get(city, 0) + 1
    empty = [city for city in CITIES if city not in by_city]
    print("覆盖地市", len(by_city), "/ 21；无记录：", "、".join(empty) or "无")
    print("明细：", "，".join(f"{city}{count}" for city, count in sorted(by_city.items())))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
