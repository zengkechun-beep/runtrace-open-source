"""按 id 删除一条赛事线索（候选），用于清理重复或口径错误的 AI 草稿。

用法：python tools/delete_candidate.py <candidate-id> [<candidate-id> ...]
"""

from __future__ import annotations

import sys
from pathlib import Path

from sqlalchemy import text

_SERVER_DIR = Path(__file__).resolve().parents[1]
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

from app.core.database import get_engine


def main() -> int:
    ids = [item for item in sys.argv[1:] if item.strip()]
    if not ids:
        print("用法：python tools/delete_candidate.py <candidate-id> [...]")
        return 2
    with get_engine().begin() as connection:
        for candidate_id in ids:
            result = connection.execute(
                text("delete from discovery_candidates where id = :id"),
                {"id": candidate_id},
            )
            print(f"{candidate_id}: deleted {result.rowcount}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
