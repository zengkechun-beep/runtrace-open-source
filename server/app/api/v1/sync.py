"""增量同步接口。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.config import get_settings
from app.core.errors import ValidationFailedError
from app.schemas.event import SyncResponse
from app.services.sync_service import SyncService

router = APIRouter(prefix="/sync", tags=["sync"])


@router.get(
    "/events",
    response_model=SyncResponse,
    summary="增量同步赛事（游标 = sync_version + id）",
)
def sync_events(
    updated_since: int = Query(default=0, ge=0, description="上次同步到的 sync_version"),
    updated_after_id: uuid.UUID | None = Query(default=None, description="同一版本内的续传游标"),
    page_size: int = Query(default=50, ge=1, le=500),
    db: Session = Depends(get_db),
) -> SyncResponse:
    settings = get_settings()
    if page_size > settings.sync_max_page_size:
        raise ValidationFailedError(
            f"page_size 不能超过 {settings.sync_max_page_size}",
            details={"page_size": page_size, "max": settings.sync_max_page_size},
        )
    return SyncService(db).sync_events(
        updated_since=updated_since,
        updated_after_id=updated_after_id,
        page_size=page_size,
    )
