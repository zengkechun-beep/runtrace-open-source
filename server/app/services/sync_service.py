"""服务层：增量同步。"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.repositories.sync_repository import SyncRepository
from app.schemas.event import CategoryRead, EventRead, SyncItem, SyncResponse


class SyncService:
    """按 (sync_version, id) 游标返回赛事及其项目，支持分页与断点续传。"""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.repository = SyncRepository(session)

    def sync_events(
        self,
        *,
        updated_since: int,
        updated_after_id: uuid.UUID | None,
        page_size: int,
    ) -> SyncResponse:
        rows = self.repository.fetch_page(
            updated_since=updated_since,
            updated_after_id=updated_after_id,
            page_size=page_size,
        )

        has_more = len(rows) > page_size
        page_rows = rows[:page_size]

        items: list[SyncItem] = []
        for event in page_rows:
            event_payload = EventRead.model_validate(event)
            categories = [
                CategoryRead.model_validate(category)
                for category in sorted(
                    (item for item in event.categories if item.deleted_at is None),
                    key=lambda item: (-item.distance_km, item.name),
                )
            ]
            items.append(
                SyncItem(
                    event=event_payload,
                    categories=categories,
                    deleted=event.deleted_at is not None,
                )
            )

        next_since: int | None = None
        next_after_id: uuid.UUID | None = None
        cursor: str | None = None
        if page_rows:
            last = page_rows[-1]
            next_since = int(last.sync_version)
            next_after_id = last.id
            cursor = f"{next_since}:{last.id}"

        return SyncResponse(
            items=items,
            page_size=page_size,
            returned=len(items),
            has_more=has_more,
            next_updated_since=next_since,
            next_updated_after_id=next_after_id,
            cursor=cursor,
            server_time=datetime.now(tz=timezone.utc),
        )
