"""AI 研究任务的管理端请求/响应。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ResearchJobCreate(BaseModel):
    kind: Literal["lead", "url"] = "lead"
    target: str = Field(min_length=2, max_length=300)
    city: str | None = Field(default=None, max_length=64)
    year: int | None = Field(default=None, ge=2000, le=2100)
    note: str | None = Field(default=None, max_length=500)
    seed_url: str | None = Field(default=None, max_length=500)
    candidate_id: uuid.UUID | None = None
    # 立即在本进程内执行（管理后台点「开始研究」用）；批量用 CLI 或 run-queued
    run_now: bool = True

    @field_validator("target")
    @classmethod
    def strip_target(cls, value: str) -> str:
        return value.strip()


class ResearchJobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    target: str
    city: str | None
    year: int | None
    note: str | None
    status: Literal["queued", "running", "succeeded", "blocked", "failed"]
    attempts: int
    max_attempts: int
    candidate_id: uuid.UUID | None
    seed_url: str | None
    page_urls: list | None
    result: dict | None
    gaps: list | None
    error: str | None
    model: str | None
    tokens: int
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime


class ResearchJobList(BaseModel):
    items: list[ResearchJobRead]
    total: int


class ResearchStatus(BaseModel):
    llm_configured: bool
    model: str
    base_url: str
    prompt_version: str
    jobs_24h: int
    tokens_24h: int
    daily_job_limit: int
    daily_token_budget: int
    queued: int
