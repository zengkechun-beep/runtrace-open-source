"""AI 研究流水线：任务、引用核对、候选草稿与失败边界。"""

from __future__ import annotations

import json

import app.services.research_service as research_module
from app.services.discovery_fetch import parse_page
from app.services.llm import LLMResult

PAGE_URL = "https://example.gov.cn/race/2026"
PAGE_TEXT = (
    "2026福达揭阳马拉松竞赛规程\n"
    "一、竞赛日期：2026年11月29日（星期日）上午7:30\n"
    "二、竞赛地点：广东省揭阳市榕城区\n"
    "三、竞赛项目：马拉松（42.195公里）限报8000人；半程马拉松（21.0975公里）限报12000人\n"
    "四、报名时间：2026年8月1日10:00至9月30日18:00\n"
    "五、主办单位：揭阳市人民政府\n"
)


class FakeLLM:
    def __init__(self, payloads: list[dict], *, available: bool = True) -> None:
        self.payloads = payloads
        self.calls = 0
        self.token_count = 42
        self._available = available

    def available(self) -> bool:
        return self._available

    def complete_json(self, system: str, user: str, *, max_tokens: int | None = None) -> LLMResult:
        data = self.payloads[min(self.calls, len(self.payloads) - 1)]
        self.calls += 1
        return LLMResult(data=data, tokens=self.token_count, model="fake-deepseek")


def draft_payload(**overrides) -> dict:
    payload = {
        "verdict": "draft_ready",
        "blocked_reasons": [],
        "event": {
            "name": "2026福达揭阳马拉松",
            "province": "广东",
            "city": "揭阳",
            "start_date": "2026-11-29",
            "venue": "揭阳市榕城区",
            "official_url": PAGE_URL,
            "event_status": "upcoming",
            "description": "揭阳市 2026 年马拉松赛事",
            "categories": [
                {"name": "马拉松", "distance_km": 42.195, "participant_limit": 8000},
                {"name": "半程马拉松", "distance_km": 21.0975, "participant_limit": 12000},
            ],
        },
        "evidence": [
            {
                "url": PAGE_URL,
                "kind": "official_notice",
                "summary": "揭阳市公布的竞赛规程",
                "quote": "2026福达揭阳马拉松竞赛规程",
            }
        ],
        "field_quotes": {
            "name": {"url": PAGE_URL, "quote": "2026福达揭阳马拉松竞赛规程"},
            "start_date": {"url": PAGE_URL, "quote": "2026年11月29日（星期日）上午7:30"},
            "city": {"url": PAGE_URL, "quote": "竞赛地点：广东省揭阳市榕城区"},
            "official_url": {"url": PAGE_URL, "quote": "2026福达揭阳马拉松竞赛规程"},
            "categories": {"url": PAGE_URL, "quote": "马拉松（42.195公里）限报8000人"},
        },
        "gaps": ["未查到报名费"],
        "conflicts": [],
        "review_note": "请确认报名费与起终点",
    }
    payload.update(overrides)
    return payload


def draft_payload_for(url: str) -> dict:
    """把草稿里所有 PAGE_URL 换成指定网址，便于构造"另一个来源"的场景。"""

    return json.loads(json.dumps(draft_payload(), ensure_ascii=False).replace(PAGE_URL, url))


def _wire(monkeypatch, llm: FakeLLM, text: str = PAGE_TEXT, hits: list | None = None) -> None:
    monkeypatch.setattr(research_module, "get_llm_client", lambda: llm)
    monkeypatch.setattr(research_module, "public_research_url", lambda url: url)
    monkeypatch.setattr(research_module, "search_web", lambda queries, limit=6: (hits or [], []))
    monkeypatch.setattr(
        research_module,
        "fetch_page_text",
        lambda url: research_module.Page(url=url, title="竞赛规程", text=text),
    )


def test_research_requires_admin_key(client) -> None:
    assert client.get("/api/v1/admin/research/status").status_code == 401


def test_status_reports_configuration(client, admin_headers) -> None:
    body = client.get("/api/v1/admin/research/status", headers=admin_headers).json()
    assert isinstance(body["llm_configured"], bool)
    assert body["prompt_version"]
    assert body["daily_job_limit"] >= 1
    assert body["queued"] == 0


def test_url_job_writes_pending_draft(client, admin_headers, monkeypatch) -> None:
    _wire(monkeypatch, FakeLLM([draft_payload()]))

    response = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "url", "target": "2026福达揭阳马拉松", "seed_url": PAGE_URL, "year": 2026},
    )
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["status"] == "succeeded", job
    assert job["candidate_id"]
    assert job["result"]["verified_fields"] == ["name", "start_date", "city", "categories"]

    candidates = client.get(
        "/api/v1/admin/discovery/candidates?status=pending", headers=admin_headers
    ).json()
    assert candidates["total"] == 1
    draft = candidates["items"][0]
    assert draft["name"] == "2026福达揭阳马拉松"
    assert draft["proposal"]["official_url"] == PAGE_URL
    assert len(draft["proposal"]["categories"]) == 2
    # 证据里保留原文，审核人能看到 AI 依据的那句话
    assert "2026福达揭阳马拉松竞赛规程" in draft["evidence"][0]["summary"]


def test_job_blocks_when_quote_is_not_in_page(client, admin_headers, monkeypatch) -> None:
    payload = draft_payload()
    payload["field_quotes"]["start_date"] = {"url": PAGE_URL, "quote": "2026年12月31日"}
    _wire(monkeypatch, FakeLLM([payload]))

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "url", "target": "2026福达揭阳马拉松", "seed_url": PAGE_URL},
    ).json()

    assert job["status"] == "blocked"
    assert any("找不到" in item for item in job["gaps"])
    assert job["candidate_id"] is None
    assert client.get(
        "/api/v1/admin/discovery/candidates?status=pending", headers=admin_headers
    ).json()["total"] == 0


def test_job_blocks_without_api_key(client, admin_headers, monkeypatch) -> None:
    _wire(monkeypatch, FakeLLM([draft_payload()], available=False))

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "url", "target": "2026福达揭阳马拉松", "seed_url": PAGE_URL},
    ).json()

    assert job["status"] == "blocked"
    assert any("DEEPSEEK_API_KEY" in item for item in job["gaps"])


def test_job_blocks_when_pages_unreadable(client, admin_headers, monkeypatch) -> None:
    from app.core.errors import ValidationFailedError

    monkeypatch.setattr(research_module, "get_llm_client", lambda: FakeLLM([draft_payload()]))
    monkeypatch.setattr(research_module, "public_research_url", lambda url: url)

    def _boom(url: str):
        raise ValidationFailedError("来源页面返回 HTTP 403")

    monkeypatch.setattr(research_module, "fetch_page_text", _boom)

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "url", "target": "2026福达揭阳马拉松", "seed_url": PAGE_URL},
    ).json()

    assert job["status"] == "blocked"
    assert any("无法读取" in item for item in job["gaps"])


def test_lead_job_finds_official_page_first(client, admin_headers, monkeypatch) -> None:
    suggestion = {"urls": [{"url": PAGE_URL, "reason": "政府公告"}]}
    _wire(monkeypatch, FakeLLM([suggestion, draft_payload()]))

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={
            "kind": "lead",
            "target": "2026福达揭阳马拉松",
            "city": "揭阳",
            "year": 2026,
        },
    ).json()

    assert job["status"] == "succeeded", job
    assert job["page_urls"] == [PAGE_URL]


def test_lead_job_rejects_unrelated_page(client, admin_headers, monkeypatch) -> None:
    suggestion = {"urls": [{"url": PAGE_URL, "reason": "猜测"}]}
    _wire(monkeypatch, FakeLLM([suggestion, draft_payload()]), text="某地羽毛球公开赛报名通知")

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "lead", "target": "2026福达揭阳马拉松", "city": "揭阳", "year": 2026},
    ).json()

    assert job["status"] == "blocked"
    assert any("看不出是" in item for item in job["gaps"])


def test_lead_job_uses_search_results_before_guessing(client, admin_headers, monkeypatch) -> None:
    """搜索命中优先于模型猜测：模型完全没被问"官网在哪"。"""

    hit = research_module.SearchHit(url=PAGE_URL, title="2026福达揭阳马拉松报名须知", engine="bing")
    _wire(monkeypatch, FakeLLM([draft_payload()]), hits=[hit])

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "lead", "target": "2026福达揭阳马拉松", "city": "揭阳", "year": 2026},
    ).json()

    assert job["status"] == "succeeded", job
    assert job["page_urls"] == [PAGE_URL]


def test_lead_job_blocks_when_search_and_model_both_find_nothing(
    client, admin_headers, monkeypatch
) -> None:
    _wire(monkeypatch, FakeLLM([{"urls": []}, draft_payload()]))

    job = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "lead", "target": "2026汕尾马拉松", "city": "汕尾", "year": 2026},
    ).json()

    assert job["status"] == "blocked"
    assert any("自动搜索" in item for item in job["gaps"])


def test_duplicate_race_blocks_second_draft(client, admin_headers, monkeypatch) -> None:
    """同一届赛事换个网址再研究一次，不应该出现第二份草稿。"""

    other = "https://www.jieyang.gov.cn/notice/other.html"
    _wire(monkeypatch, FakeLLM([draft_payload(), draft_payload_for(other)]))

    first = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={"kind": "url", "target": "2026福达揭阳马拉松", "seed_url": PAGE_URL, "year": 2026},
    ).json()
    assert first["status"] == "succeeded", first

    second = client.post(
        "/api/v1/admin/research/jobs",
        headers=admin_headers,
        json={
            "kind": "url",
            "target": "2026福达揭阳马拉松",
            "seed_url": other,
            "year": 2026,
        },
    ).json()

    assert second["status"] == "blocked", second
    assert any("同城同日" in item for item in second["gaps"]), second["gaps"]
    candidates = client.get(
        "/api/v1/admin/discovery/candidates?status=pending", headers=admin_headers
    ).json()
    assert candidates["total"] == 1


def test_parse_page_strips_markup_and_scripts() -> None:
    title, text = parse_page(
        "<html><head><title>赛事公告</title><script>var a=1;</script></head>"
        "<body><h1>2026揭阳马拉松</h1><p>11月29日开跑</p></body></html>"
    )
    assert title == "赛事公告"
    assert "2026揭阳马拉松" in text and "11月29日开跑" in text
    assert "var a=1" not in text


def _draft_with(payload: dict):
    from app.schemas.discovery import ReviewDraft

    return ReviewDraft.model_validate(payload)


def _two_group_draft(**event_overrides) -> dict:
    event = {
        "name": "2027测试女子半程马拉松",
        "province": "广东",
        "city": "广州",
        "start_date": "2027-01-01",
        "official_url": "https://example.com/notice",
        "event_status": "upcoming",
        "categories": [
            {
                "name": "个人组",
                "distance_km": 21.0975,
                "registration_fee": 198,
                "participant_limit": 20000,
                "registration_start": "2020-01-01T10:00:00+08:00",
                "registration_end": "2020-01-02T18:00:00+08:00",
                "registration_status": "not_started",
            },
            {
                "name": "闺蜜组",
                "distance_km": 21.0975,
                "registration_fee": 368,
                "participant_limit": 20000,
                "registration_start": "2020-01-01T10:00:00+08:00",
                "registration_end": "2020-01-02T18:00:00+08:00",
                "registration_status": "not_started",
            },
        ],
    }
    event.update(event_overrides)
    return {
        "event": event,
        "evidence": [
            {
                "url": "https://example.com/notice",
                "kind": "organizer",
                "summary": "官方报名须知载明报名时间段与费用",
            }
        ],
    }


def test_normalize_draft_derives_closed_registration_status() -> None:
    """报名窗口已过去时，不能沿用模型写的 not_started。"""

    draft = _draft_with(_two_group_draft())
    gaps = research_module.ResearchService._normalize_draft(draft, [])

    assert [item.registration_status for item in draft.event.categories] == ["closed", "closed"]
    assert all(item.participant_limit is None for item in draft.event.categories)
    assert any("整场口径" in item for item in gaps), gaps
    assert any("起终点" in item for item in gaps), gaps


def test_normalize_draft_keeps_open_window_and_distinct_limits() -> None:
    draft = _draft_with(
        _two_group_draft(
            venue="广州市增城区",
            categories=[
                {
                    "name": "个人组",
                    "distance_km": 21.0975,
                    "participant_limit": 8000,
                    "registration_start": "2020-01-01T10:00:00+08:00",
                    "registration_end": "2999-01-01T10:00:00+08:00",
                    "registration_status": "not_started",
                },
                {
                    "name": "闺蜜组",
                    "distance_km": 21.0975,
                    "participant_limit": 2000,
                    "registration_start": "2020-01-01T10:00:00+08:00",
                    "registration_end": "2999-01-01T10:00:00+08:00",
                    "registration_status": "closed",
                },
            ],
        )
    )
    gaps = research_module.ResearchService._normalize_draft(draft, [])

    assert [item.registration_status for item in draft.event.categories] == ["open", "open"]
    assert [item.participant_limit for item in draft.event.categories] == [8000, 2000]
    assert not any("整场口径" in item for item in gaps), gaps
    assert not any("起终点" in item for item in gaps), gaps
