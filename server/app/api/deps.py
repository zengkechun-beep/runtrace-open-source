"""API 依赖：数据库会话。"""

from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy.orm import Session

from app.core.database import get_session


def get_db() -> Iterator[Session]:
    yield from get_session()
