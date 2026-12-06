"""打印指定赛事的关键字段与 id（给 Android 深链验收用）。"""

from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402


def main() -> int:
    kw = sys.argv[1] if len(sys.argv) > 1 else "深圳马拉松"
    with get_engine().connect() as conn:
        rows = list(
            conn.execute(
                text(
                    """
                    select id, name, city, start_date, event_status, organizer,
                           coalesce(jsonb_array_length(nearby_places), 0)
                    from events
                    where deleted_at is null and name like :kw
                    order by start_date
                    """
                ),
                {"kw": f"%{kw}%"},
            )
        )
    for row in rows:
        print(f"{row[0]}|{row[3]}|{row[2]}|{row[1]}|status={row[4]}|nearby={row[6]}|org={row[5]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
