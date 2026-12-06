"""检查设备上拉回来的 runtrace.db：版本、表、数据量、以及 V2 备份的差异。"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

ROOT = Path("D:/RunTrace/.logs/android/db")


def describe(path: Path) -> None:
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    tables = [r[0] for r in conn.execute("select name from sqlite_master where type='table' order by name")]
    print(f"--- {path.name} (user_version={version}, {len(tables)} tables) ---")
    print("  tables:", ", ".join(tables))
    for table in ("events", "race_categories", "records", "app_settings", "photos"):
        if table in tables:
            count = conn.execute(f"select count(*) from {table}").fetchone()[0]
            print(f"  {table}: {count}")
    if "events" in tables:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(events)")]
        print("  events columns:", ", ".join(cols))
        rows = conn.execute(
            "select id, name, city, start_date, server_id from events where deleted_at is null order by start_date"
        ).fetchall()
        print(f"  未删除赛事 {len(rows)} 条：")
        for row in rows:
            print(f"    {row[3]} {row[2]} {row[1]}  local_id={row[0]} server_id={row[4]}")
    if "race_categories" in tables:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(race_categories)")]
        print("  race_categories columns:", ", ".join(cols))
    conn.close()


def main() -> int:
    current = ROOT / "runtrace.db"
    describe(current)
    for name in ("runtrace-v2-20261126T031107188Z.db", "runtrace-v1-20261117T130653993Z.db"):
        path = ROOT / "backup" / name
        if path.exists():
            describe(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
