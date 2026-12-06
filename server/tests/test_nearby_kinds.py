"""周边地点类型：住 / 吃 / 交通 / 逛 都要能存能读，非法类型要被拒。"""

from __future__ import annotations

from tests.conftest import event_payload


def _place(**overrides):
    place = {
        "kind": "transport",
        "anchor": "start",
        "name": "市民中心地铁站 A 口",
        "category_name": "地铁 2/4 号线",
        "address": "福田区福中三路",
        "distance_m": 300,
        "source_url": "https://example.com/sz/guide",
        "note": "出站步行约 5 分钟",
    }
    place.update(overrides)
    return place


def test_transport_and_sightseeing_places_roundtrip(client, admin_headers):
    payload = event_payload(
        nearby_places=[
            _place(),
            _place(kind="sightseeing", name="莲花山公园", category_name="公园", distance_m=None),
            _place(kind="hotel", name="测试酒店"),
            _place(kind="food", name="测试肠粉店", anchor="finish"),
        ]
    )
    created = client.post("/api/v1/events", json=payload, headers=admin_headers)
    assert created.status_code == 201, created.text
    event_id = created.json()["id"]

    detail = client.get(f"/api/v1/events/{event_id}")
    assert detail.status_code == 200, detail.text
    kinds = [item["kind"] for item in detail.json()["nearby_places"]]
    assert kinds == ["transport", "sightseeing", "hotel", "food"]
    assert detail.json()["nearby_places"][1]["distance_m"] is None


def test_unknown_nearby_kind_rejected(client, admin_headers):
    payload = event_payload(nearby_places=[_place(kind="bar")])
    response = client.post("/api/v1/events", json=payload, headers=admin_headers)
    assert response.status_code == 422, response.text
