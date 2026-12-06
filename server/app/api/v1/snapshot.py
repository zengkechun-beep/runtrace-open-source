"""数据快照接口。"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.schemas.snapshot import SnapshotResponse
from app.services.snapshot_service import SnapshotService

router = APIRouter(prefix="/snapshot", tags=["snapshot"])


@router.get(
    "",
    response_model=SnapshotResponse,
    summary="全量数据快照（电脑不在线时手机靠它更新）",
)
def read_snapshot(db: Session = Depends(get_db)) -> SnapshotResponse:
    return SnapshotService(db).build()
