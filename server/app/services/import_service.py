"""Excel 赛事导入：模板生成、预检查、重复检测、事务导入。

设计要点：
- 预检查只在内存里完成，绝不写正式库；
- 预检查结果用不可预测 token 暂存在进程内，带 TTL 与单次消费标记；
- 正式导入前重新做一次重复检测，整批放在一个事务里，失败整体回滚；
- 疑似重复（同名+同日+同城）不自动覆盖也不自动创建，交由人工处理。
"""

from __future__ import annotations

import io
import logging
import secrets
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from openpyxl import Workbook, load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationFailedError
from app.models.event import Event, RaceCategory
from app.schemas.imports import (
    DuplicateEvent,
    DuplicateMatch,
    EventPreview,
    ImportIssue,
    ImportPreview,
    ImportResult,
    ImportSummary,
    TemplateColumn,
    TemplateDescriptor,
    TemplateSheet,
)
from app.services.event_service import utcnow

logger = logging.getLogger(__name__)

SHEET_EVENTS = "赛事信息"
SHEET_CATEGORIES = "赛事项目"

EVENT_COLUMNS: list[tuple[str, str, bool, str]] = [
    ("event_name", "name", True, "赛事名称，同一份文件内不可重复"),
    ("province", "province", False, "省份，默认广东"),
    ("city", "city", True, "举办城市"),
    ("event_date", "start_date", True, "举办日期 YYYY-MM-DD"),
    ("registration_start", "registration_start", False, "赛事报名开始时间"),
    ("registration_end", "registration_end", False, "赛事报名截止时间"),
    ("venue", "venue", False, "举办地点"),
    ("description", "description", False, "赛事简介"),
    ("website_url", "official_url", False, "官网地址（http/https）"),
    ("registration_url", "registration_url", False, "官方报名链接（http/https）"),
    ("cover_image_url", "cover_image", False, "封面图片地址"),
    ("source_type", "source", False, "数据来源类型，默认 manual"),
    ("source_name", "source_name", False, "来源名称"),
    ("source_url", "source_url", False, "来源链接"),
    ("verification_status", "verification_status", False, "默认 pending（待核实）"),
]

CATEGORY_COLUMNS: list[tuple[str, str, bool, str]] = [
    ("event_name", "event_name", True, "关联的赛事名称，必须与赛事信息表一致"),
    ("category_name", "name", True, "项目名称，例如 全程马拉松"),
    ("distance_km", "distance_km", True, "项目距离（公里）"),
    ("registration_fee", "registration_fee", False, "报名费用（元）"),
    ("quota", "participant_limit", False, "参赛名额"),
    ("registration_start", "registration_start", False, "项目报名开始时间"),
    ("registration_end", "registration_end", False, "项目报名截止时间"),
    ("route_info", "route_data", False, "路线说明，保存为 JSON 文本"),
]

SOURCE_TYPES = [
    "official_website",
    "official_wechat",
    "official_notice",
    "authorized_data",
    "runner_provided",
    "manual",
    "other",
]
VERIFICATION_STATUSES = ["official_confirmed", "pending", "possibly_outdated"]
REGISTRATION_STATUSES = ["not_started", "open", "closed", "draw_pending", "completed"]

VERIFICATION_ALIASES = {"pending_verification": "pending"}

MAX_ISSUES = 300

# Excel 中的报名时间是赛事方公布的本地时间；中国无夏令时，固定按 +08:00 解释后转 UTC 入库。
BUSINESS_TIMEZONE = timezone(timedelta(hours=8))

# 预检查结果的进程内暂存（单进程部署；重启后 token 失效，需要重新上传）
_PENDING: dict[str, "PendingImport"] = {}


def clear_pending_cache() -> None:
    """清空暂存（测试用）。"""

    _PENDING.clear()


@dataclass
class ParsedEvent:
    row: int
    values: dict[str, Any]
    categories: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class ParsedWorkbook:
    events: list[ParsedEvent]
    issues: list[ImportIssue]
    event_rows: int
    category_rows: int

    @property
    def errors(self) -> list[ImportIssue]:
        return [issue for issue in self.issues if issue.level == "error"]

    @property
    def warnings(self) -> list[ImportIssue]:
        return [issue for issue in self.issues if issue.level == "warning"]


@dataclass
class PendingImport:
    token: str
    filename: str
    created_at: datetime
    expires_at: datetime
    events: list[ParsedEvent]
    consumed: bool = False


def build_template() -> bytes:
    """生成带表头与示例行的 xlsx 模板。"""

    workbook = Workbook()
    events_sheet = workbook.active
    events_sheet.title = SHEET_EVENTS
    events_sheet.append([header for header, _field, _required, _desc in EVENT_COLUMNS])
    events_sheet.append(
        [
            "2026 广州马拉松",
            "广东",
            "广州",
            "2026-12-20",
            "2026-08-01 10:00",
            "2026-09-30 18:00",
            "天河体育中心",
            "示例赛事，可删除",
            "https://example.com/gz",
            "https://example.com/gz-reg",
            "",
            "official_website",
            "广州马拉松官网",
            "https://example.com/gz",
            "pending",
        ]
    )

    categories_sheet = workbook.create_sheet(SHEET_CATEGORIES)
    categories_sheet.append([header for header, _field, _required, _desc in CATEGORY_COLUMNS])
    categories_sheet.append(
        [
            "2026 广州马拉松",
            "全程马拉松",
            42.195,
            200,
            30000,
            "2026-08-01 10:00",
            "2026-09-30 18:00",
            "沿珠江两岸折返",
        ]
    )

    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def template_descriptor() -> TemplateDescriptor:
    return TemplateDescriptor(
        sheets=[
            TemplateSheet(
                name=SHEET_EVENTS,
                columns=[
                    TemplateColumn(header=header, field=field, required=required, description=desc)
                    for header, field, required, desc in EVENT_COLUMNS
                ],
            ),
            TemplateSheet(
                name=SHEET_CATEGORIES,
                columns=[
                    TemplateColumn(header=header, field=field, required=required, description=desc)
                    for header, field, required, desc in CATEGORY_COLUMNS
                ],
            ),
        ],
        enums={
            "source_type": SOURCE_TYPES,
            "verification_status": VERIFICATION_STATUSES,
            "registration_status": REGISTRATION_STATUSES,
        },
    )


def _cell_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value).strip()


def _parse_date(value: Any, issues: list[ImportIssue], sheet: str, row: int, header: str) -> date | None:
    if value is None or _cell_text(value) == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = _cell_text(value).replace("/", "-").replace(".", "-")
    for pattern in ("%Y-%m-%d", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text, pattern).date()
        except ValueError:
            continue
    issues.append(
        ImportIssue(level="error", sheet=sheet, row=row, field=header, message="日期格式应为 YYYY-MM-DD")
    )
    return None


def _parse_datetime(
    value: Any, issues: list[ImportIssue], sheet: str, row: int, header: str
) -> datetime | None:
    if value is None or _cell_text(value) == "":
        return None
    candidate: datetime | None = None
    if isinstance(value, datetime):
        candidate = value
    elif isinstance(value, date):
        candidate = datetime(value.year, value.month, value.day)
    else:
        text = _cell_text(value).replace("/", "-")
        for pattern in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
            try:
                candidate = datetime.strptime(text, pattern)
                break
            except ValueError:
                continue
        if candidate is None and text.endswith("Z"):
            try:
                candidate = datetime.fromisoformat(text.replace("Z", "+00:00"))
            except ValueError:
                candidate = None
    if candidate is None:
        issues.append(
            ImportIssue(
                level="error",
                sheet=sheet,
                row=row,
                field=header,
                message="时间格式应为 YYYY-MM-DD HH:MM",
            )
        )
        return None
    if candidate.tzinfo is None:
        # Excel 里填写的是赛事方公布的本地时间（中国无夏令时，固定 +08:00），
        # 统一换算成 UTC 再入库，避免与界面显示相差 8 小时。
        candidate = candidate.replace(tzinfo=BUSINESS_TIMEZONE).astimezone(timezone.utc)
    return candidate


def _parse_number(
    value: Any, issues: list[ImportIssue], sheet: str, row: int, header: str
) -> Decimal | None:
    if value is None or _cell_text(value) == "":
        return None
    try:
        number = Decimal(str(value).strip())
    except Exception:  # noqa: BLE001 - 任何解析失败都转成可读错误
        issues.append(
            ImportIssue(level="error", sheet=sheet, row=row, field=header, message="必须是数字")
        )
        return None
    if number < 0:
        issues.append(
            ImportIssue(level="error", sheet=sheet, row=row, field=header, message="不能为负数")
        )
        return None
    return number


def _parse_int(value: Any, issues: list[ImportIssue], sheet: str, row: int, header: str) -> int | None:
    number = _parse_number(value, issues, sheet, row, header)
    if number is None:
        return None
    if number != number.to_integral_value():
        issues.append(
            ImportIssue(level="error", sheet=sheet, row=row, field=header, message="必须是整数")
        )
        return None
    return int(number)


def _check_url(value: str, issues: list[ImportIssue], sheet: str, row: int, header: str) -> str | None:
    if not value:
        return None
    if not (value.startswith("http://") or value.startswith("https://")):
        issues.append(
            ImportIssue(
                level="error",
                sheet=sheet,
                row=row,
                field=header,
                message="链接必须以 http:// 或 https:// 开头",
            )
        )
        return None
    return value


def _read_rows(
    sheet, columns: list[tuple[str, str, bool, str]], sheet_name: str, issues: list[ImportIssue], max_rows: int
) -> list[dict[str, Any]]:
    header_row = [(_cell_text(cell.value) if cell.value is not None else "") for cell in sheet[1]]
    indices: dict[str, int] = {}
    for index, header in enumerate(header_row):
        if header:
            indices[header] = index

    missing_headers = [header for header, _f, required, _d in columns if required and header not in indices]
    if missing_headers:
        issues.append(
            ImportIssue(
                level="error",
                sheet=sheet_name,
                row=1,
                field=", ".join(missing_headers),
                message="缺少必需的表头列",
            )
        )
        return []

    rows: list[dict[str, Any]] = []
    data_rows = list(sheet.iter_rows(min_row=2, values_only=True))
    if len(data_rows) > max_rows:
        issues.append(
            ImportIssue(
                level="error",
                sheet=sheet_name,
                row=max_rows + 2,
                message=f"数据行数不能超过 {max_rows} 行",
            )
        )
        return []

    for offset, row_values in enumerate(data_rows, start=2):
        if all(_cell_text(value) == "" for value in row_values):
            continue
        record: dict[str, Any] = {"__row__": offset, "__values__": {}}
        for header, field_name, _required, _desc in columns:
            index = indices.get(header)
            value = row_values[index] if index is not None and index < len(row_values) else None
            record["__values__"][field_name] = value
        rows.append(record)
    return rows


def parse_workbook(content: bytes, *, max_rows: int) -> ParsedWorkbook:
    """解析并校验工作簿，返回可导入数据与问题清单（不接触数据库）。"""

    issues: list[ImportIssue] = []
    try:
        workbook = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    except Exception as error:  # noqa: BLE001
        raise ValidationFailedError(
            "无法读取 Excel 文件，请确认是 .xlsx 格式",
            details=[{"message": str(error)}],
        ) from error

    missing_sheets = [name for name in (SHEET_EVENTS, SHEET_CATEGORIES) if name not in workbook.sheetnames]
    if missing_sheets:
        raise ValidationFailedError(
            "Excel 缺少必需的工作表",
            details=[{"message": f"缺少工作表：{', '.join(missing_sheets)}"}],
        )

    event_rows = _read_rows(workbook[SHEET_EVENTS], EVENT_COLUMNS, SHEET_EVENTS, issues, max_rows)
    category_rows = _read_rows(
        workbook[SHEET_CATEGORIES], CATEGORY_COLUMNS, SHEET_CATEGORIES, issues, max_rows
    )

    normalized_events: dict[str, ParsedEvent] = {}
    parsed_events: list[ParsedEvent] = []

    for record in event_rows:
        row = record["__row__"]
        raw = record["__values__"]
        name = _cell_text(raw.get("name"))
        city = _cell_text(raw.get("city"))
        province = _cell_text(raw.get("province")) or "广东"

        row_has_error = False
        if not name:
            issues.append(
                ImportIssue(level="error", sheet=SHEET_EVENTS, row=row, field="event_name", message="赛事名称不能为空")
            )
            row_has_error = True
        if not city:
            issues.append(
                ImportIssue(level="error", sheet=SHEET_EVENTS, row=row, field="city", message="举办城市不能为空")
            )
            row_has_error = True

        start_date = _parse_date(raw.get("start_date"), issues, SHEET_EVENTS, row, "event_date")
        if start_date is None and _cell_text(raw.get("start_date")) == "":
            issues.append(
                ImportIssue(level="error", sheet=SHEET_EVENTS, row=row, field="event_date", message="举办日期不能为空")
            )
            row_has_error = True

        registration_start = _parse_datetime(
            raw.get("registration_start"), issues, SHEET_EVENTS, row, "registration_start"
        )
        registration_end = _parse_datetime(
            raw.get("registration_end"), issues, SHEET_EVENTS, row, "registration_end"
        )
        if registration_start and registration_end and registration_start > registration_end:
            issues.append(
                ImportIssue(
                    level="error",
                    sheet=SHEET_EVENTS,
                    row=row,
                    field="registration_start",
                    message="报名开始时间不能晚于报名截止时间",
                )
            )
            row_has_error = True

        source = _cell_text(raw.get("source")) or "manual"
        if source not in SOURCE_TYPES:
            issues.append(
                ImportIssue(
                    level="error",
                    sheet=SHEET_EVENTS,
                    row=row,
                    field="source_type",
                    message=f"数据来源必须是：{'、'.join(SOURCE_TYPES)}",
                )
            )
            row_has_error = True

        verification = _cell_text(raw.get("verification_status")) or "pending"
        verification = VERIFICATION_ALIASES.get(verification, verification)
        if verification not in VERIFICATION_STATUSES:
            issues.append(
                ImportIssue(
                    level="error",
                    sheet=SHEET_EVENTS,
                    row=row,
                    field="verification_status",
                    message=f"核实状态必须是：{'、'.join(VERIFICATION_STATUSES)}",
                )
            )
            row_has_error = True

        official_url = _check_url(_cell_text(raw.get("official_url")), issues, SHEET_EVENTS, row, "website_url")
        registration_url = _check_url(
            _cell_text(raw.get("registration_url")), issues, SHEET_EVENTS, row, "registration_url"
        )
        cover_image = _check_url(
            _cell_text(raw.get("cover_image")), issues, SHEET_EVENTS, row, "cover_image_url"
        )
        source_url = _check_url(_cell_text(raw.get("source_url")), issues, SHEET_EVENTS, row, "source_url")

        key = normalize_name(name)
        if name and key in normalized_events:
            issues.append(
                ImportIssue(
                    level="error",
                    sheet=SHEET_EVENTS,
                    row=row,
                    field="event_name",
                    message=f"赛事名称重复（与第 {normalized_events[key].row} 行相同），无法唯一匹配项目",
                )
            )
            row_has_error = True

        if row_has_error:
            continue

        values = {
            "name": name,
            "province": province,
            "city": city,
            "start_date": start_date,
            "end_date": start_date,
            "venue": _cell_text(raw.get("venue")) or None,
            "description": _cell_text(raw.get("description")) or None,
            "official_url": official_url,
            "registration_url": registration_url,
            "cover_image": cover_image,
            "source": source,
            "source_name": _cell_text(raw.get("source_name")) or None,
            "source_url": source_url,
            "verification_status": verification,
            "event_status": "upcoming",
            "registration_start": registration_start,
            "registration_end": registration_end,
        }
        event = ParsedEvent(row=row, values=values)
        parsed_events.append(event)
        if name:
            normalized_events[key] = event

    # 项目：通过赛事名称关联
    for record in category_rows:
        row = record["__row__"]
        raw = record["__values__"]
        event_name = _cell_text(raw.get("event_name"))
        category_name = _cell_text(raw.get("name"))

        row_has_error = False
        if not event_name:
            issues.append(
                ImportIssue(
                    level="error", sheet=SHEET_CATEGORIES, row=row, field="event_name", message="关联赛事名称不能为空"
                )
            )
            row_has_error = True
        if not category_name:
            issues.append(
                ImportIssue(
                    level="error", sheet=SHEET_CATEGORIES, row=row, field="category_name", message="项目名称不能为空"
                )
            )
            row_has_error = True

        distance = _parse_number(raw.get("distance_km"), issues, SHEET_CATEGORIES, row, "distance_km")
        if distance is None and _cell_text(raw.get("distance_km")) == "":
            issues.append(
                ImportIssue(
                    level="error", sheet=SHEET_CATEGORIES, row=row, field="distance_km", message="项目距离不能为空"
                )
            )
            row_has_error = True
        elif distance is not None and distance > Decimal("1000"):
            issues.append(
                ImportIssue(
                    level="error", sheet=SHEET_CATEGORIES, row=row, field="distance_km", message="项目距离不能超过 1000 公里"
                )
            )
            row_has_error = True

        fee = _parse_number(raw.get("registration_fee"), issues, SHEET_CATEGORIES, row, "registration_fee")
        quota = _parse_int(raw.get("participant_limit"), issues, SHEET_CATEGORIES, row, "quota")
        if quota is not None and quota == 0:
            issues.append(
                ImportIssue(
                    level="warning",
                    sheet=SHEET_CATEGORIES,
                    row=row,
                    field="quota",
                    message="参赛名额为 0，请确认是否有误",
                )
            )

        registration_start = _parse_datetime(
            raw.get("registration_start"), issues, SHEET_CATEGORIES, row, "registration_start"
        )
        registration_end = _parse_datetime(
            raw.get("registration_end"), issues, SHEET_CATEGORIES, row, "registration_end"
        )
        if registration_start and registration_end and registration_start > registration_end:
            issues.append(
                ImportIssue(
                    level="error",
                    sheet=SHEET_CATEGORIES,
                    row=row,
                    field="registration_start",
                    message="报名开始时间不能晚于报名截止时间",
                )
            )
            row_has_error = True

        target = normalized_events.get(normalize_name(event_name)) if event_name else None
        if event_name and target is None:
            issues.append(
                ImportIssue(
                    level="error",
                    sheet=SHEET_CATEGORIES,
                    row=row,
                    field="event_name",
                    message=f"找不到赛事「{event_name}」，请先在该文件的{ SHEET_EVENTS }中补充",
                )
            )
            row_has_error = True

        if row_has_error or target is None:
            continue

        route_info = _cell_text(raw.get("route_data"))
        target.categories.append(
            {
                "name": category_name,
                "distance_km": float(distance) if distance is not None else 0.0,
                "registration_fee": float(fee) if fee is not None else None,
                "participant_limit": quota,
                "registration_start": registration_start,
                "registration_end": registration_end,
                "registration_status": "not_started",
                "route_data": {"info": route_info} if route_info else None,
            }
        )

    return ParsedWorkbook(
        events=parsed_events,
        issues=issues[:MAX_ISSUES],
        event_rows=len(event_rows),
        category_rows=len(category_rows),
    )


def normalize_name(value: str) -> str:
    return "".join(str(value or "").split()).lower()


class ImportService:
    """进程内暂存 + 事务导入。"""

    def __init__(self, session: Session, *, ttl_seconds: int = 900, max_rows: int = 500) -> None:
        self.session = session
        self.ttl_seconds = ttl_seconds
        self.max_rows = max_rows

    # ---- 预检查 -------------------------------------------------------
    def precheck(self, content: bytes, filename: str) -> ImportPreview:
        parsed = parse_workbook(content, max_rows=self.max_rows)
        duplicates = self._find_duplicates(parsed.events)

        duplicate_rows = {item.row for item in duplicates}
        importable = [
            event
            for event in parsed.events
            if event.row not in duplicate_rows and event.values.get("start_date") is not None
        ]
        importable_categories = sum(len(event.categories) for event in importable)

        summary = ImportSummary(
            event_rows=parsed.event_rows,
            category_rows=parsed.category_rows,
            importable_events=len(importable),
            importable_categories=importable_categories,
            duplicate_events=len(duplicates),
            error_count=len(parsed.errors),
            warning_count=len(parsed.warnings),
        )

        ok = not parsed.errors
        token: str | None = None
        expires_at: datetime | None = None
        if ok:
            token = secrets.token_urlsafe(32)
            now = utcnow()
            expires_at = now + timedelta(seconds=self.ttl_seconds)
            _PENDING[token] = PendingImport(
                token=token,
                filename=filename,
                created_at=now,
                expires_at=expires_at,
                events=parsed.events,
            )

        previews = [
            EventPreview(
                row=event.row,
                name=event.values["name"],
                city=event.values["city"],
                event_date=event.values["start_date"],
                verification_status=event.values["verification_status"],
                source=event.values["source"],
                category_count=len(event.categories),
            )
            for event in importable[:50]
        ]

        return ImportPreview(
            ok=ok,
            token=token,
            expires_at=expires_at,
            filename=filename,
            summary=summary,
            issues=parsed.issues,
            duplicates=duplicates,
            events=previews,
        )

    def _find_duplicates(self, events: list[ParsedEvent]) -> list[DuplicateEvent]:
        if not events:
            return []
        candidates = select(Event).where(Event.deleted_at.is_(None))
        existing = list(self.session.execute(candidates).scalars())

        index: dict[str, list[Event]] = {}
        for event in existing:
            key = f"{normalize_name(event.name)}|{event.city}|{event.start_date.isoformat()}"
            index.setdefault(key, []).append(event)

        duplicates: list[DuplicateEvent] = []
        for parsed in events:
            if parsed.values.get("start_date") is None:
                continue
            key = f"{normalize_name(parsed.values['name'])}|{parsed.values['city']}|{parsed.values['start_date'].isoformat()}"
            matches = index.get(key, [])
            if not matches:
                continue
            duplicates.append(
                DuplicateEvent(
                    row=parsed.row,
                    name=parsed.values["name"],
                    city=parsed.values["city"],
                    event_date=parsed.values["start_date"],
                    matches=[
                        DuplicateMatch(
                            id=str(item.id),
                            name=item.name,
                            city=item.city,
                            start_date=item.start_date,
                        )
                        for item in matches
                    ],
                )
            )
        return duplicates

    # ---- 确认导入 -----------------------------------------------------
    def confirm(self, token: str) -> ImportResult:
        pending = _PENDING.get(token)
        if pending is None:
            raise ValidationFailedError(
                "预检查结果不存在或已失效，请重新上传文件",
                details=[{"code": "IMPORT_TOKEN_UNKNOWN"}],
            )
        if pending.consumed:
            raise ConflictError(
                "该预检查结果已经导入过，不能重复提交",
                details=[{"code": "IMPORT_TOKEN_CONSUMED"}],
            )
        if utcnow() >= pending.expires_at:
            _PENDING.pop(token, None)
            raise ConflictError(
                "预检查结果已过期，请重新上传文件",
                details=[{"code": "IMPORT_TOKEN_EXPIRED"}],
            )

        duplicates = {item.row for item in self._find_duplicates(pending.events)}
        issues: list[ImportIssue] = []
        created_events = 0
        created_categories = 0
        skipped_events = 0
        failed_events = 0

        for parsed in pending.events:
            if parsed.row in duplicates:
                skipped_events += 1
                issues.append(
                    ImportIssue(
                        level="warning",
                        sheet=SHEET_EVENTS,
                        row=parsed.row,
                        field="event_name",
                        message="疑似重复赛事，已跳过（请人工核对后单独处理）",
                    )
                )
                continue
            try:
                event = Event(**parsed.values)
                self.session.add(event)
                self.session.flush()
                for category_values in parsed.categories:
                    self.session.add(RaceCategory(event_id=event.id, **category_values))
                self.session.flush()
                created_events += 1
                created_categories += len(parsed.categories)
            except Exception as error:  # noqa: BLE001 - 整批回滚，这里只负责标记
                logger.warning("导入第 %s 行赛事失败：%s", parsed.row, error)
                failed_events += 1
                issues.append(
                    ImportIssue(
                        level="error",
                        sheet=SHEET_EVENTS,
                        row=parsed.row,
                        field="event_name",
                        message=f"写入失败：{error}",
                    )
                )
                self.session.rollback()
                raise ValidationFailedError(
                    "导入失败，整批数据已回滚，没有写入任何赛事",
                    details=[{"message": str(error), "row": parsed.row}],
                ) from error

        self.session.commit()
        pending.consumed = True
        self._prune()

        return ImportResult(
            token=token,
            created_events=created_events,
            created_categories=created_categories,
            skipped_events=skipped_events,
            failed_events=failed_events,
            issues=issues,
        )

    def _prune(self) -> None:
        now = utcnow()
        for token in [key for key, item in _PENDING.items() if item.expires_at <= now]:
            _PENDING.pop(token, None)

    # ---- 供测试使用 ---------------------------------------------------
    def get_pending(self, token: str) -> PendingImport:
        pending = _PENDING.get(token)
        if pending is None:
            raise NotFoundError("预检查结果不存在")
        return pending


def remove_token(service: ImportService, token: str) -> None:
    """删除单个暂存 token（测试辅助）。"""

    _PENDING.pop(token, None)
