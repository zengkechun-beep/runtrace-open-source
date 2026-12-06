"""挑出「有项目起终点、但没有周边资料」的赛事，作为下一步周边研究的目标。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

SQL = """
select e.id, e.name, e.city, e.start_date, e.venue,
       coalesce(jsonb_array_length(e.nearby_places), 0) as nearby,
       json_agg(json_build_object(
           'name', rc.name, 'start', rc.start_venue, 'finish', rc.finish_venue
       ) order by rc.distance_km desc) as categories
from events e
join race_categories rc on rc.event_id = e.id
where e.deleted_at is null
group by e.id
having coalesce(jsonb_array_length(e.nearby_places), 0) = 0
   and bool_or(rc.start_venue is not null or rc.finish_venue is not null)
order by e.start_date
"""


def main() -> int:
    with get_engine().connect() as conn:
        rows = conn.execute(text(SQL)).all()
    for event_id, name, city, start_date, venue, nearby, categories in rows:
        print(json.dumps({
            "id": str(event_id),
            "name": name,
            "city": city,
            "start_date": str(start_date),
            "venue": venue,
            "nearby": nearby,
            "categories": categories,
        }, ensure_ascii=False))
    print(f"# {len(rows)} 场可做周边", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
