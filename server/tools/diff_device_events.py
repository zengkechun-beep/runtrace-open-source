"""对比设备库与服务库的赛事差异：优先按 server_id 对齐，名称/日期只用于展示。"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from sqlalchemy import text  # noqa: E402

from app.core.database import get_engine  # noqa: E402

DB = Path("D:/RunTrace/.logs/android/db/runtrace2.db")


def main() -> int:
    conn = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    print("user_version:", conn.execute("pragma user_version").fetchone()[0])
    print("sync settings:", list(conn.execute("select key, value from app_settings where key like 'sync%'")))
    print("local tables:", [r[0] for r in conn.execute("select name from sqlite_master where type='table' order by name")])

    local_rows = list(
        conn.execute(
            "select id, server_id, name, city, start_date, deleted_at, is_custom from events"
        )
    )
    live = [r for r in local_rows if r[5] is None]
    print(f"local events: {len(local_rows)} total, {len(live)} live")
    local_server_ids = {r[1] for r in live if r[1]}
    print(f"local live with server_id: {len(local_server_ids)}")
    local_only = [r for r in live if not r[1] or (r[6] and not r[1])]
    print(f"local live without server_id (自建/未同步): {len(local_only)}")
    for _, server_id, name, city, start_date, _, is_custom in local_only:
        print(f"  自建 {start_date} {city} {name} is_custom={is_custom}")

    with get_engine().connect() as sconn:
        server_rows = list(
            sconn.execute(
                text(
                    "select id, name, city, start_date, deleted_at "
                    "from events order by start_date"
                )
            )
        )
    server_live = [r for r in server_rows if r[4] is None]
    print(f"server events: {len(server_rows)} total, {len(server_live)} live")
    missing = [r for r in server_live if str(r[0]) not in local_server_ids]
    print(f"本地缺服务端赛事: {len(missing)}")
    for event_id, name, city, start_date, _ in missing:
        print(f"  缺 {start_date} {city} {name} server_id={event_id}")

    server_ids = {str(r[0]) for r in server_rows}
    stale = [r for r in live if r[1] and str(r[1]) not in server_ids]
    print(f"本地存有但服务端已无此 id: {len(stale)}")
    for _, server_id, name, city, start_date, _, _ in stale:
        print(f"  孤立 {start_date} {city} {name} server_id={server_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
