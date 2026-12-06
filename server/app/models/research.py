"""AI 研究任务：把来源页面整理成待审草稿的工作单元。

任务与 events 表完全隔离；任务成功只会更新 discovery_candidates，仍需人工审核后发布。
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin

JOB_STATUSES = ("queued", "running", "succeeded", "blocked", "failed")


class ResearchJob(Base, TimestampMixin):
    __tablename__ = "research_jobs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    # lead = 只有赛事名称/城市，需要先找官方页面；url = 已指定来源页面直接整理
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="lead")
    target: Mapped[str] = mapped_column(String(300), nullable=False)
    city: Mapped[str | None] = mapped_column(String(64))
    year: Mapped[int | None] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(String(500))

    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued", index=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=2)

    candidate_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("discovery_candidates.id", ondelete="SET NULL"), index=True
    )
    seed_url: Mapped[str | None] = mapped_column(String(500))
    page_urls: Mapped[list | None] = mapped_column(JSONB)
    result: Mapped[dict | None] = mapped_column(JSONB)
    gaps: Mapped[list | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)

    model: Mapped[str | None] = mapped_column(String(64))
    tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
