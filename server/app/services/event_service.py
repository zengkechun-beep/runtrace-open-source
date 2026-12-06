"""服务层：赛事业务编排（API 路由不写 SQL、不直接操作模型）。"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError
from app.models.event import Event, RaceCategory
from app.repositories.category_repository import CategoryRepository
from app.repositories.event_repository import EventRepository

# 核实状态语义：只有人工核实动作才写 last_verified_at
VERIFIED_STATUSES = ("official_confirmed", "possibly_outdated")


def utcnow() -> datetime:
    return datetime.now(tz=timezone.utc)


class EventService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.events = EventRepository(session)
        self.categories = CategoryRepository(session)

    # ---------- 查询 ----------

    def list_events(self, **filters) -> tuple[list[Event], int]:
        return self.events.list(**filters)

    def list_cities(self, province: str | None = None) -> list[str]:
        return self.events.list_cities(province)

    def get_event(self, event_id: uuid.UUID, *, include_deleted: bool = False) -> Event:
        event = self.events.get(event_id, include_deleted=include_deleted)
        if event is None:
            raise NotFoundError(f"赛事不存在：{event_id}")
        return event

    # ---------- 写入 ----------

    def create_event(self, payload: dict, categories: list[dict] | None = None) -> Event:
        status = payload.get("verification_status") or "pending"
        if status in VERIFIED_STATUSES:
            # 新增时直接标记为已核实，等价于一次人工核实动作
            payload["last_verified_at"] = utcnow()
        event = self.events.create(payload)
        for category_payload in categories or []:
            self.categories.create(event, category_payload)
        self.session.commit()
        return self.get_event(event.id)

    def update_event(self, event_id: uuid.UUID, payload: dict) -> Event:
        event = self.get_event(event_id)
        if not payload:
            return event

        # 核实状态发生变化才刷新核实时间；改名称/简介等普通编辑不会刷新
        if "verification_status" in payload:
            new_status = payload["verification_status"]
            if new_status != event.verification_status:
                payload["last_verified_at"] = (
                    utcnow() if new_status in VERIFIED_STATUSES else None
                )

        self.events.update(event, payload)
        self.session.commit()
        return self.get_event(event_id)

    def verify_event(self, event_id: uuid.UUID, verification_status: str) -> Event:
        """显式的人工核实动作：即使状态未变，也刷新 last_verified_at。"""

        if verification_status not in (
            "official_confirmed",
            "pending",
            "possibly_outdated",
        ):
            raise ConflictError(f"不支持的核实状态：{verification_status}")
        event = self.get_event(event_id)
        event.verification_status = verification_status
        event.last_verified_at = (
            utcnow() if verification_status in VERIFIED_STATUSES else None
        )
        self.events.update(event, {})
        self.session.commit()
        return self.get_event(event_id)

    def delete_event(self, event_id: uuid.UUID) -> Event:
        """停用赛事：软删除，客户端收到后只标记删除，不会级联删除用户个人数据。"""

        event = self.get_event(event_id)
        if event.deleted_at is not None:
            raise ConflictError(f"赛事已停用：{event_id}")
        self.events.soft_delete(event)
        # 项目一并标记删除，保证客户端项目列表与赛事状态一致
        for category in self.categories.list_for_event(event_id):
            self.categories.soft_delete(category)
        self.session.commit()
        return self.get_event(event_id, include_deleted=True)

    def restore_event(self, event_id: uuid.UUID) -> Event:
        event = self.get_event(event_id, include_deleted=True)
        self.events.restore(event)
        self.session.commit()
        return self.get_event(event_id)

    # ---------- 项目 ----------

    def list_categories(self, event_id: uuid.UUID) -> list[RaceCategory]:
        self.get_event(event_id, include_deleted=True)
        return self.categories.list_for_event(event_id)

    def add_category(self, event_id: uuid.UUID, payload: dict) -> RaceCategory:
        event = self.get_event(event_id)
        if event.deleted_at is not None:
            raise ConflictError("赛事已停用，不能新增项目")
        category = self.categories.create(event, payload)
        self.session.commit()
        return category

    def update_category(self, category_id: uuid.UUID, payload: dict) -> RaceCategory:
        category = self.categories.get(category_id)
        if category is None:
            raise NotFoundError(f"赛事项目不存在：{category_id}")
        if not payload:
            return category
        self.categories.update(category, payload)
        self.session.commit()
        return category

    def delete_category(self, category_id: uuid.UUID) -> RaceCategory:
        category = self.categories.get(category_id)
        if category is None:
            raise NotFoundError(f"赛事项目不存在：{category_id}")
        self.categories.soft_delete(category)
        self.session.commit()
        return category
