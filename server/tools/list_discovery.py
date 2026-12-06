"""打印待审区现状（调试用）。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app.core.database import session_scope  # noqa: E402
from app.models.discovery import DiscoveryCandidate  # noqa: E402


def main() -> None:
    with session_scope() as session:
        rows = session.scalars(
            select(DiscoveryCandidate).order_by(
                DiscoveryCandidate.status, DiscoveryCandidate.city, DiscoveryCandidate.name
            )
        ).all()
        print(f"{'status':10} {'kind':6} {'city':6} name | date")
        for row in rows:
            kind = "draft" if row.proposal else "lead"
            note = (row.review_note or "").replace("\n", " ")[:40]
            print(f"{row.status:10} {kind:6} {row.city or '-':6} {row.name} | {row.start_date} | {note}")


if __name__ == "__main__":
    main()
