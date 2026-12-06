"""赛事管理元数据（第十阶段 0002 迁移）行为测试。

覆盖：
- 新增字段的写入与读取（description / registration_start / registration_end / source_name）；
- 报名时间区间校验；
- 核实状态别名 pending_verification → pending（不改数据库枚举）；
- last_verified_at 语义：只有人工核实动作才刷新，普通编辑不刷新；
- 同步接口能够返回新增字段（App 端按需忽略）。
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient


def _as_utc(value: str) -> datetime:
    """把接口返回的时间字符串统一换算成 UTC，避免受服务端会话时区影响。"""

    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _create(client: TestClient, headers: dict[str, str], **overrides) -> dict:
    from tests.conftest import event_payload

    response = client.post(
        "/api/v1/events",
        json=event_payload(**overrides),
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_create_event_with_management_fields(client: TestClient, admin_headers: dict[str, str]) -> None:
    body = _create(
        client,
        admin_headers,
        description="  广州马拉松，起点天河体育中心。  ",
        registration_start="2026-08-01T09:00:00+08:00",
        registration_end="2026-09-30T23:59:59+08:00",
        source_name="广州马拉松官方公众号",
    )

    assert body["description"] == "广州马拉松，起点天河体育中心。"
    assert body["source_name"] == "广州马拉松官方公众号"
    # 时区无关：按同一时刻比较（+08:00 09:00 == 01:00Z）
    assert _as_utc(body["registration_start"]) == datetime(2026, 8, 1, 1, 0, tzinfo=timezone.utc)
    assert _as_utc(body["registration_end"]) == datetime(2026, 9, 30, 15, 59, 59, tzinfo=timezone.utc)


def test_management_fields_are_optional(client: TestClient, admin_headers: dict[str, str]) -> None:
    body = _create(client, admin_headers, verification_status="pending")

    assert body["description"] is None
    assert body["source_name"] is None
    assert body["registration_start"] is None
    assert body["registration_end"] is None
    assert body["last_verified_at"] is None


def test_registration_window_must_be_ordered(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    from tests.conftest import event_payload

    payload = event_payload(
        registration_start="2026-09-30T00:00:00+08:00",
        registration_end="2026-08-01T00:00:00+08:00",
    )
    response = client.post("/api/v1/events", json=payload, headers=admin_headers)

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_FAILED"


def test_pending_verification_alias_is_normalized(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    body = _create(client, admin_headers, verification_status="pending_verification")

    # 数据库与 App 端仍使用 pending，别名只在 API 边界归一化
    assert body["verification_status"] == "pending"
    assert body["last_verified_at"] is None


def test_official_confirmed_sets_last_verified_at(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    body = _create(client, admin_headers, verification_status="official_confirmed")

    assert body["verification_status"] == "official_confirmed"
    assert body["last_verified_at"] is not None


def test_normal_edit_does_not_refresh_last_verified_at(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers, verification_status="official_confirmed")
    verified_at = created["last_verified_at"]
    assert verified_at is not None

    updated = client.put(
        f"/api/v1/events/{created['id']}",
        json={"name": "2026 广州马拉松（改期）", "description": "补充赛事简介"},
        headers=admin_headers,
    )
    assert updated.status_code == 200, updated.text

    body = updated.json()
    assert body["name"] == "2026 广州马拉松（改期）"
    assert body["description"] == "补充赛事简介"
    # 普通编辑不刷新核实时间
    assert body["last_verified_at"] == verified_at


def test_verification_status_change_refreshes_or_clears_last_verified_at(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _create(client, admin_headers, verification_status="pending")
    assert created["last_verified_at"] is None

    confirmed = client.put(
        f"/api/v1/events/{created['id']}",
        json={"verification_status": "official_confirmed"},
        headers=admin_headers,
    ).json()
    assert confirmed["verification_status"] == "official_confirmed"
    assert confirmed["last_verified_at"] is not None

    outdated = client.put(
        f"/api/v1/events/{created['id']}",
        json={"verification_status": "possibly_outdated"},
        headers=admin_headers,
    ).json()
    assert outdated["verification_status"] == "possibly_outdated"
    assert outdated["last_verified_at"] is not None

    # 被改回待核实时，核实时间应清空，避免展示过期的“已核实”时间
    pending = client.put(
        f"/api/v1/events/{created['id']}",
        json={"verification_status": "pending_verification"},
        headers=admin_headers,
    ).json()
    assert pending["verification_status"] == "pending"
    assert pending["last_verified_at"] is None


def test_sync_returns_management_fields(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _create(
        client,
        admin_headers,
        description="赛事简介",
        source_name="官方公告",
        registration_start="2026-08-01T00:00:00+08:00",
        registration_end="2026-09-01T00:00:00+08:00",
    )

    response = client.get("/api/v1/sync/events", params={"updated_since": 0})
    assert response.status_code == 200, response.text

    items = response.json()["items"]
    assert len(items) == 1
    event = items[0]["event"]
    assert event["description"] == "赛事简介"
    assert event["source_name"] == "官方公告"
    assert event["registration_start"] is not None
    assert "last_verified_at" in event
