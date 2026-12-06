"""列出有周边资料、以及带项目起终点的赛事，供 Android 验收挑样本用。"""

from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402


SQL = """
select name, city, start_date,
       coalesce(jsonb_array_length(nearby_places), 0) as nearby
from events
where deleted_at is null
order by coalesce(jsonb_array_length(nearby_places), 0) desc, start_date
"""


def main() -> int:
    with get_engine().connect() as conn:
        rows = list(conn.execute(text(SQL)))
    for name, city, start_date, nearby in rows:
        if nearby:
            print(f"nearby={nearby}  {start_date}  {city}  {name}")
    print("---")
    for name, city, start_date, nearby in rows[:6]:
        print(f"nearby={nearby}  {start_date}  {city}  {name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
