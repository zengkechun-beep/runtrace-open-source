"""清理电脑端验收时临时创建的赛事（服务端只做软删除，余下数据需手工清掉）。

只删名字以「验收临时赛事」开头的赛事，以及它们的项目；不会碰其它赛事。

用法（在仓库根目录）：
    server\\.venv\\Scripts\\python.exe server\\tools\\purge_acceptance_events.py
    server\\.venv\\Scripts\\python.exe server\\tools\\purge_acceptance_events.py --dry-run
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

PREFIX = "验收临时赛事"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    engine = get_engine()
    with engine.begin() as connection:
        rows = connection.execute(
            text("select id, name from events where name like :prefix order by start_date"),
            {"prefix": f"{PREFIX}%"},
        ).all()
        if not rows:
            print("没有需要清理的验收临时赛事。")
            return 0

        for row in rows:
            print(f"{'将删除' if args.dry_run else '删除'} {row.id} {row.name}")
        if args.dry_run:
            return 0

        ids = [str(row.id) for row in rows]
        connection.execute(
            text("delete from race_categories where event_id = any(:ids)"),
            {"ids": ids},
        )
        connection.execute(
            text("update discovery_candidates set published_event_id = null where published_event_id = any(:ids)"),
            {"ids": ids},
        )
        connection.execute(
            text("delete from events where id = any(:ids)"),
            {"ids": ids},
        )

    print(f"\n已清理 {len(rows)} 场验收临时赛事。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
