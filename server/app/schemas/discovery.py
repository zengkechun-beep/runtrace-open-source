"""赛事发现与人工发布的管理端请求/响应。"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.event import EventCreate, EventStatus, NearbyPlace


class ScanRequest(BaseModel):
    url: str = Field(min_length=12, max_length=500)
    source_name: str = Field(min_length=1, max_length=200)


class CandidateCreate(BaseModel):
    """经 AI 在站外核对后登记的线索；仍须完成草稿和人工审核。"""

    url: str = Field(min_length=12, max_length=500)
    source_name: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)
    city: str | None = Field(default=None, max_length=64)
    start_date: date | None = None
    description: str | None = Field(default=None, max_length=2000)


class SourceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    url: str
    name: str
    enabled: bool
    last_scanned_at: datetime | None
    last_error: str | None


class SourceEnabled(BaseModel):
    enabled: bool


class CandidateRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    url: str
    source_name: str
    name: str
    city: str | None
    start_date: date | None
    description: str | None
    proposal: dict | None
    evidence: list[dict] | None
    status: Literal["pending", "rejected", "published"]
    review_note: str | None
    reviewed_at: datetime | None
    published_event_id: uuid.UUID | None
    created_at: datetime


class CandidateList(BaseModel):
    items: list[CandidateRead]
    total: int


class ScanResult(BaseModel):
    found: int
    added: int
    candidates: CandidateList


class RejectRequest(BaseModel):
    note: str = Field(min_length=1, max_length=500)


class EvidenceItem(BaseModel):
    url: str = Field(min_length=12, max_length=500)
    kind: Literal["organizer", "government", "association", "media"]
    summary: str = Field(min_length=5, max_length=500)

    @field_validator("url")
    @classmethod
    def require_public_link(cls, value: str) -> str:
        """接受公开网页的 http 与 https（广东不少官方站点仍是 http）。

        真正的抓取仍单独限制为 https:443；这里只拦非网页协议、内网和带账号密码的链接。
        """

        from app.core.errors import ValidationFailedError
        from app.core.urls import public_web_url

        try:
            return public_web_url(value)
        except ValidationFailedError as error:
            raise ValueError(str(error)) from error


class ReviewDraft(BaseModel):
    event: EventCreate
    evidence: list[EvidenceItem] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def require_complete_event(self) -> "ReviewDraft":
        if self.event.start_date is None or not self.event.categories:
            raise ValueError("草稿必须包含比赛日期和至少一个已核实的项目")
        # 官网/公告地址在发布时才强制（见 DiscoveryService.publish_reviewed）：
        # 允许先存草稿，让审核人看到"缺官网"而不是让草稿整体存不进来。
        if not any(item.kind in ("organizer", "government", "association") for item in self.evidence):
            raise ValueError("至少需要一条主办方、政府或协会的一手证据")
        return self


class ReviewApproval(BaseModel):
    confirmed: bool = False


class NearbyDraftWrite(BaseModel):
    places: list[NearbyPlace] = Field(min_length=1, max_length=40)


class NearbyDraftRead(BaseModel):
    id: uuid.UUID
    event_id: uuid.UUID
    event_name: str
    city: str
    places: list[NearbyPlace]
    status: Literal["pending", "published", "rejected"]
    created_at: datetime


class NearbyReject(BaseModel):
    note: str = Field(min_length=1, max_length=500)


class PublishRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    province: str | None = Field(default=None, max_length=64)
    city: str = Field(min_length=1, max_length=64)
    start_date: date
    event_status: EventStatus
    official_url: str = Field(min_length=12, max_length=500)
    review_note: str = Field(min_length=1, max_length=500)
    confirmed: bool = False
