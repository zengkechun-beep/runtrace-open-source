"""Excel 导入端到端测试：模板、预检查规则、重复检测、token 安全、事务导入。

全部使用真实 PostgreSQL 与真实 xlsx 文件（openpyxl 生成），不做 Mock。
"""

from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.services.import_service import (
    CATEGORY_COLUMNS,
    EVENT_COLUMNS,
    SHEET_CATEGORIES,
    SHEET_EVENTS,
    _PENDING,
)

XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.fixture(autouse=True)
def _clear_pending() -> None:
    _PENDING.clear()


def event_row(**overrides) -> list:
    values = {
        "event_name": "2026 广州马拉松",
        "province": "广东",
        "city": "广州",
        "event_date": "2026-12-20",
        "registration_start": "2026-08-01 10:00",
        "registration_end": "2026-09-30 18:00",
        "venue": "天河体育中心",
        "description": "沿珠江两岸的城市马拉松",
        "website_url": "https://example.com/gz",
        "registration_url": "https://example.com/gz-reg",
        "cover_image_url": "",
        "source_type": "official_website",
        "source_name": "广州马拉松官网",
        "source_url": "https://example.com/gz",
        "verification_status": "pending",
    }
    values.update(overrides)
    return [values[header] for header, _f, _r, _d in EVENT_COLUMNS]


def category_row(**overrides) -> list:
    values = {
        "event_name": "2026 广州马拉松",
        "category_name": "全程马拉松",
        "distance_km": 42.195,
        "registration_fee": 200,
        "quota": 30000,
        "registration_start": "2026-08-01 10:00",
        "registration_end": "2026-09-30 18:00",
        "route_info": "沿珠江折返",
    }
    values.update(overrides)
    return [values[header] for header, _f, _r, _d in CATEGORY_COLUMNS]


def make_workbook(events: list[list], categories: list[list]) -> bytes:
    workbook = Workbook()
    events_sheet = workbook.active
    events_sheet.title = SHEET_EVENTS
    events_sheet.append([header for header, _f, _r, _d in EVENT_COLUMNS])
    for row in events:
        events_sheet.append(row)

    category_sheet = workbook.create_sheet(SHEET_CATEGORIES)
    category_sheet.append([header for header, _f, _r, _d in CATEGORY_COLUMNS])
    for row in categories:
        category_sheet.append(row)

    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def post_precheck(client: TestClient, headers: dict[str, str], content: bytes, name: str = "events.xlsx"):
    return client.post(
        "/api/v1/admin/import/precheck",
        files={"file": (name, content, XLSX_MEDIA_TYPE)},
        headers=headers,
    )


def test_template_download(client: TestClient, admin_headers: dict[str, str]) -> None:
    response = client.get("/api/v1/admin/import/template", headers=admin_headers)
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX_MEDIA_TYPE
    assert response.content[:2] == b"PK"

    descriptor = client.get("/api/v1/admin/import/template/descriptor", headers=admin_headers)
    assert descriptor.status_code == 200
    body = descriptor.json()
    assert [sheet["name"] for sheet in body["sheets"]] == [SHEET_EVENTS, SHEET_CATEGORIES]
    assert "official_website" in body["enums"]["source_type"]


def test_import_endpoints_require_key(client: TestClient) -> None:
    assert client.get("/api/v1/admin/import/template").status_code == 401
    assert (
        client.post(
            "/api/v1/admin/import/precheck",
            files={"file": ("a.xlsx", b"PK", XLSX_MEDIA_TYPE)},
        ).status_code
        == 401
    )
    assert client.post("/api/v1/admin/import/confirm", json={"token": "x" * 12}).status_code == 401


def test_precheck_valid_file_does_not_write_database(
    client: TestClient, admin_headers: dict[str, str], db_session
) -> None:
    content = make_workbook([event_row()], [category_row()])
    response = post_precheck(client, admin_headers, content)
    assert response.status_code == 200, response.text

    body = response.json()
    assert body["ok"] is True
    assert body["token"]
    assert body["summary"]["event_rows"] == 1
    assert body["summary"]["category_rows"] == 1
    assert body["summary"]["importable_events"] == 1
    assert body["summary"]["importable_categories"] == 1
    assert body["summary"]["error_count"] == 0

    # 预检查绝不写库
    assert client.get("/api/v1/events").json()["total"] == 0


def test_precheck_missing_sheet(client: TestClient, admin_headers: dict[str, str]) -> None:
    workbook = Workbook()
    workbook.active.title = SHEET_EVENTS
    buffer = io.BytesIO()
    workbook.save(buffer)

    response = post_precheck(client, admin_headers, buffer.getvalue())
    assert response.status_code == 422
    assert "工作表" in response.json()["error"]["message"]


def test_precheck_missing_required_columns(client: TestClient, admin_headers: dict[str, str]) -> None:
    workbook = Workbook()
    events_sheet = workbook.active
    events_sheet.title = SHEET_EVENTS
    events_sheet.append(["event_name", "city"])  # 缺 event_date 等必需列
    events_sheet.append(["2026 广州马拉松", "广州"])
    workbook.create_sheet(SHEET_CATEGORIES).append(["event_name"])

    buffer = io.BytesIO()
    workbook.save(buffer)
    response = post_precheck(client, admin_headers, buffer.getvalue())
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert body["summary"]["error_count"] >= 1
    assert any("表头" in issue["message"] for issue in body["issues"])


def test_precheck_rejects_missing_required_value(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    content = make_workbook([event_row(event_name="")], [])
    body = post_precheck(client, admin_headers, content).json()
    assert body["ok"] is False
    assert body["token"] is None
    assert any(issue["field"] == "event_name" and issue["level"] == "error" for issue in body["issues"])


def test_precheck_rejects_bad_date_and_number(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    content = make_workbook(
        [event_row(event_date="2026年12月20日")],
        [category_row(distance_km="四十二公里")],
    )
    body = post_precheck(client, admin_headers, content).json()
    assert body["ok"] is False
    messages = " ".join(issue["message"] for issue in body["issues"])
    assert "日期格式" in messages
    assert "必须是数字" in messages


def test_precheck_rejects_unknown_category_event(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    content = make_workbook([event_row()], [category_row(event_name="不存在的赛事")])
    body = post_precheck(client, admin_headers, content).json()
    assert body["ok"] is False
    assert any("找不到赛事" in issue["message"] for issue in body["issues"])


def test_precheck_rejects_duplicate_event_names_in_file(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    content = make_workbook([event_row(), event_row(event_date="2026-12-27")], [])
    body = post_precheck(client, admin_headers, content).json()
    assert body["ok"] is False
    assert any("赛事名称重复" in issue["message"] for issue in body["issues"])


def test_precheck_flags_duplicate_against_database(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    from tests.test_admin_api import _create

    _create(client, admin_headers)  # 已存在同名同日同城赛事

    content = make_workbook([event_row()], [category_row()])
    body = post_precheck(client, admin_headers, content).json()

    assert body["ok"] is True
    assert body["summary"]["duplicate_events"] == 1
    assert body["summary"]["importable_events"] == 0
    assert body["duplicates"][0]["matches"][0]["city"] == "广州"


def test_confirm_import_creates_events_and_categories(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    content = make_workbook(
        [
            event_row(),
            event_row(event_name="2026 佛山半程马拉松", city="佛山", event_date="2026-11-29"),
        ],
        [
            category_row(),
            category_row(category_name="半程马拉松", distance_km=21.0975, registration_fee=120),
            category_row(
                event_name="2026 佛山半程马拉松",
                category_name="五公里",
                distance_km=5,
                registration_fee=60,
            ),
        ],
    )
    preview = post_precheck(client, admin_headers, content).json()
    assert preview["ok"] is True
    token = preview["token"]

    response = client.post(
        "/api/v1/admin/import/confirm", json={"token": token}, headers=admin_headers
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["created_events"] == 2
    assert result["created_categories"] == 3
    assert result["failed_events"] == 0

    events = client.get("/api/v1/events").json()
    assert events["total"] == 2
    guangzhou = next(item for item in events["items"] if item["name"] == "2026 广州马拉松")
    detail = client.get(f"/api/v1/events/{guangzhou['id']}").json()
    assert len(detail["categories"]) == 2
    assert detail["description"] is not None

    # Excel 中填写的 10:00 是赛事方本地时间（+08:00），入库应换算成 02:00Z
    assert detail["registration_start"].startswith("2026-08-01T02:00:00")
    assert detail["categories"][0]["registration_start"].startswith("2026-08-01T02:00:00")

    # 导入后能被增量同步取到（sync_version 由触发器递增）
    sync = client.get("/api/v1/sync/events", params={"updated_since": 0}).json()
    assert sync["returned"] == 2


def test_confirm_import_is_single_use(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    content = make_workbook([event_row()], [category_row()])
    token = post_precheck(client, admin_headers, content).json()["token"]

    first = client.post("/api/v1/admin/import/confirm", json={"token": token}, headers=admin_headers)
    assert first.status_code == 200

    second = client.post("/api/v1/admin/import/confirm", json={"token": token}, headers=admin_headers)
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "CONFLICT"
    assert "已经导入" in second.json()["error"]["message"]

    # 不会重复写库
    assert client.get("/api/v1/events").json()["total"] == 1


def test_confirm_import_rejects_unknown_token(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    response = client.post(
        "/api/v1/admin/import/confirm", json={"token": "unknown-token-value"}, headers=admin_headers
    )
    assert response.status_code == 422
    assert response.json()["error"]["details"][0]["code"] == "IMPORT_TOKEN_UNKNOWN"


def test_confirm_import_rejects_expired_token(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    from datetime import timedelta

    from app.services.event_service import utcnow

    content = make_workbook([event_row()], [category_row()])
    token = post_precheck(client, admin_headers, content).json()["token"]

    _PENDING[token].expires_at = utcnow() - timedelta(seconds=1)

    response = client.post("/api/v1/admin/import/confirm", json={"token": token}, headers=admin_headers)
    assert response.status_code == 409
    assert response.json()["error"]["details"][0]["code"] == "IMPORT_TOKEN_EXPIRED"
    assert client.get("/api/v1/events").json()["total"] == 0


def test_confirm_import_rolls_back_whole_batch(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    # 第二个赛事城市超过 64 字符，写入时触发数据库错误 → 整批回滚
    long_city = "广" * 100
    content = make_workbook(
        [event_row(), event_row(event_name="2026 长名字赛事", city=long_city, event_date="2026-12-27")],
        [category_row()],
    )
    token = post_precheck(client, admin_headers, content).json()["token"]

    response = client.post("/api/v1/admin/import/confirm", json={"token": token}, headers=admin_headers)
    assert response.status_code == 422
    assert "回滚" in response.json()["error"]["message"]

    # 一条都没落库
    assert client.get("/api/v1/events").json()["total"] == 0


def test_precheck_rejects_wrong_extension_and_oversized_file(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    wrong = post_precheck(client, admin_headers, b"not-excel", name="events.csv")
    assert wrong.status_code == 422
    assert ".xlsx" in wrong.json()["error"]["message"]

    oversized = post_precheck(client, admin_headers, b"PK" + b"0" * (3 * 1024 * 1024))
    assert oversized.status_code == 422
    assert "文件大小" in oversized.json()["error"]["message"]
