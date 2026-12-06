"""列出周边资料待审草稿（读接口，不改数据）。"""

from __future__ import annotations

import sys
from pathlib import Path

import httpx

SERVER_DIR = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8000/api/v1"


def admin_key() -> str:
    for line in (SERVER_DIR / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("ADMIN_API_KEY="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("no ADMIN_API_KEY")


def main() -> int:
    response = httpx.get(
        f"{BASE}/admin/discovery/nearby-drafts",
        headers={"X-Admin-Key": admin_key()},
        timeout=20,
    )
    response.raise_for_status()
    rows = response.json()
    for row in rows:
        name = row.get("event_name") or row.get("event_id")
        places = row.get("places") or []
        print(f"{row.get('status'):9s} {len(places):2d} 条  {name}  {row.get('id')}")
        for place in places:
            print(f"      {place.get('anchor')}/{place.get('kind')}: {place.get('name')}")
    print(f"\n共 {len(rows)} 份周边草稿")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
