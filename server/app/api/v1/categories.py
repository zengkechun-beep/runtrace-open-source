"""赛事项目接口（写入需要管理密钥）。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.security import require_admin_key
from app.schemas.event import CategoryRead, CategoryUpdate
from app.services.event_service import EventService

router = APIRouter(prefix="/categories", tags=["categories"])


@router.put(
    "/{category_id}",
    response_model=CategoryRead,
    dependencies=[Depends(require_admin_key)],
    summary="修改赛事项目（需要管理密钥）",
)
def update_category(
    category_id: uuid.UUID, payload: CategoryUpdate, db: Session = Depends(get_db)
) -> CategoryRead:
    data = payload.model_dump(exclude_unset=True)
    category = EventService(db).update_category(category_id, data)
    return CategoryRead.model_validate(category)


@router.delete(
    "/{category_id}",
    response_model=CategoryRead,
    dependencies=[Depends(require_admin_key)],
    summary="删除赛事项目（需要管理密钥）",
)
def delete_category(category_id: uuid.UUID, db: Session = Depends(get_db)) -> CategoryRead:
    category = EventService(db).delete_category(category_id)
    return CategoryRead.model_validate(category)
