"""管理后台专用 Schema：列表/详情/核实动作。

与公开 Schema 的区别：
- 列表带项目统计（`category_count`、`project_labels`），便于后台一眼看出赛事规模；
- 详情允许返回已软删除的项目（`include_deleted_categories`），便于排查；
- 核实动作把「核实状态 + 核实时间」绑在同一个显式接口里，避免普通编辑误刷核实时间。
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.event import (
    CategoryRead,
    EventDetail,
    _normalize_verification_status,
)

VerificationStatus = Literal["official_confirmed", "pending", "possibly_outdated"]


class AdminEventListItem(BaseModel):
    """后台列表项：赛事基础字段 + 项目统计。"""

    id: uuid.UUID
    name: str
    province: str | None = None
    city: str
    venue: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    event_status: str
    verification_status: str
    source: str | None = None
    source_name: str | None = None
    last_verified_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None = None
    sync_version: int
    category_count: int = 0
    project_labels: list[str] = Field(default_factory=list)


class AdminEventListResponse(BaseModel):
    items: list[AdminEventListItem]
    total: int
    page: int
    page_size: int
    has_more: bool


class AdminEventDetail(EventDetail):
    """后台详情：在公开详情基础上允许包含软删除项目。"""

    deleted_category_count: int = 0


class CategoryAdminRead(CategoryRead):
    """后台项目视图：显式带上软删除标记，前端据此展示「已停用」。"""


class VerificationUpdate(BaseModel):
    verification_status: VerificationStatus
    note: str | None = Field(default=None, max_length=500)

    @field_validator("verification_status", mode="before")
    @classmethod
    def normalize_verification_status(cls, value: object) -> object:
        return _normalize_verification_status(value)
