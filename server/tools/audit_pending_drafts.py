"""列出待审草稿的关键字段，确认哪些缺官网地址。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

SQL = """
select name, city, start_date, status, proposal, evidence
from discovery_candidates
where status in ('pending', 'rejected')
order by status, start_date
"""


def main() -> int:
    with get_engine().connect() as conn:
        rows = list(conn.execute(text(SQL)))
    for name, city, start_date, status, proposal, evidence in rows:
        proposal = proposal or {}
        evidence = evidence or []
        kinds = ",".join(sorted({item.get("kind", "?") for item in evidence}))
        official = proposal.get("official_url")
        print(json.dumps({
            "status": status,
            "date": str(start_date),
            "city": city,
            "name": name,
            "official_url": official,
            "evidence_kinds": kinds,
            "evidence_count": len(evidence),
        }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
