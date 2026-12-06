"""管理端 Excel 导入接口：模板下载、上传预检查、确认导入。"""

from __future__ import annotations

import io

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.core.config import get_settings
from app.core.errors import ValidationFailedError
from app.core.security import require_admin_key
from app.schemas.imports import ImportConfirmRequest, ImportPreview, ImportResult, TemplateDescriptor
from app.services.import_service import ImportService, build_template, template_descriptor

router = APIRouter(
    prefix="/admin/import",
    tags=["admin"],
    dependencies=[Depends(require_admin_key)],
)

XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _service(db: Session) -> ImportService:
    settings = get_settings()
    return ImportService(
        db,
        ttl_seconds=settings.import_token_ttl_seconds,
        max_rows=settings.import_max_rows,
    )


@router.get("/template", summary="下载 Excel 导入模板")
def download_template() -> StreamingResponse:
    content = build_template()
    return StreamingResponse(
        io.BytesIO(content),
        media_type=XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": 'attachment; filename="runtrace-event-import-template.xlsx"'},
    )


@router.get("/template/descriptor", summary="导入模板结构说明", response_model=TemplateDescriptor)
def describe_template() -> TemplateDescriptor:
    return template_descriptor()


@router.post("/precheck", summary="上传文件并预检查（不写库）", response_model=ImportPreview)
async def precheck_import(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> ImportPreview:
    settings = get_settings()
    filename = file.filename or "upload.xlsx"
    if not filename.lower().endswith(".xlsx"):
        raise ValidationFailedError(
            "只支持 .xlsx 文件", details=[{"field": "file", "message": "请上传 .xlsx 文件"}]
        )

    content = await file.read()
    if not content:
        raise ValidationFailedError("上传文件为空", details=[{"field": "file", "message": "文件内容为空"}])
    if len(content) > settings.import_max_file_bytes:
        raise ValidationFailedError(
            f"文件大小不能超过 {settings.import_max_file_bytes // 1024} KB",
            details=[{"field": "file", "message": "文件过大"}],
        )

    return _service(db).precheck(content, filename)


@router.post("/confirm", summary="确认导入（单次 token，整批事务）", response_model=ImportResult)
def confirm_import(
    payload: ImportConfirmRequest,
    db: Session = Depends(get_db),
) -> ImportResult:
    return _service(db).confirm(payload.token)


@router.get("/health", include_in_schema=False)
def import_health() -> JSONResponse:  # pragma: no cover - 仅便于排查
    return JSONResponse({"status": "ok"})
