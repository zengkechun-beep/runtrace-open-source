"""仓储层：赛事项目读写。"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.event import Event, RaceCategory


def utcnow() -> datetime:
    return datetime.now(tz=timezone.utc)


class CategoryRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def get(self, category_id: uuid.UUID, *, include_deleted: bool = False) -> RaceCategory | None:
        query = select(RaceCategory).where(RaceCategory.id == category_id)
        if not include_deleted:
            query = query.where(RaceCategory.deleted_at.is_(None))
        return self.session.execute(query).scalar_one_or_none()

    def list_for_event(self, event_id: uuid.UUID, *, include_deleted: bool = False) -> list[RaceCategory]:
        query = (
            select(RaceCategory)
            .where(RaceCategory.event_id == event_id)
            .order_by(RaceCategory.distance_km.desc(), RaceCategory.name.asc())
        )
        if not include_deleted:
            query = query.where(RaceCategory.deleted_at.is_(None))
        return list(self.session.execute(query).scalars().all())

    def create(self, event: Event, payload: dict[str, Any]) -> RaceCategory:
        category = RaceCategory(event_id=event.id, **payload)
        self.session.add(category)
        self.session.flush()
        return category

    def update(self, category: RaceCategory, payload: dict[str, Any]) -> RaceCategory:
        for key, value in payload.items():
            setattr(category, key, value)
        category.updated_at = utcnow()
        self.session.flush()
        return category

    def soft_delete(self, category: RaceCategory) -> RaceCategory:
        category.deleted_at = utcnow()
        category.updated_at = utcnow()
        self.session.flush()
        return category
