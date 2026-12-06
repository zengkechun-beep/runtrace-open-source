"""管理端 API 测试：鉴权、列表统计与筛选、详情（含软删项目）、核实动作。

全部使用真实 PostgreSQL（conftest 每轮重建 schema 并跑 Alembic）。
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

ADMIN_LIST = "/api/v1/admin/events"


def _create(client: TestClient, headers: dict[str, str], **overrides) -> dict:
    from tests.conftest import event_payload

    response = client.post(
        "/api/v1/events", json=event_payload(**overrides), headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_admin_endpoints_require_key(client: TestClient) -> None:
    created = _create(client, {"X-Admin-Key": "test-admin-key"})
    event_id = created["id"]

    assert client.get(ADMIN_LIST).status_code == 401
    assert client.get(f"{ADMIN_LIST}/{event_id}").status_code == 401
    assert client.get(f"{ADMIN_LIST}/{event_id}/categories").status_code == 401
    assert (
        client.post(
            f"{ADMIN_LIST}/{event_id}/verification",
            json={"verification_status": "official_confirmed"},
        ).status_code
        == 401
    )


def test_public_endpoints_stay_public(client: TestClient, admin_headers: dict[str, str]) -> None:
    _create(client, admin_headers)

    # 公开查询与同步不需要管理密钥（回归：加后台不影响 App）
    assert client.get("/api/v1/events").status_code == 200
    assert client.get("/api/v1/sync/events", params={"updated_since": 0}).status_code == 200


def test_admin_list_reports_category_statistics(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _create(client, admin_headers)

    response = client.get(ADMIN_LIST, headers=admin_headers)
    assert response.status_code == 200, response.text

    body = response.json()
    assert body["total"] == 1
    assert body["has_more"] is False
    item = body["items"][0]
    assert item["category_count"] == 2
    assert item["project_labels"] == ["全马", "半马"]
    assert item["verification_status"] == "official_confirmed"
    assert item["last_verified_at"] is not None


def test_admin_list_filters_by_keyword_and_city(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _create(client, admin_headers)
    _create(
        client,
        admin_headers,
        name="2026 深圳半程马拉松",
        city="深圳",
        start_date="2026-12-06",
        verification_status="pending",
    )

    by_keyword = client.get(
        ADMIN_LIST, params={"keyword": "深圳"}, headers=admin_headers
    ).json()
    assert by_keyword["total"] == 1
    assert by_keyword["items"][0]["city"] == "深圳"

    by_city = client.get(ADMIN_LIST, params={"city": "广州"}, headers=admin_headers).json()
    assert by_city["total"] == 1
    assert by_city["items"][0]["city"] == "广州"


def test_admin_list_filters_by_verification_status_alias(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _create(client, admin_headers, verification_status="pending")
    _create(
        client,
        admin_headers,
        name="2026 佛山半程马拉松",
        city="佛山",
        start_date="2026-11-29",
        verification_status="official_confirmed",
    )

    # 管理侧写法 pending_verification 与数据库值 pending 等价
    response = client.get(
        ADMIN_LIST,
        params={"verification_status": "pending_verification"},
        headers=admin_headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["total"] == 1
    assert response.json()["items"][0]["city"] == "广州"


def test_admin_list_filters_by_source_and_date_range(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _create(client, admin_headers, source="official_website", start_date="2026-12-20")
    _create(
        client,
        admin_headers,
        name="2026 珠海十公里",
        city="珠海",
        start_date="2027-01-10",
        end_date="2027-01-10",
        source="manual",
    )

    by_source = client.get(
        ADMIN_LIST, params={"source": "manual"}, headers=admin_headers
    ).json()
    assert by_source["total"] == 1
    assert by_source["items"][0]["city"] == "珠海"

    by_date = client.get(
        ADMIN_LIST,
        params={"date_from": "2027-01-01", "date_to": "2027-12-31"},
        headers=admin_headers,
    ).json()
    assert by_date["total"] == 1
    assert by_date["items"][0]["city"] == "珠海"


def test_admin_list_pagination(client: TestClient, admin_headers: dict[str, str]) -> None:
    for index in range(3):
        _create(
            client,
            admin_headers,
            name=f"2026 测试赛事 {index}",
            start_date=f"2026-11-0{index + 1}",
            end_date=f"2026-11-0{index + 1}",
        )

    first = client.get(
        ADMIN_LIST, params={"page": 1, "page_size": 2}, headers=admin_headers
    ).json()
    assert first["total"] == 3
    assert len(first["items"]) == 2
    assert first["has_more"] is True

    second = client.get(
        ADMIN_LIST, params={"page": 2, "page_size": 2}, headers=admin_headers
    ).json()
    assert len(second["items"]) == 1
    assert second["has_more"] is False
    assert {item["id"] for item in first["items"]} & {
        item["id"] for item in second["items"]
    } == set()


def test_admin_list_can_include_deleted_events(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers)
    assert client.delete(
        f"/api/v1/events/{created['id']}", headers=admin_headers
    ).status_code == 200

    hidden = client.get(ADMIN_LIST, headers=admin_headers).json()
    assert hidden["total"] == 0

    included = client.get(
        ADMIN_LIST, params={"include_deleted": True}, headers=admin_headers
    ).json()
    assert included["total"] == 1
    assert included["items"][0]["deleted_at"] is not None
    # 软删除赛事后项目也一并停用，列表统计只看未删除项目
    assert included["items"][0]["category_count"] == 0


def test_admin_detail_includes_deleted_categories(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers)
    categories = created["categories"]
    assert len(categories) == 2

    deleted_id = categories[0]["id"]
    assert client.delete(
        f"/api/v1/categories/{deleted_id}", headers=admin_headers
    ).status_code == 200

    detail = client.get(f"{ADMIN_LIST}/{created['id']}", headers=admin_headers)
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert len(body["categories"]) == 1
    assert body["deleted_category_count"] == 1
    assert body["description"] is None

    all_categories = client.get(
        f"{ADMIN_LIST}/{created['id']}/categories", headers=admin_headers
    ).json()
    assert len(all_categories) == 2
    assert sum(1 for item in all_categories if item["deleted_at"]) == 1


def test_verification_endpoint_refreshes_last_verified_at(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers, verification_status="pending")
    assert created["last_verified_at"] is None

    first = client.post(
        f"{ADMIN_LIST}/{created['id']}/verification",
        json={"verification_status": "official_confirmed", "note": "已核对官网"},
        headers=admin_headers,
    )
    assert first.status_code == 200, first.text
    verified_at = first.json()["last_verified_at"]
    assert first.json()["verification_status"] == "official_confirmed"
    assert verified_at is not None

    # 状态未变也应刷新时间：这是“重新核实”动作
    second = client.post(
        f"{ADMIN_LIST}/{created['id']}/verification",
        json={"verification_status": "official_confirmed"},
        headers=admin_headers,
    ).json()
    assert datetime.fromisoformat(
        second["last_verified_at"].replace("Z", "+00:00")
    ) >= datetime.fromisoformat(verified_at.replace("Z", "+00:00"))

    # 改回待核实：核实时间清空
    third = client.post(
        f"{ADMIN_LIST}/{created['id']}/verification",
        json={"verification_status": "pending_verification"},
        headers=admin_headers,
    ).json()
    assert third["verification_status"] == "pending"
    assert third["last_verified_at"] is None


def test_verification_endpoint_rejects_unknown_status(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers)

    response = client.post(
        f"{ADMIN_LIST}/{created['id']}/verification",
        json={"verification_status": "whatever"},
        headers=admin_headers,
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_FAILED"


def test_verification_endpoint_rejects_blank_note(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers)

    response = client.post(
        f"{ADMIN_LIST}/{created['id']}/verification",
        json={"verification_status": "official_confirmed", "note": "   "},
        headers=admin_headers,
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_FAILED"


def test_verification_bumps_sync_version(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers, verification_status="pending")
    before = client.get(
        "/api/v1/sync/events", params={"updated_since": 0}
    ).json()["items"][0]["event"]["sync_version"]

    verified = client.post(
        f"{ADMIN_LIST}/{created['id']}/verification",
        json={"verification_status": "official_confirmed"},
        headers=admin_headers,
    ).json()

    assert verified["sync_version"] > before
    # 触发器保证 updated_at 变化后仍能被增量同步取到
    latest = client.get(
        "/api/v1/sync/events", params={"updated_since": before}
    ).json()["items"]
    assert len(latest) == 1
    assert latest[0]["event"]["verification_status"] == "official_confirmed"


def test_admin_list_unknown_event_detail_returns_404(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    response = client.get(
        f"{ADMIN_LIST}/11111111-1111-4111-8111-111111111111", headers=admin_headers
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"


def test_admin_list_rejects_wrong_key(client: TestClient) -> None:
    response = client.get(ADMIN_LIST, headers={"X-Admin-Key": "wrong-key"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHORIZED"


def _utc_now() -> datetime:
    return datetime.now(tz=timezone.utc)
