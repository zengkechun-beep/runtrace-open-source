"""服务层：全量数据快照。"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event
from app.repositories.sync_repository import SyncRepository
from app.schemas.event import CategoryRead, EventRead, SyncItem
from app.schemas.snapshot import SnapshotResponse


def canonical_items_json(items: list[SyncItem]) -> str:
    """快照正文的规范 JSON：键排序、无多余空白，保证同一数据得到同一 sha256。"""

    payload = [item.model_dump(mode="json") for item in items]
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


class SnapshotService:
    """生成完整快照：全部赛事（含墓碑）+ 未删除的项目。"""

    def __init__(self, session: Session) -> None:
        self.session = session

    def build(self) -> SnapshotResponse:
        rows = (
            self.session.execute(
                select(Event)
                .options(selectinload(Event.categories))
                .order_by(Event.sync_version.asc(), Event.id.asc())
            )
            .scalars()
            .all()
        )

        items: list[SyncItem] = []
        for event in rows:
            categories = [
                CategoryRead.model_validate(category)
                for category in sorted(
                    (item for item in event.categories if item.deleted_at is None),
                    key=lambda item: (-item.distance_km, item.name),
                )
            ]
            items.append(
                SyncItem(
                    event=EventRead.model_validate(event),
                    categories=categories,
                    deleted=event.deleted_at is not None,
                )
            )

        digest = hashlib.sha256(canonical_items_json(items).encode("utf-8")).hexdigest()
        version = int(SyncRepository(self.session).current_max_version() or 0)

        return SnapshotResponse(
            version=version,
            generated_at=datetime.now(tz=timezone.utc),
            total=len(items),
            sha256=digest,
            items=items,
        )
