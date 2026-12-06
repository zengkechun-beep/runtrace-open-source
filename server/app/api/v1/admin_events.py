"""管理后台接口：赛事管理列表/详情/项目查看/核实动作。

约定：
- 全部接口都需要 `X-Admin-Key`（复用 `require_admin_key`，不引入账号体系）；
- 赛事与项目的新增/修改/删除继续复用 `/api/v1/events`、`/api/v1/categories`，
  这里只提供后台需要的「统计列表 + 详情 + 核实」视图，避免出现两套写入逻辑；
- 公开查询与同步接口不受本模块影响。
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.security import require_admin_key
from app.schemas.admin import (
    AdminEventDetail,
    AdminEventListResponse,
    CategoryAdminRead,
    VerificationUpdate,
)
from app.services.admin_event_service import AdminEventService

router = APIRouter(
    prefix="/admin/events",
    tags=["admin"],
    dependencies=[Depends(require_admin_key)],
)


def _service(db: Session) -> AdminEventService:
    return AdminEventService(db)


def _normalize_status(value: str | None) -> str | None:
    """筛选参数同样接受管理侧写法 pending_verification。"""

    if value is None:
        return None
    candidate = value.strip()
    return "pending" if candidate == "pending_verification" else candidate


@router.get("", response_model=AdminEventListResponse, summary="管理端赛事列表")
def list_events(
    keyword: str | None = Query(default=None, max_length=64),
    city: str | None = Query(default=None, max_length=64),
    province: str | None = Query(default=None, max_length=64),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    event_status: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    source: str | None = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    include_deleted: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> AdminEventListResponse:
    items, total = _service(db).list_events(
        keyword=keyword,
        city=city,
        province=province,
        date_from=date_from,
        date_to=date_to,
        event_status=event_status,
        verification_status=_normalize_status(verification_status),
        source=source,
        page=page,
        page_size=page_size,
        include_deleted=include_deleted,
    )
    return AdminEventListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        has_more=page * page_size < total,
    )


@router.get("/{event_id}", response_model=AdminEventDetail, summary="管理端赛事详情")
def get_event(
    event_id: uuid.UUID,
    include_deleted: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> AdminEventDetail:
    return _service(db).get_detail(event_id, include_deleted=include_deleted)


@router.get(
    "/{event_id}/categories",
    response_model=list[CategoryAdminRead],
    summary="管理端赛事项目列表（含已停用项目）",
)
def list_categories(
    event_id: uuid.UUID, db: Session = Depends(get_db)
) -> list[CategoryAdminRead]:
    return _service(db).list_categories(event_id)


@router.post(
    "/{event_id}/verification",
    response_model=AdminEventDetail,
    summary="人工核实赛事（刷新最后核实时间）",
)
def verify_event(
    event_id: uuid.UUID, payload: VerificationUpdate, db: Session = Depends(get_db)
) -> AdminEventDetail:
    return _service(db).verify(event_id, payload)
