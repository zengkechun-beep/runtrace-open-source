"""打印最新草稿的完整 proposal + evidence，用于人工核对质量。

用法：python tools/show_draft.py [名称关键字]
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from sqlalchemy import select

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import session_scope
from app.models.discovery import DiscoveryCandidate


def main() -> int:
    keyword = sys.argv[1] if len(sys.argv) > 1 else ""
    with session_scope() as session:
        rows = session.execute(
            select(DiscoveryCandidate).order_by(DiscoveryCandidate.created_at.desc()).limit(30)
        ).scalars().all()
        for row in rows:
            name = row.name or row.url or ""
            if keyword and keyword not in name:
                continue
            print("=" * 70)
            print(f"{row.name}  status={row.status}  url={row.url}")
            print("proposal:")
            print(json.dumps(row.proposal, ensure_ascii=False, indent=2))
            print("evidence:")
            for item in row.evidence or []:
                print("  -", item.get("kind"), item.get("url"))
                print("    ", item.get("summary"))
            print("review_note:", row.review_note)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
