"""赛事管理接口（读取公开，写入需要管理密钥）。"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.errors import ValidationFailedError
from app.core.security import require_admin_key
from app.schemas.event import (
    CategoryCreate,
    CategoryRead,
    CategoryUpdate,
    EventCreate,
    EventDetail,
    EventListResponse,
    EventRead,
    EventUpdate,
)
from app.services.event_service import EventService
from app.services.serializers import event_to_detail, event_to_read

router = APIRouter(prefix="/events", tags=["events"])


def _service(db: Session) -> EventService:
    return EventService(db)


@router.get("", response_model=EventListResponse, summary="获取赛事列表")
def list_events(
    city: str | None = Query(default=None, max_length=64),
    province: str | None = Query(default=None, max_length=64),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    distance: str | None = Query(
        default=None,
        description="marathon / half_marathon / ten_k / five_k / other",
    ),
    registration_status: str | None = Query(default=None),
    event_status: str | None = Query(default=None),
    keyword: str | None = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=200),
    include_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> EventListResponse:
    service = _service(db)
    rows, total = service.list_events(
        city=city,
        province=province,
        date_from=date_from,
        date_to=date_to,
        distance=distance,
        registration_status=registration_status,
        event_status=event_status,
        keyword=keyword,
        page=page,
        page_size=page_size,
        include_deleted=include_deleted,
    )
    return EventListResponse(
        items=[event_to_detail(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
        has_more=page * page_size < total,
    )


@router.get("/cities", response_model=list[str], summary="获取赛事覆盖城市")
def list_cities(
    province: str | None = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
) -> list[str]:
    return _service(db).list_cities(province)


@router.get("/{event_id}", response_model=EventDetail, summary="获取赛事详情（含全部项目）")
def get_event(
    event_id: uuid.UUID,
    include_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> EventDetail:
    event = _service(db).get_event(event_id, include_deleted=include_deleted)
    return event_to_detail(event, include_deleted_categories=include_deleted)


@router.post(
    "",
    response_model=EventDetail,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_admin_key)],
    summary="新增赛事（需要管理密钥）",
)
def create_event(payload: EventCreate, db: Session = Depends(get_db)) -> EventDetail:
    data = payload.model_dump(exclude={"categories"})
    categories = [item.model_dump() for item in payload.categories]
    event = _service(db).create_event(data, categories)
    return event_to_detail(event)


@router.put(
    "/{event_id}",
    response_model=EventDetail,
    dependencies=[Depends(require_admin_key)],
    summary="修改赛事（需要管理密钥）",
)
def update_event(
    event_id: uuid.UUID, payload: EventUpdate, db: Session = Depends(get_db)
) -> EventDetail:
    if "nearby_places" in payload.model_fields_set:
        raise ValidationFailedError("已发布赛事的周边资料必须走独立草稿审核")
    data = payload.model_dump(exclude_unset=True, exclude_none=False)
    event = _service(db).update_event(event_id, data)
    return event_to_detail(event)


@router.delete(
    "/{event_id}",
    response_model=EventRead,
    dependencies=[Depends(require_admin_key)],
    summary="删除（停用）赛事（需要管理密钥）",
)
def delete_event(event_id: uuid.UUID, db: Session = Depends(get_db)) -> EventRead:
    event = _service(db).delete_event(event_id)
    return event_to_read(event)


@router.post(
    "/{event_id}/categories",
    response_model=CategoryRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_admin_key)],
    summary="新增赛事项目（需要管理密钥）",
)
def create_category(
    event_id: uuid.UUID, payload: CategoryCreate, db: Session = Depends(get_db)
) -> CategoryRead:
    category = _service(db).add_category(event_id, payload.model_dump())
    return CategoryRead.model_validate(category)
