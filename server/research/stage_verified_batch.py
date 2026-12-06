"""把已研究的 JSON 批次存入本机待审核区，绝不调用发布接口。

在 server/ 下执行：python research/stage_verified_batch.py
仅访问 127.0.0.1:8000；管理密钥从本地 .env 读取且不打印。
"""

from __future__ import annotations

import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8000/api/v1"


def main() -> None:
    key = next(line.split("=", 1)[1].strip().strip('"').strip("'")
               for line in (ROOT / ".env").read_text(encoding="utf-8-sig").splitlines()
               if line.startswith("ADMIN_API_KEY="))

    def request(path: str, body=None, method="GET"):
        payload = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = Request(BASE + path, data=payload, method=method, headers={
            "X-Admin-Key": key, "Content-Type": "application/json; charset=utf-8",
        })
        try:
            with urlopen(req, timeout=20) as response:
                return json.load(response)
        except HTTPError as error:
            raise RuntimeError(f"{method} {path}: {error.code} {error.read().decode('utf-8')}") from error

    batch = json.loads((ROOT / "research/guangdong-verified-batch.json").read_text(encoding="utf-8"))
    for lead in batch.get("leads", []):
        request("/admin/discovery/candidates", lead, "POST")
        print(f"lead only: {lead['name']}")
    staged = 0
    for item in batch["events"]:
        candidate = request("/admin/discovery/candidates", {
            "url": item.get("candidate_url", item["official_url"]), "source_name": item["source_name"],
            "name": item["name"], "city": item["city"], "start_date": item["start_date"],
            "description": item["summary"],
        }, "POST")
        if candidate["status"] != "pending":
            print(f"skip handled: {item['name']}")
            continue
        event = {k: v for k, v in item.items() if k not in ("source_name", "summary", "additional_evidence", "evidence_kind", "candidate_url")}
        event.update(province="广东", description=item["summary"], source="web_discovery")
        request(f"/admin/discovery/candidates/{candidate['id']}/review-draft", {
            "event": event,
            "evidence": [{"kind": item.get("evidence_kind", "government"), "url": item["official_url"], "summary": item["summary"]}]
                        + item.get("additional_evidence", []),
        }, "PUT")
        staged += 1
        print(f"pending: {item['name']}")

    for update in batch["nearby_updates"]:
        def canonical(places):
            return [{k: v for k, v in place.items() if v is not None} for place in places]

        published = request(f"/events/{update['event_id']}")
        if canonical(published.get("nearby_places", [])) == canonical(update["places"]):
            print(f"skip published nearby: {update['event_name']}")
            continue
        request(f"/admin/discovery/events/{update['event_id']}/nearby-draft", {
            "places": update["places"],
        }, "PUT")
        print(f"pending nearby: {update['event_name']} ({len(update['places'])})")
    print(f"staged={staged}; no publish requests were made")


if __name__ == "__main__":
    main()
