"""赛事与项目的请求/响应模型。"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

EventStatus = Literal["upcoming", "ongoing", "completed", "postponed", "cancelled"]
VerificationStatus = Literal["official_confirmed", "pending", "possibly_outdated"]
RegistrationStatus = Literal["not_started", "open", "closed", "draw_pending", "completed"]


class NearbyPlace(BaseModel):
    """已核对的周边信息；距离仅在有可信来源时填写。

    kind：
    - hotel     住（起点/终点附近的酒店）
    - food      吃
    - transport 怎么到（高铁站、地铁口、官方接驳车）
    - sightseeing 顺路逛（公园、老街、博物馆）
    """

    kind: Literal["hotel", "food", "transport", "sightseeing"]
    anchor: Literal["start", "finish"]
    category_name: str | None = Field(default=None, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    address: str | None = Field(default=None, max_length=250)
    distance_m: int | None = Field(default=None, ge=0, le=50000)
    source_url: str = Field(min_length=12, max_length=500)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("source_url")
    @classmethod
    def https_source(cls, value: str) -> str:
        import ipaddress
        from urllib.parse import urlsplit

        parsed = urlsplit(value.strip())
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("周边信息来源必须是 HTTPS 网页")
        if parsed.hostname == "localhost" or parsed.hostname.endswith(".local"):
            raise ValueError("周边信息来源不能是本机或内网")
        try:
            address = ipaddress.ip_address(parsed.hostname)
        except ValueError:
            address = None  # 普通域名，无需在录入时发起 DNS 查询
        if address is not None and not address.is_global:
            raise ValueError("周边信息来源不能是本机或内网")
        return value.strip()

# 管理侧习惯写作 pending_verification；数据库/App 端沿用 pending，这里统一归一化
VERIFICATION_STATUS_ALIASES = {"pending_verification": "pending"}


def _normalize_verification_status(value: object) -> object:
    if isinstance(value, str):
        candidate = value.strip()
        return VERIFICATION_STATUS_ALIASES.get(candidate, candidate)
    return value



class CategoryBase(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    distance_km: float = Field(ge=0, le=1000)
    registration_fee: float | None = Field(default=None, ge=0)
    participant_limit: int | None = Field(default=None, ge=0)
    registration_start: datetime | None = None
    registration_end: datetime | None = None
    registration_status: RegistrationStatus | None = None
    route_data: Any | None = None
    start_venue: str | None = Field(default=None, max_length=200)
    finish_venue: str | None = Field(default=None, max_length=200)
    start_latitude: float | None = Field(default=None, ge=-90, le=90)
    start_longitude: float | None = Field(default=None, ge=-180, le=180)
    finish_latitude: float | None = Field(default=None, ge=-90, le=90)
    finish_longitude: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def check_registration_window(self) -> "CategoryBase":
        if (
            self.registration_start is not None
            and self.registration_end is not None
            and self.registration_start > self.registration_end
        ):
            raise ValueError("报名开始时间不能晚于报名结束时间")
        return self


class CategoryCreate(CategoryBase):
    pass


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    distance_km: float | None = Field(default=None, ge=0, le=1000)
    registration_fee: float | None = Field(default=None, ge=0)
    participant_limit: int | None = Field(default=None, ge=0)
    registration_start: datetime | None = None
    registration_end: datetime | None = None
    registration_status: RegistrationStatus | None = None
    route_data: Any | None = None
    start_venue: str | None = Field(default=None, max_length=200)
    finish_venue: str | None = Field(default=None, max_length=200)
    start_latitude: float | None = Field(default=None, ge=-90, le=90)
    start_longitude: float | None = Field(default=None, ge=-180, le=180)
    finish_latitude: float | None = Field(default=None, ge=-90, le=90)
    finish_longitude: float | None = Field(default=None, ge=-180, le=180)


class CategoryRead(CategoryBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    event_id: uuid.UUID
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None = None
    sync_version: int


class EventBase(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    province: str | None = Field(default=None, max_length=64)
    city: str = Field(min_length=1, max_length=64)
    venue: str | None = Field(default=None, max_length=200)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    start_date: date | None = None
    end_date: date | None = None
    organizer: str | None = Field(default=None, max_length=200)
    cover_image: str | None = Field(default=None, max_length=500)
    official_url: str | None = Field(default=None, max_length=500)
    registration_url: str | None = Field(default=None, max_length=500)
    description: str | None = Field(default=None, max_length=5000)
    nearby_places: list[NearbyPlace] = Field(default_factory=list, max_length=40)
    registration_start: datetime | None = None
    registration_end: datetime | None = None
    event_status: EventStatus = "upcoming"
    verification_status: VerificationStatus = "pending"
    source: str | None = Field(default=None, max_length=64)
    source_name: str | None = Field(default=None, max_length=200)
    source_url: str | None = Field(default=None, max_length=500)
    is_custom: bool = False

    @field_validator("name", "city")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("不能为空")
        return trimmed

    @field_validator("verification_status", mode="before")
    @classmethod
    def normalize_verification_status(cls, value: object) -> object:
        return _normalize_verification_status(value)

    @field_validator("description", "source_name")
    @classmethod
    def blank_to_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None

    @model_validator(mode="after")
    def check_date_range(self) -> "EventBase":
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("比赛开始日期不能晚于结束日期")
        if (
            self.registration_start is not None
            and self.registration_end is not None
            and self.registration_start > self.registration_end
        ):
            raise ValueError("报名开始时间不能晚于报名结束时间")
        return self



class EventCreate(EventBase):
    categories: list[CategoryCreate] = Field(default_factory=list)


class EventUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    province: str | None = Field(default=None, max_length=64)
    city: str | None = Field(default=None, min_length=1, max_length=64)
    venue: str | None = Field(default=None, max_length=200)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    start_date: date | None = None
    end_date: date | None = None
    organizer: str | None = Field(default=None, max_length=200)
    cover_image: str | None = Field(default=None, max_length=500)
    official_url: str | None = Field(default=None, max_length=500)
    registration_url: str | None = Field(default=None, max_length=500)
    description: str | None = Field(default=None, max_length=5000)
    nearby_places: list[NearbyPlace] | None = Field(default=None, max_length=40)
    registration_start: datetime | None = None
    registration_end: datetime | None = None
    event_status: EventStatus | None = None
    verification_status: VerificationStatus | None = None
    source: str | None = Field(default=None, max_length=64)
    source_name: str | None = Field(default=None, max_length=200)
    source_url: str | None = Field(default=None, max_length=500)
    is_custom: bool | None = None

    @field_validator("verification_status", mode="before")
    @classmethod
    def normalize_verification_status(cls, value: object) -> object:
        return _normalize_verification_status(value)

    @field_validator("description", "source_name")
    @classmethod
    def blank_to_none(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None

    @model_validator(mode="after")
    def check_registration_window(self) -> "EventUpdate":
        if (
            self.registration_start is not None
            and self.registration_end is not None
            and self.registration_start > self.registration_end
        ):
            raise ValueError("报名开始时间不能晚于报名结束时间")
        return self



class EventRead(EventBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None = None
    last_verified_at: datetime | None = None
    sync_version: int


class EventDetail(EventRead):
    categories: list[CategoryRead] = Field(default_factory=list)


class EventListResponse(BaseModel):
    items: list[EventDetail]
    total: int
    page: int
    page_size: int
    has_more: bool


class SyncItem(BaseModel):
    event: EventRead
    categories: list[CategoryRead]
    deleted: bool


class SyncResponse(BaseModel):
    items: list[SyncItem]
    page_size: int
    returned: int
    has_more: bool
    # 本期页面的游标；下一页把它原样带回即可（updated_since + updated_after_id）
    next_updated_since: int | None
    next_updated_after_id: uuid.UUID | None
    cursor: str | None
    server_time: datetime
