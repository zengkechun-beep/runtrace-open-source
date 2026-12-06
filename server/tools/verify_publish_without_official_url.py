"""用临时线索验证「没有官网地址也能发布」：发布后立刻清理。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx

SERVER_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_DIR))

from app.core.config import get_settings  # noqa: E402

BASE = "http://127.0.0.1:8000/api/v1"
NAME = "临时验收赛事-无官网页"


def _admin_key() -> str:
    env_path = SERVER_DIR / ".env"
    for line in env_path.read_text(encoding="utf-8").splitlines():
        if line.strip().startswith("ADMIN_API_KEY="):
            return line.split("=", 1)[1].strip()
    return get_settings().admin_api_key


def main() -> int:
    key = _admin_key()
    headers = {"X-Admin-Key": key}
    with httpx.Client(timeout=30) as client:
        created = client.post(f"{BASE}/admin/discovery/candidates", headers=headers, json={
            "url": "https://example.org/notice/tmp-noofficial",
            "source_name": "验收临时来源",
            "name": NAME,
            "city": "佛山",
            "start_date": "2027-04-11",
        })
        created.raise_for_status()
        candidate_id = created.json()["id"]
        draft = {
            "event": {
                "name": NAME,
                "province": "广东",
                "city": "佛山",
                "start_date": "2027-04-11",
                "event_status": "upcoming",
                "source": "official_notice",
                "categories": [{"name": "半程马拉松", "distance_km": 21.0975}],
            },
            "evidence": [{
                "url": "https://example.org/notice/tmp-noofficial",
                "kind": "government",
                "summary": "验收用公告，确认日期与项目",
            }],
        }
        prepared = client.put(
            f"{BASE}/admin/discovery/candidates/{candidate_id}/review-draft",
            headers=headers, json=draft,
        )
        print("prepare:", prepared.status_code)
        if prepared.status_code != 200:
            print(prepared.text[:400])
            return 1
        published = client.post(
            f"{BASE}/admin/discovery/candidates/{candidate_id}/publish-reviewed",
            headers=headers, json={"confirmed": True},
        )
        print("publish:", published.status_code)
        if published.status_code != 200:
            print(published.text[:400])
            return 1
        body = published.json()
        print(json.dumps({
            "status": body["status"],
            "review_note": body["review_note"],
            "published_event_id": body["published_event_id"],
        }, ensure_ascii=False))
        event_id = body["published_event_id"]
        deleted = client.delete(f"{BASE}/admin/events/{event_id}", headers=headers)
        print("cleanup event:", deleted.status_code)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
