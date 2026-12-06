"""数据快照接口：完整性、版本号、墓碑与 sha256 校验。"""

from __future__ import annotations

import hashlib
import json

from tests.conftest import event_payload


def _create(client, admin_headers, **overrides):
    response = client.post("/api/v1/events", json=event_payload(**overrides), headers=admin_headers)
    assert response.status_code == 201, response.text
    return response.json()


def _snapshot(client):
    response = client.get("/api/v1/snapshot")
    assert response.status_code == 200, response.text
    return response.json()


def test_snapshot_contains_every_event_with_categories(client, admin_headers):
    _create(client, admin_headers, name="2026 广州马拉松")
    _create(client, admin_headers, name="2026 深圳半程马拉松", city="深圳")

    body = _snapshot(client)
    assert body["total"] == 2
    assert len(body["items"]) == body["total"]
    names = {item["event"]["name"] for item in body["items"]}
    assert names == {"2026 广州马拉松", "2026 深圳半程马拉松"}
    assert all(item["categories"] for item in body["items"])
    assert all(item["deleted"] is False for item in body["items"])
    assert body["version"] > 0


def test_snapshot_includes_tombstone_for_deleted_event(client, admin_headers):
    created = _create(client, admin_headers, name="2026 广州马拉松")
    _create(client, admin_headers, name="2026 深圳半程马拉松", city="深圳")
    client.delete(f"/api/v1/events/{created['id']}", headers=admin_headers)

    body = _snapshot(client)
    deleted = [item for item in body["items"] if item["event"]["id"] == created["id"]]
    assert len(deleted) == 1
    assert deleted[0]["deleted"] is True
    assert body["total"] == 2


def test_snapshot_version_equals_max_sync_version(client, admin_headers):
    _create(client, admin_headers, name="2026 广州马拉松")
    _create(client, admin_headers, name="2026 深圳半程马拉松", city="深圳")

    sync_body = client.get("/api/v1/sync/events", params={"page_size": 50}).json()
    body = _snapshot(client)
    assert body["version"] == sync_body["next_updated_since"]


def test_snapshot_sha256_matches_canonical_items(client, admin_headers):
    _create(client, admin_headers, name="2026 广州马拉松")

    body = _snapshot(client)
    canonical = json.dumps(
        body["items"], ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )
    assert body["sha256"] == hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def test_snapshot_sha256_is_stable_for_same_data(client, admin_headers):
    _create(client, admin_headers, name="2026 广州马拉松")

    first = _snapshot(client)
    second = _snapshot(client)
    assert first["sha256"] == second["sha256"]
    assert first["total"] == second["total"]
