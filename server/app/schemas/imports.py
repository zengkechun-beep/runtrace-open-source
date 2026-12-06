"""Excel 导入的请求/响应模型。"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

IssueLevel = Literal["error", "warning"]


class ImportIssue(BaseModel):
    level: IssueLevel
    sheet: str | None = None
    row: int | None = None
    field: str | None = None
    message: str


class DuplicateMatch(BaseModel):
    id: str
    name: str
    city: str
    start_date: date


class DuplicateEvent(BaseModel):
    row: int
    name: str
    city: str
    event_date: date
    matches: list[DuplicateMatch]


class ImportSummary(BaseModel):
    event_rows: int = 0
    category_rows: int = 0
    importable_events: int = 0
    importable_categories: int = 0
    duplicate_events: int = 0
    error_count: int = 0
    warning_count: int = 0


class EventPreview(BaseModel):
    row: int
    name: str
    city: str
    event_date: date
    verification_status: str
    source: str
    category_count: int


class ImportPreview(BaseModel):
    ok: bool
    token: str | None = None
    expires_at: datetime | None = None
    filename: str | None = None
    summary: ImportSummary
    issues: list[ImportIssue] = Field(default_factory=list)
    duplicates: list[DuplicateEvent] = Field(default_factory=list)
    events: list[EventPreview] = Field(default_factory=list)


class ImportConfirmRequest(BaseModel):
    token: str = Field(min_length=8, max_length=200)


class ImportResult(BaseModel):
    token: str
    created_events: int = 0
    created_categories: int = 0
    skipped_events: int = 0
    failed_events: int = 0
    issues: list[ImportIssue] = Field(default_factory=list)


class TemplateColumn(BaseModel):
    header: str
    field: str
    required: bool
    description: str


class TemplateSheet(BaseModel):
    name: str
    columns: list[TemplateColumn]


class TemplateDescriptor(BaseModel):
    sheets: list[TemplateSheet]
    enums: dict[str, list[str]]
