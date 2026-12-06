"""清理验收用的临时赛事与线索。"""

from __future__ import annotations

import sys
from pathlib import Path

import httpx
from sqlalchemy import text

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from app.core.database import get_engine  # noqa: E402

BASE = "http://127.0.0.1:8000/api/v1"
EVENT_ID = "a46ff470-86c7-4f3d-ad98-bc5c1682486b"
PREFIX = "临时验收赛事"


def admin_key() -> str:
    for line in (SERVER_DIR / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("ADMIN_API_KEY="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("no admin key")


def main() -> int:
    headers = {"X-Admin-Key": admin_key()}
    with httpx.Client(timeout=30) as client:
        response = client.delete(f"{BASE}/events/{EVENT_ID}", headers=headers)
        print("delete event:", response.status_code, response.text[:120])
    with get_engine().begin() as conn:
        rows = list(conn.execute(
            text("select id, name from discovery_candidates where name like :p"),
            {"p": f"{PREFIX}%"},
        ))
        for row in rows:
            conn.execute(
                text("delete from discovery_candidates where id = :id"), {"id": row[0]}
            )
            print("deleted candidate:", row[1])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
