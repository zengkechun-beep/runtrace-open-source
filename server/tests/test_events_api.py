"""赛事管理 API：读写权限、增改查、多项目、筛选、删除（停用）。"""

from __future__ import annotations

from tests.conftest import event_payload


def _create(client, admin_headers, **overrides):
    response = client.post("/api/v1/events", json=event_payload(**overrides), headers=admin_headers)
    assert response.status_code == 201, response.text
    return response.json()


def test_write_requires_admin_key(client):
    payload = event_payload()
    anonymous = client.post("/api/v1/events", json=payload)
    assert anonymous.status_code == 401
    assert anonymous.json()["error"]["code"] == "UNAUTHORIZED"

    wrong = client.post("/api/v1/events", json=payload, headers={"X-Admin-Key": "nope"})
    assert wrong.status_code == 401


def test_create_event_with_categories(client, admin_headers):
    body = _create(client, admin_headers)
    assert body["name"] == "2026 广州马拉松"
    assert body["city"] == "广州"
    assert body["verification_status"] == "official_confirmed"
    assert len(body["categories"]) == 2
    assert [item["name"] for item in body["categories"]] == ["马拉松", "半程马拉松"]
    assert body["sync_version"] > 0


def test_update_event_and_category(client, admin_headers):
    created = _create(client, admin_headers)
    event_id = created["id"]

    updated = client.put(
        f"/api/v1/events/{event_id}",
        json={"venue": "海心沙", "event_status": "ongoing"},
        headers=admin_headers,
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["venue"] == "海心沙"
    assert body["event_status"] == "ongoing"

    category_id = body["categories"][0]["id"]
    category_update = client.put(
        f"/api/v1/categories/{category_id}",
        json={"registration_fee": 220, "registration_status": "closed"},
        headers=admin_headers,
    )
    assert category_update.status_code == 200, category_update.text
    assert category_update.json()["registration_fee"] == 220
    assert category_update.json()["registration_status"] == "closed"


def test_get_event_detail(client, admin_headers):
    created = _create(client, admin_headers)
    detail = client.get(f"/api/v1/events/{created['id']}")
    assert detail.status_code == 200
    body = detail.json()
    assert body["id"] == created["id"]
    assert len(body["categories"]) == 2
    assert body["official_url"].startswith("https://")

    missing = client.get("/api/v1/events/00000000-0000-4000-8000-000000000000")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "NOT_FOUND"


def test_list_filters_city_date_keyword_and_distance(client, admin_headers):
    _create(client, admin_headers)
    _create(
        client,
        admin_headers,
        name="2026 深圳半程马拉松",
        city="深圳",
        start_date="2026-11-08",
        end_date="2026-11-08",
        registration_url="https://example.com/sz/register",
        categories=[
            {
                "name": "半程马拉松",
                "distance_km": 21.0975,
                "registration_fee": 150,
                "participant_limit": 12000,
                "registration_status": "not_started",
            }
        ],
    )
    _create(
        client,
        admin_headers,
        name="2025 珠海十公里",
        city="珠海",
        start_date="2025-03-02",
        end_date="2025-03-02",
        event_status="completed",
        categories=[
            {
                "name": "十公里",
                "distance_km": 10,
                "registration_fee": 80,
                "participant_limit": 5000,
                "registration_status": "completed",
            }
        ],
    )

    by_city = client.get("/api/v1/events", params={"city": "深圳"}).json()
    assert by_city["total"] == 1
    assert by_city["items"][0]["name"] == "2026 深圳半程马拉松"
    assert [item["distance_km"] for item in by_city["items"][0]["categories"]] == [21.0975]

    by_date = client.get(
        "/api/v1/events", params={"date_from": "2026-01-01", "date_to": "2026-12-31"}
    ).json()
    assert by_date["total"] == 2

    by_keyword = client.get("/api/v1/events", params={"keyword": "珠海"}).json()
    assert by_keyword["total"] == 1
    assert by_keyword["items"][0]["city"] == "珠海"

    by_distance = client.get("/api/v1/events", params={"distance": "five_k"}).json()
    assert by_distance["total"] == 0

    by_registration = client.get(
        "/api/v1/events", params={"distance": "half_marathon", "registration_status": "not_started"}
    ).json()
    assert by_registration["total"] == 1
    assert by_registration["items"][0]["city"] == "深圳"

    by_status = client.get("/api/v1/events", params={"event_status": "upcoming"}).json()
    assert by_status["total"] == 2

    completed = client.get("/api/v1/events", params={"event_status": "completed"}).json()
    assert completed["total"] == 1
    assert completed["items"][0]["city"] == "珠海"


def test_cities_endpoint(client, admin_headers):
    _create(client, admin_headers)
    _create(client, admin_headers, name="2026 深圳半程马拉松", city="深圳")
    cities = client.get("/api/v1/events/cities", params={"province": "广东"}).json()
    assert set(cities) == {"广州", "深圳"}


def test_delete_event_soft_deletes_and_hides(client, admin_headers):
    created = _create(client, admin_headers)
    event_id = created["id"]

    deleted = client.delete(f"/api/v1/events/{event_id}", headers=admin_headers)
    assert deleted.status_code == 200
    assert deleted.json()["deleted_at"] is not None

    listed = client.get("/api/v1/events").json()
    assert listed["total"] == 0

    with_deleted = client.get("/api/v1/events", params={"include_deleted": True}).json()
    assert with_deleted["total"] == 1

    still_there = client.get(f"/api/v1/events/{event_id}", params={"include_deleted": True})
    assert still_there.status_code == 200
    assert still_there.json()["deleted_at"] is not None

    hidden_detail = client.get(f"/api/v1/events/{event_id}")
    assert hidden_detail.status_code == 404


def test_delete_category_hides_it_from_detail(client, admin_headers):
    created = _create(client, admin_headers)
    event_id = created["id"]
    category_id = created["categories"][0]["id"]

    response = client.delete(f"/api/v1/categories/{category_id}", headers=admin_headers)
    assert response.status_code == 200

    detail = client.get(f"/api/v1/events/{event_id}").json()
    assert [item["id"] for item in detail["categories"]] == [created["categories"][1]["id"]]


def test_category_requires_existing_event(client, admin_headers):
    response = client.post(
        "/api/v1/events/00000000-0000-4000-8000-000000000000/categories",
        json={"name": "半程马拉松", "distance_km": 21.0975},
        headers=admin_headers,
    )
    assert response.status_code == 404


def test_validation_error_shape(client, admin_headers):
    response = client.post(
        "/api/v1/events",
        json={"name": "", "city": "广州", "start_date": "2026-12-20"},
        headers=admin_headers,
    )
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "VALIDATION_FAILED"
    assert body["error"]["details"]
