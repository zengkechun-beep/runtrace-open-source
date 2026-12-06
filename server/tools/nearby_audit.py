"""周边资料盘点：每场比赛有几条周边、缺多少，用来排 P9 的补录顺序。

用法（在 server 目录下）：
    python tools/nearby_audit.py
    python tools/nearby_audit.py --only-empty
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from sqlalchemy import select

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.models.discovery import NearbyReviewDraft
from app.models.event import Event

KIND_LABELS = {"hotel": "住", "food": "吃", "transport": "交通", "sightseeing": "逛"}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only-empty", action="store_true", help="只列还没有周边资料的赛事")
    args = parser.parse_args()

    with session_scope() as session:
        events = session.execute(
            select(Event).where(Event.deleted_at.is_(None)).order_by(Event.start_date, Event.name)
        ).scalars().all()
        pending = session.execute(
            select(NearbyReviewDraft.event_id).where(NearbyReviewDraft.status == "pending")
        ).scalars().all()

    pending_counts: dict[str, int] = {}
    for event_id in pending:
        key = str(event_id)
        pending_counts[key] = pending_counts.get(key, 0) + 1

    total = filled = 0
    rows = []
    for event in events:
        places = event.nearby_places or []
        kinds = sorted({KIND_LABELS.get(place.get("kind"), place.get("kind")) for place in places})
        total += len(places)
        if places:
            filled += 1
        if args.only_empty and places:
            continue
        rows.append(
            (
                event.start_date.isoformat() if event.start_date else "—",
                event.name,
                len(places),
                "".join(kinds),
                pending_counts.get(str(event.id), 0),
            )
        )

    print(f"{'日期':<12}{'赛事':<34}{'周边':>4}  {'类型':<8}{'待审草稿':>6}")
    for day, name, count, kind_text, drafts in rows:
        print(f"{day:<12}{name[:32]:<34}{count:>4}  {kind_text:<8}{drafts:>6}")

    print(
        f"\n赛事 {len(events)} 场，有周边 {filled} 场 / 空白 {len(events) - filled} 场，"
        f"共 {total} 条；目标：每场 ≥4 条。"
    )


if __name__ == "__main__":
    main()
