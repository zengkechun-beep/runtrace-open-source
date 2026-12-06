"""仓储层：赛事读写。"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event, RaceCategory

DISTANCE_RANGES: dict[str, tuple[float, float]] = {
    "marathon": (42.0, 43.0),
    "half_marathon": (21.0, 22.0),
    "ten_k": (9.5, 10.5),
    "five_k": (4.5, 5.5),
}


def utcnow() -> datetime:
    return datetime.now(tz=timezone.utc)


class EventRepository:
    """赛事数据访问。所有过滤条件都通过参数绑定，不拼接用户输入。"""

    def __init__(self, session: Session) -> None:
        self.session = session

    # ---------- 查询 ----------

    def _base_query(self, include_deleted: bool) -> Select[tuple[Event]]:
        query = select(Event)
        if not include_deleted:
            query = query.where(Event.deleted_at.is_(None))
        return query

    def get(self, event_id: uuid.UUID, *, include_deleted: bool = False) -> Event | None:
        query = self._base_query(include_deleted).where(Event.id == event_id)
        query = query.options(selectinload(Event.categories))
        return self.session.execute(query).scalar_one_or_none()

    def list(
        self,
        *,
        city: str | None = None,
        province: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        distance: str | None = None,
        registration_status: str | None = None,
        keyword: str | None = None,
        event_status: str | None = None,
        verification_status: str | None = None,
        source: str | None = None,
        page: int = 1,
        page_size: int = 20,
        include_deleted: bool = False,
    ) -> tuple[list[Event], int]:
        query = self._base_query(include_deleted)

        if city:
            query = query.where(Event.city == city)
        if province:
            query = query.where(Event.province == province)
        if date_from:
            query = query.where(Event.start_date.is_not(None), Event.start_date >= date_from)
        if date_to:
            query = query.where(Event.start_date.is_not(None), Event.start_date <= date_to)
        if event_status:
            query = query.where(Event.event_status == event_status)
        if verification_status:
            query = query.where(Event.verification_status == verification_status)
        if source:
            query = query.where(Event.source == source)
        if keyword:
            query = query.where(Event.name.ilike(f"%{keyword.strip()}%"))
        if distance or registration_status:
            subquery = select(RaceCategory.event_id).where(RaceCategory.deleted_at.is_(None))
            if distance == "other":
                excluded = list(DISTANCE_RANGES.values())
                conditions = []
                for low, high in excluded:
                    conditions.append(
                        (RaceCategory.distance_km >= low) & (RaceCategory.distance_km < high)
                    )
                subquery = subquery.where(~or_(*conditions))
            elif distance:
                low, high = DISTANCE_RANGES[distance]
                subquery = subquery.where(
                    RaceCategory.distance_km >= low, RaceCategory.distance_km < high
                )
            if registration_status:
                subquery = subquery.where(RaceCategory.registration_status == registration_status)
            query = query.where(Event.id.in_(subquery))

        total = self.session.execute(
            select(func.count()).select_from(query.subquery())
        ).scalar_one()

        query = (
            query.options(selectinload(Event.categories))
            .order_by(Event.start_date.asc().nulls_last(), Event.created_at.asc(), Event.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        rows = list(self.session.execute(query).scalars().all())
        return rows, int(total)

    def list_cities(self, province: str | None = None) -> list[str]:
        query = select(Event.city).where(Event.deleted_at.is_(None), Event.city.is_not(None))
        if province:
            query = query.where(Event.province == province)
        rows = self.session.execute(query.distinct().order_by(Event.city)).scalars().all()
        return [row for row in rows if row]

    # ---------- 写入 ----------

    def create(self, payload: dict[str, Any]) -> Event:
        event = Event(**payload)
        self.session.add(event)
        self.session.flush()
        return event

    def update(self, event: Event, payload: dict[str, Any]) -> Event:
        for key, value in payload.items():
            setattr(event, key, value)
        event.updated_at = utcnow()
        self.session.flush()
        return event

    def soft_delete(self, event: Event) -> Event:
        event.deleted_at = utcnow()
        event.updated_at = utcnow()
        self.session.flush()
        return event

    def restore(self, event: Event) -> Event:
        event.deleted_at = None
        event.updated_at = utcnow()
        self.session.flush()
        return event
