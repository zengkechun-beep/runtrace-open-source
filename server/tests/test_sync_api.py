"""增量同步接口：全量、增量、分页不重不漏、删除通知。"""

from __future__ import annotations

from tests.conftest import event_payload


def _create(client, admin_headers, **overrides):
    response = client.post("/api/v1/events", json=event_payload(**overrides), headers=admin_headers)
    assert response.status_code == 201, response.text
    return response.json()


def _sync(client, **params):
    response = client.get("/api/v1/sync/events", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_first_sync_returns_everything(client, admin_headers):
    _create(client, admin_headers, name="2026 广州马拉松")
    _create(client, admin_headers, name="2026 深圳半程马拉松", city="深圳")

    body = _sync(client, updated_since=0, page_size=50)
    assert body["returned"] == 2
    assert body["has_more"] is False
    names = {item["event"]["name"] for item in body["items"]}
    assert names == {"2026 广州马拉松", "2026 深圳半程马拉松"}
    assert all(item["deleted"] is False for item in body["items"])
    assert all(item["categories"] for item in body["items"])
    assert body["cursor"]


def test_incremental_sync_only_returns_changed(client, admin_headers):
    first = _create(client, admin_headers, name="2026 广州马拉松")
    _create(client, admin_headers, name="2026 深圳半程马拉松", city="深圳")

    initial = _sync(client, updated_since=0, page_size=50)
    cursor_version = initial["next_updated_since"]
    assert cursor_version > 0

    # 修改其中一场：sync_version 必须前进，且只有它出现在增量结果里
    updated = client.put(
        f"/api/v1/events/{first['id']}",
        json={"venue": "天河体育中心（南门）"},
        headers=admin_headers,
    )
    assert updated.status_code == 200

    delta = _sync(client, updated_since=cursor_version, page_size=50)
    assert delta["returned"] == 1
    assert delta["items"][0]["event"]["id"] == first["id"]
    assert delta["items"][0]["event"]["venue"] == "天河体育中心（南门）"


def test_category_change_bumps_event_version(client, admin_headers):
    created = _create(client, admin_headers, name="2026 广州马拉松")
    initial = _sync(client, updated_since=0, page_size=50)
    cursor_version = initial["next_updated_since"]

    added = client.post(
        f"/api/v1/events/{created['id']}/categories",
        json={"name": "健康跑", "distance_km": 5, "registration_fee": 50},
        headers=admin_headers,
    )
    assert added.status_code == 201

    delta = _sync(client, updated_since=cursor_version, page_size=50)
    assert delta["returned"] == 1
    names = [item["name"] for item in delta["items"][0]["categories"]]
    assert "健康跑" in names


def test_delete_is_reported_to_app(client, admin_headers):
    created = _create(client, admin_headers, name="2026 广州马拉松")
    initial = _sync(client, updated_since=0, page_size=50)
    cursor_version = initial["next_updated_since"]

    client.delete(f"/api/v1/events/{created['id']}", headers=admin_headers)

    delta = _sync(client, updated_since=cursor_version, page_size=50)
    assert delta["returned"] == 1
    item = delta["items"][0]
    assert item["event"]["id"] == created["id"]
    assert item["deleted"] is True
    assert item["event"]["deleted_at"] is not None


def test_pagination_covers_every_event_exactly_once(client, admin_headers):
    created_ids = set()
    for index in range(5):
        body = _create(client, admin_headers, name=f"2026 测试赛事 {index}")
        created_ids.add(body["id"])

    seen: list[str] = []
    updated_since = 0
    updated_after_id = None
    pages = 0
    while True:
        params = {"updated_since": updated_since, "page_size": 2}
        if updated_after_id:
            params["updated_after_id"] = updated_after_id
        page = _sync(client, **params)
        pages += 1
        seen.extend(item["event"]["id"] for item in page["items"])
        if not page["has_more"]:
            break
        updated_since = page["next_updated_since"]
        updated_after_id = page["next_updated_after_id"]
        assert pages < 10, "分页没有收敛"

    assert pages >= 3
    assert len(seen) == len(set(seen)) == 5
    assert set(seen) == created_ids


def test_page_size_limit_guard(client, admin_headers):
    _create(client, admin_headers)
    response = client.get("/api/v1/sync/events", params={"page_size": 9999})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_FAILED"


def test_repeated_sync_is_stable(client, admin_headers):
    _create(client, admin_headers, name="2026 广州马拉松")
    first = _sync(client, updated_since=0, page_size=50)
    second = _sync(client, updated_since=0, page_size=50)
    assert [item["event"]["id"] for item in first["items"]] == [
        item["event"]["id"] for item in second["items"]
    ]
    assert first["next_updated_since"] == second["next_updated_since"]
