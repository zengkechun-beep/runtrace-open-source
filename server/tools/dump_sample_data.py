"""打印带周边资料的赛事与项目起终点样本（写文件，避免控制台编码问题）。"""

from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))
OUT = SERVER_DIR / "research" / "nearby-samples.txt"

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402


def main() -> int:
    lines: list[str] = []
    with get_engine().connect() as conn:
        rows = list(
            conn.execute(
                text(
                    """
                    select name, city, start_date,
                           coalesce(jsonb_array_length(nearby_places), 0) as nearby
                    from events
                    where deleted_at is null
                    order by start_date
                    """
                )
            )
        )
        lines.append("=== 全部赛事（按日期） ===")
        for name, city, start_date, nearby in rows:
            mark = f"  [周边{nearby}]" if nearby else ""
            lines.append(f"{start_date}  {city:4s}  {name}{mark}")
        lines.append("")
        lines.append("=== 周边明细 ===")
        for name, city, start_date, nearby in rows:
            if not nearby:
                continue
            places = conn.execute(
                text("select nearby_places from events where name = :n and start_date = :d"),
                {"n": name, "d": start_date},
            ).scalar_one()
            lines.append(f"{start_date} {city} {name}")
            for p in places:
                lines.append(
                    f"  - {p.get('kind')}/{p.get('anchor')} {p.get('name')} "
                    f"distance={p.get('distance_m')} src={p.get('source_url')}"
                )
        lines.append("")
        lines.append("=== 项目起终点 ===")
        cats = list(
            conn.execute(
                text(
                    """
                    select e.name, rc.name, rc.start_venue, rc.finish_venue
                    from race_categories rc join events e on e.id = rc.event_id
                    where e.deleted_at is null and rc.start_venue is not null
                    order by e.start_date
                    """
                )
            )
        )
        for name, cat, start, finish in cats:
            lines.append(f"{name} / {cat}: {start} -> {finish}")
    OUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"written {OUT} ({len(lines)} lines)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
