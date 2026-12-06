"""管理端服务层：列表统计、后台详情、核实动作。

职责边界：
- 复用 `EventService` 的写入/查询逻辑，不重复实现赛事 CRUD；
- 只补充后台需要的「统计字段」与「核实动作」两件事；
- 项目删除仍沿用软删除语义（服务端一律软删除，App 依据本地引用决定是否清理）。
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.core.errors import ValidationFailedError
from app.models.event import Event, RaceCategory
from app.schemas.admin import (
    AdminEventDetail,
    AdminEventListItem,
    CategoryAdminRead,
    VerificationUpdate,
)
from app.services.event_service import EventService
from app.services.serializers import category_to_read


def _distance_label(distance_km: float) -> str:
    """把距离映射成后台列表用的短标签（只做展示，不参与业务判断）。"""

    if 42.0 <= distance_km < 43.0:
        return "全马"
    if 21.0 <= distance_km < 22.0:
        return "半马"
    if 9.5 <= distance_km < 10.5:
        return "10公里"
    if 4.5 <= distance_km < 5.5:
        return "5公里"
    return f"{distance_km:g}公里"


def _active_categories_of(event: Event) -> list[RaceCategory]:
    return [item for item in event.categories if item.deleted_at is None]


class AdminEventService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.events = EventService(session)

    # ---------- 列表 ----------

    def list_events(self, **filters: Any) -> tuple[list[AdminEventListItem], int]:
        rows, total = self.events.list_events(**filters)
        return [self._to_list_item(event) for event in rows], total

    def _to_list_item(self, event: Event) -> AdminEventListItem:
        categories = _active_categories_of(event)
        return AdminEventListItem(
            id=event.id,
            name=event.name,
            province=event.province,
            city=event.city,
            venue=event.venue,
            start_date=event.start_date,
            end_date=event.end_date,
            event_status=event.event_status,
            verification_status=event.verification_status,
            source=event.source,
            source_name=event.source_name,
            last_verified_at=event.last_verified_at,
            created_at=event.created_at,
            updated_at=event.updated_at,
            deleted_at=event.deleted_at,
            sync_version=int(event.sync_version),
            category_count=len(categories),
            project_labels=[_distance_label(item.distance_km) for item in categories],
        )

    # ---------- 详情 ----------

    def get_detail(
        self, event_id: uuid.UUID, *, include_deleted: bool = False
    ) -> AdminEventDetail:
        event = self.events.get_event(event_id, include_deleted=include_deleted)
        active = [category_to_read(item) for item in _active_categories_of(event)]
        all_categories = [
            CategoryAdminRead.model_validate(item)
            for item in sorted(event.categories, key=lambda item: (-item.distance_km, item.name))
        ]
        detail = AdminEventDetail.model_validate(event)
        detail.categories = active
        detail.deleted_category_count = len(all_categories) - len(active)
        return detail

    def list_categories(self, event_id: uuid.UUID) -> list[CategoryAdminRead]:
        event = self.events.get_event(event_id, include_deleted=True)
        return [
            CategoryAdminRead.model_validate(item)
            for item in sorted(event.categories, key=lambda item: (-item.distance_km, item.name))
        ]

    # ---------- 核实动作 ----------

    def verify(self, event_id: uuid.UUID, payload: VerificationUpdate) -> AdminEventDetail:
        if payload.note is not None and not payload.note.strip():
            raise ValidationFailedError("核实备注不能为空白字符串")
        self.events.verify_event(event_id, payload.verification_status)
        return self.get_detail(event_id)
