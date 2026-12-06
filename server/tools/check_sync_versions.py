"""打印服务端赛事的 sync_version，用于判断增量同步为何漏行。"""

from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

MISSING = {
    "8c84f0aa-5fd7-4e7a-b404-9fdd0d0c1b74",
    "2e3f568d-469d-4562-aa2d-a278fe6d8b4f",
    "a3de6239-75f9-4279-8f4a-67bc755c0494",
    "43f71b8c-c2ce-4e86-b7c2-6b7bf685144c",
    "85349119-f26b-493f-9028-5dbe2cb279f5",
    "41115b9b-0836-43ca-8930-2df2180d150b",
}


def main() -> int:
    with get_engine().connect() as conn:
        rows = list(
            conn.execute(
                text(
                    "select id::text, name, sync_version, created_at, updated_at "
                    "from events where deleted_at is null order by sync_version"
                )
            )
        )
    for event_id, name, version, created, updated in rows:
        mark = "MISSING" if event_id in MISSING else "      "
        print(f"{mark} v={version:<4} {created:%Y-%m-%d %H:%M} {name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
