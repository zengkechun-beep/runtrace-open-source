"""赛事（events）与赛事项目（race_categories）模型。

字段含义与 App 端 SQLite 结构保持一致；新增的同步字段见 README 说明：
- sync_version：单调递增的同步版本号，用于增量同步游标。
- deleted_at：软删除时间；客户端据此把本地赛事标记为已删除，而不是物理删除。
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

EVENT_STATUSES = ("upcoming", "ongoing", "completed", "postponed", "cancelled")
VERIFICATION_STATUSES = ("official_confirmed", "pending", "possibly_outdated")
REGISTRATION_STATUSES = ("not_started", "open", "closed", "draw_pending", "completed")


class Event(Base, TimestampMixin):
    """一场赛事。"""

    __tablename__ = "events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    province: Mapped[str | None] = mapped_column(String(64))
    city: Mapped[str] = mapped_column(String(64), nullable=False)
    venue: Mapped[str | None] = mapped_column(String(200))
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    organizer: Mapped[str | None] = mapped_column(String(200))
    cover_image: Mapped[str | None] = mapped_column(String(500))
    official_url: Mapped[str | None] = mapped_column(String(500))
    registration_url: Mapped[str | None] = mapped_column(String(500))
    event_status: Mapped[str] = mapped_column(String(32), nullable=False, default="upcoming")
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending"
    )
    source: Mapped[str | None] = mapped_column(String(64))
    source_name: Mapped[str | None] = mapped_column(String(200))
    source_url: Mapped[str | None] = mapped_column(String(500))
    description: Mapped[str | None] = mapped_column(Text)
    nearby_places: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    # 赛事级报名时间（项目级报名时间在 RaceCategory 上，两者互不替代）
    registration_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    registration_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # 只有人工核实（核实状态发生变更）时才由服务层写入
    last_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_custom: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_version: Mapped[int] = mapped_column(
        BigInteger,
        nullable=False,
        server_default=text("nextval('sync_change_seq')"),
    )

    categories: Mapped[list["RaceCategory"]] = relationship(
        back_populates="event",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="RaceCategory.distance_km.desc()",
    )


class RaceCategory(Base, TimestampMixin):
    """赛事下的比赛项目（全马、半马、10 公里等）。"""

    __tablename__ = "race_categories"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    event_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    distance_km: Mapped[float] = mapped_column(Float, nullable=False)
    registration_fee: Mapped[float | None] = mapped_column(Float)
    participant_limit: Mapped[int | None] = mapped_column(Integer)
    registration_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    registration_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    registration_status: Mapped[str | None] = mapped_column(String(32))
    route_data: Mapped[Any | None] = mapped_column(JSONB)
    start_venue: Mapped[str | None] = mapped_column(String(200))
    finish_venue: Mapped[str | None] = mapped_column(String(200))
    start_latitude: Mapped[float | None] = mapped_column(Float)
    start_longitude: Mapped[float | None] = mapped_column(Float)
    finish_latitude: Mapped[float | None] = mapped_column(Float)
    finish_longitude: Mapped[float | None] = mapped_column(Float)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_version: Mapped[int] = mapped_column(
        BigInteger,
        nullable=False,
        server_default=text("nextval('sync_change_seq')"),
    )

    event: Mapped[Event] = relationship(back_populates="categories")
