"""发现候选与正式赛事隔离、权限、人工发布及去重。"""

from __future__ import annotations

import pytest

from app.core.errors import ValidationFailedError
from app.services.discovery_fetch import extract_candidates, public_https_url, public_research_url
from app.services import discovery_service

SOURCE = "https://races.example.org/calendar"
HTML = """
<html><head><script type="application/ld+json">
{"@context":"https://schema.org", "@type":"SportsEvent", "name":"测试城市马拉松",
 "startDate":"2027-01-20", "url":"https://races.example.org/race-1",
 "location":{"address":{"addressLocality":"广州"}}}
</script></head><body><a href="/race-2">另一个半程马拉松</a></body></html>
"""


def test_public_url_rejects_private_and_plain_http():
    with pytest.raises(ValidationFailedError):
        public_https_url("http://example.org/races")
    with pytest.raises(ValidationFailedError):
        public_https_url("https://127.0.0.1/admin")


def test_public_web_evidence_accepts_http_but_still_rejects_private_hosts(monkeypatch):
    """证据与官网允许公开 http（广东不少官方站点仍是 http），抓取仍仅 https:443。"""

    from app.services import discovery_fetch
    from app.schemas.discovery import EvidenceItem

    monkeypatch.setattr(discovery_fetch.socket, "getaddrinfo", lambda *a, **k: [
        (2, 1, 6, "", ("8.8.8.8", 443)),
    ])
    url = "http://www.jieyang.gov.cn/news/race.html"
    assert public_research_url(url) == url
    assert EvidenceItem(url=url, kind="government", summary="官方赛事公告已核对").url == url
    # 真实官网仍可能是 http 或非标准端口：存链接允许，抓正文不允许
    assert public_research_url("http://hakka.sport-china.cn/") == "http://hakka.sport-china.cn/"
    assert EvidenceItem(url="http://example.org/race", kind="media", summary="地市媒体稿").url == (
        "http://example.org/race"
    )
    assert EvidenceItem(
        url="https://12345.zhuhai.gov.cn:8085/page", kind="government", summary="政务答复原文"
    ).url == "https://12345.zhuhai.gov.cn:8085/page"
    with pytest.raises(ValidationFailedError):
        public_https_url(url)
    with pytest.raises(ValueError):
        EvidenceItem(url="http://127.0.0.1/race", kind="media", summary="内网地址不能当证据")
    monkeypatch.setattr(discovery_fetch.socket, "getaddrinfo", lambda *a, **k: [
        (2, 1, 6, "", ("127.0.0.1", 443)),
    ])
    with pytest.raises(ValidationFailedError):
        public_research_url(url)


def test_extract_structured_data_and_same_host_links():
    rows = extract_candidates(HTML + '<a href="https://other.example.org/race">海外马拉松</a>', SOURCE)
    assert len(rows) == 2
    assert rows[0]["start_date"].isoformat() == "2027-01-20"
    assert rows[0]["city"] == "广州"
    assert rows[1]["url"] == "https://races.example.org/race-2"


def test_scan_requires_admin_and_does_not_sync_until_publish(client, admin_headers, monkeypatch):
    monkeypatch.setattr(discovery_service, "public_https_url", lambda value: value)
    monkeypatch.setattr(discovery_service, "fetch_public_page", lambda _: HTML)
    path = "/api/v1/admin/discovery"
    payload = {"url": SOURCE, "source_name": "测试赛事日历"}
    assert client.post(path + "/scan", json=payload).status_code == 401
    first = client.post(path + "/scan", json=payload, headers=admin_headers)
    assert first.status_code == 200, first.text
    assert first.json()["found"] == first.json()["added"] == 2
    assert client.post(path + "/scan", json=payload, headers=admin_headers).json()["added"] == 0
    assert client.get("/api/v1/sync/events").json()["items"] == []
    candidates = first.json()["candidates"]["items"]
    candidate_id = next(item["id"] for item in candidates if item["url"].endswith("race-1"))
    reject = client.post(path + f"/candidates/{candidate_id}/reject", json={"note": "尚无官网确认"}, headers=admin_headers)
    assert reject.status_code == 200
    assert reject.json()["status"] == "rejected"
    assert client.post(path + f"/candidates/{candidate_id}/publish", json={}, headers=admin_headers).status_code == 422
    remaining = client.get(path + "/candidates", headers=admin_headers).json()["items"]
    assert len(remaining) == 1
    publish_id = remaining[0]["id"]
    assert remaining[0]["url"].endswith("race-2")
    publish_data = {
        "name": "另一个半程马拉松", "city": "广州", "province": "广东",
        "start_date": "2027-01-21", "event_status": "upcoming",
        "official_url": "https://official.example.org/race-2",
        "review_note": "已人工比对官网日期地点", "confirmed": True,
    }
    assert client.post(path + f"/candidates/{publish_id}/publish", json={**publish_data, "confirmed": False}, headers=admin_headers).status_code == 422
    published = client.post(path + f"/candidates/{publish_id}/publish", json=publish_data, headers=admin_headers)
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert client.post(path + f"/candidates/{publish_id}/publish", json=publish_data, headers=admin_headers).status_code == 409
    sync_items = client.get("/api/v1/sync/events").json()["items"]
    assert len(sync_items) == 1
    assert sync_items[0]["event"]["verification_status"] == "official_confirmed"
    assert sync_items[0]["event"]["event_status"] == "upcoming"
    assert sync_items[0]["event"]["source_url"] == "https://races.example.org/race-2"


def test_registered_sources_can_scan_and_pause(client, admin_headers, monkeypatch):
    monkeypatch.setattr(discovery_service, "public_https_url", lambda value: value)
    monkeypatch.setattr(discovery_service, "fetch_public_page", lambda _: HTML)
    path = "/api/v1/admin/discovery"
    assert client.get(path + "/sources").status_code == 401
    source = client.post(path + "/sources", json={
        "url": SOURCE, "source_name": "测试日历",
    }, headers=admin_headers)
    assert source.status_code == 200, source.text
    source_id = source.json()["id"]
    result = client.post(path + "/scan-registered", headers=admin_headers)
    assert result.status_code == 200, result.text
    assert result.json()["added"] == 2
    assert client.get(path + "/sources", headers=admin_headers).json()[0]["last_scanned_at"]
    assert client.put(path + f"/sources/{source_id}/enabled", json={"enabled": False}, headers=admin_headers).status_code == 200
    assert client.post(path + "/scan-registered", headers=admin_headers).json()["found"] == 0


def test_past_event_cannot_be_published_as_upcoming(client, admin_headers, monkeypatch):
    monkeypatch.setattr(discovery_service, "public_https_url", lambda value: value)
    monkeypatch.setattr(discovery_service, "fetch_public_page", lambda _: HTML)
    path = "/api/v1/admin/discovery"
    scanned = client.post(path + "/scan", json={
        "url": SOURCE, "source_name": "测试日历",
    }, headers=admin_headers).json()
    candidate_id = scanned["candidates"]["items"][0]["id"]
    data = {
        "name": "历史赛事", "city": "佛山", "province": "广东",
        "start_date": "2020-11-22", "event_status": "upcoming",
        "official_url": "https://official.example.org/past-race",
        "review_note": "已核对赛后报道", "confirmed": True,
    }
    rejected = client.post(path + f"/candidates/{candidate_id}/publish", json=data, headers=admin_headers)
    assert rejected.status_code == 422
    assert client.get("/api/v1/sync/events").json()["items"] == []
    published = client.post(path + f"/candidates/{candidate_id}/publish", json={
        **data, "event_status": "completed",
    }, headers=admin_headers)
    assert published.status_code == 200, published.text
    items = client.get("/api/v1/sync/events").json()["items"]
    assert len(items) == 1
    assert items[0]["event"]["event_status"] == "completed"


def test_ai_draft_requires_evidence_and_publishes_all_categories_atomically(
    client, admin_headers, monkeypatch
):
    monkeypatch.setattr(discovery_service, "public_https_url", lambda value: value)
    monkeypatch.setattr(discovery_service, "fetch_public_page", lambda _: HTML)
    path = "/api/v1/admin/discovery"
    scanned = client.post(path + "/scan", json={
        "url": SOURCE, "source_name": "赛事主办方",
    }, headers=admin_headers).json()
    candidate_id = scanned["candidates"]["items"][0]["id"]
    publish_path = path + f"/candidates/{candidate_id}/publish-reviewed"
    assert client.post(publish_path, json={"confirmed": True}, headers=admin_headers).status_code == 422
    draft = {
        "event": {
            "name": "2027 测试马拉松", "province": "广东", "city": "广州",
            "start_date": "2027-01-21", "event_status": "upcoming",
            "official_url": "https://official.example.org/race",
            "source": "official_website",
            "categories": [
                {"name": "马拉松", "distance_km": 42.195, "participant_limit": 3000, "start_venue": "体育中心", "finish_venue": "体育中心"},
                {"name": "半程马拉松", "distance_km": 21.0975, "participant_limit": 7000, "start_venue": "体育中心", "finish_venue": "半马广场"},
            ],
            "nearby_places": [{
                "kind": "hotel", "anchor": "start", "name": "测试酒店",
                "address": "起点附近", "distance_m": 800,
                "source_url": "https://official.example.org/hotel",
            }],
        },
        "evidence": [{
            "url": "https://official.example.org/race", "kind": "organizer",
            "summary": "官方公告确认比赛日期、城市和两个项目",
        }],
    }
    draft_path = path + f"/candidates/{candidate_id}/review-draft"
    assert client.put(draft_path, json={**draft, "evidence": []}, headers=admin_headers).status_code == 422
    unsafe = {**draft, "event": {**draft["event"], "nearby_places": [{
        **draft["event"]["nearby_places"][0], "source_url": "http://127.0.0.1/hotel",
    }]}}
    assert client.put(draft_path, json=unsafe, headers=admin_headers).status_code == 422
    prepared = client.put(draft_path, json=draft, headers=admin_headers)
    assert prepared.status_code == 200, prepared.text
    assert len(prepared.json()["proposal"]["categories"]) == 2
    assert prepared.json()["name"] == draft["event"]["name"]
    assert prepared.json()["start_date"] == draft["event"]["start_date"]
    assert client.get("/api/v1/sync/events").json()["items"] == []
    assert client.post(publish_path, json={"confirmed": False}, headers=admin_headers).status_code == 422
    published = client.post(publish_path, json={"confirmed": True}, headers=admin_headers)
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert client.post(publish_path, json={"confirmed": True}, headers=admin_headers).status_code == 409
    items = client.get("/api/v1/sync/events").json()["items"]
    assert len(items) == 1
    assert {row["name"] for row in items[0]["categories"]} == {"马拉松", "半程马拉松"}
    assert items[0]["event"]["nearby_places"][0]["name"] == "测试酒店"
    assert next(row for row in items[0]["categories"] if row["name"] == "半程马拉松")["finish_venue"] == "半马广场"


def test_researched_candidate_is_idempotent_and_never_syncs(client, admin_headers, monkeypatch):
    monkeypatch.setattr(discovery_service, "public_research_url", lambda value: value)
    path = "/api/v1/admin/discovery/candidates"
    data = {
        "url": "https://official.example.org/notice", "source_name": "市体育局",
        "name": "2027 广州马拉松", "city": "广州", "start_date": "2027-12-20",
    }
    assert client.post(path, json=data).status_code == 401
    first = client.post(path, json=data, headers=admin_headers)
    assert first.status_code == 200, first.text
    second = client.post(path, json=data, headers=admin_headers)
    assert second.json()["id"] == first.json()["id"]
    assert client.get("/api/v1/sync/events").json()["items"] == []
    assert client.get("/api/v1/admin/discovery/coverage").status_code == 401
    coverage = client.get("/api/v1/admin/discovery/coverage", headers=admin_headers).json()
    assert coverage["total_cities"] == 21
    assert coverage["cities_with_records"] == 1
    guangzhou = next(row for row in coverage["items"] if row["city"] == "广州")
    assert guangzhou == {"city": "广州", "published": 0, "drafts": 0, "leads": 1}


def test_draft_without_official_url_uses_evidence_link(client, admin_headers, monkeypatch):
    """很多赛事只有公众号/公告页，没有独立官网；发布时用来源证据里的官方链接兜底。"""

    monkeypatch.setattr(discovery_service, "public_https_url", lambda value: value)
    monkeypatch.setattr(discovery_service, "fetch_public_page", lambda _: HTML)
    path = "/api/v1/admin/discovery"
    scanned = client.post(path + "/scan", json={
        "url": SOURCE, "source_name": "赛事主办方",
    }, headers=admin_headers).json()
    candidate_id = scanned["candidates"]["items"][0]["id"]
    evidence_url = "https://official.example.org/notice/2027-dongguan"
    draft = {
        "event": {
            "name": "2027 东莞无官网马拉松", "province": "广东", "city": "东莞",
            "start_date": "2027-03-07", "event_status": "upcoming",
            "source": "official_notice",
            "categories": [{"name": "半程马拉松", "distance_km": 21.0975}],
        },
        "evidence": [{
            "url": evidence_url, "kind": "government",
            "summary": "市体育局公告确认比赛日期与项目",
        }],
    }
    draft_path = path + f"/candidates/{candidate_id}/review-draft"
    prepared = client.put(draft_path, json=draft, headers=admin_headers)
    assert prepared.status_code == 200, prepared.text
    assert prepared.json()["proposal"]["official_url"] in (None, "")

    publish_path = path + f"/candidates/{candidate_id}/publish-reviewed"
    published = client.post(publish_path, json={"confirmed": True}, headers=admin_headers)
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert "来源证据链接" in published.json()["review_note"]

    events = client.get("/api/v1/events", params={"city": "东莞"}).json()["items"]
    assert [row["official_url"] for row in events] == [evidence_url]


def test_published_event_nearby_update_requires_separate_review(client, admin_headers):
    created = client.post("/api/v1/events", json={
        "name": "已发布赛事", "province": "广东", "city": "广州",
        "start_date": "2027-12-20", "categories": [{"name": "马拉松", "distance_km": 42.195}],
    }, headers=admin_headers)
    assert created.status_code == 201, created.text
    event_id = created.json()["id"]
    # 项目插入也会触发赛事版本推进；创建响应的 ORM 版本可能尚未刷新。
    version = client.get(f"/api/v1/events/{event_id}").json()["sync_version"]
    path = "/api/v1/admin/discovery"
    draft_url = path + f"/events/{event_id}/nearby-draft"
    places = [{
        "kind": "food", "anchor": "finish", "name": "测试餐厅",
        "address": "终点附近", "source_url": "https://example.org/food",
    }]
    assert client.put(draft_url, json={"places": places}).status_code == 401
    assert client.put(draft_url, json={"places": [{
        **places[0], "source_url": "http://127.0.0.1/unsafe",
    }]}, headers=admin_headers).status_code == 422
    draft = client.put(draft_url, json={"places": places}, headers=admin_headers)
    assert draft.status_code == 200, draft.text
    draft_id = draft.json()["id"]
    assert client.put(draft_url, json={"places": places}, headers=admin_headers).json()["id"] == draft_id
    assert len(client.get(path + "/nearby-drafts", headers=admin_headers).json()) == 1
    assert client.get(f"/api/v1/events/{event_id}").json()["nearby_places"] == []
    assert client.get(f"/api/v1/events/{event_id}").json()["sync_version"] == version
    assert client.put(f"/api/v1/events/{event_id}", json={
        "nearby_places": places,
    }, headers=admin_headers).status_code == 422
    approve_url = path + f"/nearby-drafts/{draft_id}/publish"
    assert client.post(approve_url, json={"confirmed": False}, headers=admin_headers).status_code == 422
    assert client.post(approve_url, json={"confirmed": True}, headers=admin_headers).status_code == 200
    assert client.post(approve_url, json={"confirmed": True}, headers=admin_headers).status_code == 409
    assert client.get(path + "/nearby-drafts", headers=admin_headers).json() == []
    updated = client.get(f"/api/v1/events/{event_id}").json()
    assert updated["nearby_places"][0]["name"] == "测试餐厅"
    assert updated["sync_version"] > version
    assert any(item["event"]["id"] == event_id for item in client.get(
        f"/api/v1/sync/events?updated_since={version}"
    ).json()["items"])
