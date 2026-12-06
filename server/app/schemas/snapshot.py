"""数据快照：给「电脑不在线」的手机提供一份完整、可校验的数据拷贝。

与增量同步的区别：
- 快照包含全部赛事（含软删除的墓碑），版本号 = 当前最大 sync_version；
- 客户端拿到快照后可以整体替换本地同步数据，不需要游标；
- sha256 覆盖 items 的规范化 JSON（sort_keys + 紧凑分隔符），用于发布/传输校验。
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.event import SyncItem


class SnapshotResponse(BaseModel):
    version: int
    generated_at: datetime
    total: int
    sha256: str = Field(min_length=64, max_length=64)
    items: list[SyncItem]
