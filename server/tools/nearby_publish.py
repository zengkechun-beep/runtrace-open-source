"""审核通过并发布「起终点周边」草稿（把草稿内容写进赛事的 nearby_places）。

这是后台「发现 → 周边资料待审核 → 发布」的命令行等价物：我在逐条核对来源链接之后用它批量发布，
避免一一点鼠标。默认只发布指定城市/赛事的草稿；不加筛选时必须显式 --all。

用法（在 server 目录下）：

    python tools/nearby_publish.py --list
    python tools/nearby_publish.py --city 深圳 --dry-run
    python tools/nearby_publish.py --all
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# 允许直接 `python tools/nearby_publish.py` 运行
_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from sqlalchemy import select

from app.core.database import session_scope
from app.models.discovery import NearbyReviewDraft
from app.models.event import Event
from app.services.discovery_service import DiscoveryService


def _pending(session):
    rows = session.execute(
        select(NearbyReviewDraft, Event)
        .join(Event, Event.id == NearbyReviewDraft.event_id)
        .where(NearbyReviewDraft.status == "pending", Event.deleted_at.is_(None))
        .order_by(Event.start_date.asc())
    ).all()
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--list", action="store_true", help="只列出待审草稿")
    parser.add_argument("--city", help="只发布该城市（如 深圳）")
    parser.add_argument("--event-id", action="append", default=[], help="只发布该赛事（可重复）")
    parser.add_argument("--all", action="store_true", help="发布全部待审草稿")
    parser.add_argument("--dry-run", action="store_true", help="只显示将要发布什么")
    args = parser.parse_args()

    with session_scope() as session:
        rows = _pending(session)
        if not rows:
            print("没有待审草稿。")
            return 0

        targets: list[tuple[NearbyReviewDraft, Event]] = []
        for draft, event in rows:
            if args.city and event.city != args.city:
                continue
            if args.event_id and str(event.id) not in args.event_id:
                continue
            targets.append((draft, event))

        if args.city is None and not args.event_id and not args.all:
            for draft, event in rows:
                kinds = sorted({p.get("kind", "") for p in (draft.places or [])})
                print(f"{event.city} · {event.name} · {len(draft.places or [])} 条 · {'/'.join(kinds)}")
            print(f"\n共 {len(rows)} 份待审；用 --city / --event-id / --all 指定要发布的。")
            return 0

        if not targets:
            print("没有匹配的待审草稿。")
            return 0

        service = DiscoveryService(session)
        published = 0
        for draft, event in targets:
            label = f"{event.city} · {event.name} · {len(draft.places or [])} 条"
            if args.dry_run:
                print(f"would publish  {label}")
                continue
            service.review_nearby(draft.id, confirmed=True)
            published += 1
            print(f"published      {label}")

        print(f"\n完成：发布 {published} 场" + ("（dry-run 未写库）" if args.dry_run else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
