"""仓储层：增量同步游标查询。

设计要点（详见 README「同步机制」）：
- 每条赛事记录带 sync_version，由数据库触发器从全局序列 sync_change_seq 取值。
- 任何写入（含软删除）都会让 sync_version 变大；项目变更会通过触发器把所属赛事的
  sync_version 一并推进，因此“项目变了但赛事没变”的赛事也会被同步到。
- 分页用 (sync_version, id) 复合键游标，而不是单独的 updated_at：
  时间戳精度、同毫秒多条、分页期间数据被改动都不会漏数据或产生重复。
"""

from __future__ import annotations

import uuid

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event


class SyncRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def current_max_version(self) -> int:
        value = self.session.execute(select(Event.sync_version).order_by(Event.sync_version.desc()).limit(1))
        return int(value.scalar_one_or_none() or 0)

    def fetch_page(
        self,
        *,
        updated_since: int,
        updated_after_id: uuid.UUID | None,
        page_size: int,
    ) -> list[Event]:
        """按 (sync_version, id) 升序取一页；多取一条用于判断是否还有下一页。"""

        query = select(Event)
        if updated_after_id is None:
            query = query.where(Event.sync_version > updated_since)
        else:
            query = query.where(
                or_(
                    Event.sync_version > updated_since,
                    and_(Event.sync_version == updated_since, Event.id > updated_after_id),
                )
            )

        query = (
            query.options(selectinload(Event.categories))
            .order_by(Event.sync_version.asc(), Event.id.asc())
            .limit(page_size + 1)
        )
        return list(self.session.execute(query).scalars().all())
