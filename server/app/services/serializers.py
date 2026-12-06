"""ORM → Pydantic 的统一序列化：默认只暴露未删除的项目。"""

from __future__ import annotations

from app.models.event import Event, RaceCategory
from app.schemas.event import CategoryRead, EventDetail, EventRead


def sort_categories(categories) -> list[RaceCategory]:
    return sorted(categories, key=lambda item: (-item.distance_km, item.name))


def category_to_read(category: RaceCategory) -> CategoryRead:
    return CategoryRead.model_validate(category)


def active_categories(event: Event, *, include_deleted: bool = False) -> list[CategoryRead]:
    return [
        category_to_read(item)
        for item in sort_categories(event.categories)
        if include_deleted or item.deleted_at is None
    ]


def event_to_read(event: Event) -> EventRead:
    """列表/删除响应：不含项目。"""

    return EventRead.model_validate(event)


def event_to_detail(event: Event, *, include_deleted_categories: bool = False) -> EventDetail:
    """详情（以及列表项）：含未删除的项目，按距离降序、名称升序。"""

    payload = EventDetail.model_validate(event)
    payload.categories = active_categories(event, include_deleted=include_deleted_categories)
    return payload
