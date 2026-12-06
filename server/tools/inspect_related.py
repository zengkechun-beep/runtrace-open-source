"""查库里与女子半马 / 容桂 / 汕尾 / 潮州相关的记录。"""

from __future__ import annotations

import sys
from pathlib import Path

from sqlalchemy import select

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.models.discovery import DiscoveryCandidate
from app.models.event import Event

KEYWORDS = ("女子半程", "容桂", "汕尾", "潮州", "饶平", "黄埔", "开平")


def main() -> int:
    with session_scope() as session:
        events = session.execute(select(Event).where(Event.deleted_at.is_(None))).scalars().all()
        print(f"赛事 {len(events)} 场：")
        for event in sorted(events, key=lambda item: item.start_date):
            flag = "".join(word for word in KEYWORDS if word in (event.name or ""))
            mark = f"  <== {flag}" if flag else ""
            print(f"  {event.start_date}  {event.city:<4}  {event.name}{mark}")
        print()
        drafts = session.execute(select(DiscoveryCandidate)).scalars().all()
        print(f"候選 {len(drafts)} 条：")
        for draft in drafts:
            print(f"  {draft.status:<10} {draft.start_date}  {draft.city:<4}  {draft.name}  proposal={'有' if draft.proposal else '无'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
