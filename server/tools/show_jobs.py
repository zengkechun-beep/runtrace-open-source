"""查看最近的研究任务（调试用）。

用法：python tools/show_jobs.py [数量]
"""

import json
import pathlib
import sys

SERVER_DIR = pathlib.Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402


def main() -> None:
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 5
    engine = get_engine()
    with engine.connect() as connection:
        rows = connection.execute(
            text(
                "select id, kind, target, city, year, status, attempts, tokens, error,"
                " page_urls, gaps, result, created_at from research_jobs"
                " order by created_at desc limit :limit"
            ),
            {"limit": limit},
        ).mappings().all()
    for row in rows:
        print("=" * 70)
        print(f"{row['created_at']}  {row['status']:<9} {row['kind']:<4} {row['target']}")
        print(f"  city={row['city']} year={row['year']} attempts={row['attempts']} tokens={row['tokens']}")
        if row["error"]:
            print(f"  error: {row['error']}")
        if row["gaps"]:
            print(f"  gaps: {json.dumps(row['gaps'], ensure_ascii=False)}")
        if row["page_urls"]:
            print("  pages:")
            for url in row["page_urls"]:
                print(f"    - {url}")
        if row["result"]:
            print("  result: " + json.dumps(row["result"], ensure_ascii=False)[:1200])


if __name__ == "__main__":
    main()
