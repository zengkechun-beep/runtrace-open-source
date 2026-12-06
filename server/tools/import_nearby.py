"""把子代理产出的周边 JSON 导入「周边资料待审核」区（不直接改已发布赛事）。

用法：
    python tools/import_nearby.py research/nearby-shantou-heyuan.json
    python tools/import_nearby.py research/nearby-*.json --dry-run
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import httpx

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from app.schemas.event import NearbyPlace  # noqa: E402

BASE = "http://127.0.0.1:8000/api/v1"


def admin_key() -> str:
    for line in (SERVER_DIR / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("ADMIN_API_KEY="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("server/.env 里没有 ADMIN_API_KEY")


def load_places(path: Path) -> list[dict]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    batches: list[dict] = []
    for event in payload.get("events", []):
        validated = [NearbyPlace.model_validate(place).model_dump() for place in event["places"]]
        batches.append({
            "event_id": event["event_id"],
            "event_name": event.get("event_name") or event["event_id"],
            "places": validated,
        })
    return batches


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="+")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    headers = {"X-Admin-Key": admin_key()}
    total = 0
    for raw in args.files:
        path = Path(raw)
        if not path.is_absolute():
            path = SERVER_DIR / path
        batches = load_places(path)
        for batch in batches:
            label = f"{batch['event_name']}（{len(batch['places'])} 条）"
            if args.dry_run:
                print(f"[dry-run] {label} 校验通过")
                for place in batch["places"]:
                    print(f"    {place['anchor']}/{place['kind']}: {place['name']} <- {place['source_url']}")
                continue
            response = httpx.put(
                f"{BASE}/admin/discovery/events/{batch['event_id']}/nearby-draft",
                headers=headers,
                json={"places": batch["places"]},
                timeout=30,
            )
            if response.status_code != 200:
                print(f"失败 {label}: {response.status_code} {response.text[:200]}")
                continue
            draft = response.json()
            print(f"已提交待审 {label} 草稿 {draft.get('id')}")
            total += len(batch["places"])
    if not args.dry_run:
        print(f"共提交 {total} 条周边资料，去后台 /admin/discovery 审核发布")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
