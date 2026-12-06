"""健康检查接口：服务、数据库、迁移版本、数据量、最近备份。"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import database_reachable, get_engine

router = APIRouter(tags=["health"])

_REPO_ROOT = Path(__file__).resolve().parents[4]
_BACKUP_DIR = _REPO_ROOT / "backups"


def _migration_version() -> str | None:
    with get_engine().connect() as connection:
        return connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one_or_none()


def _published_events() -> int:
    with get_engine().connect() as connection:
        return int(
            connection.execute(
                text("SELECT count(*) FROM events WHERE deleted_at IS NULL")
            ).scalar_one()
        )


def _pending_counts() -> tuple[int, int]:
    """返回 (待审草稿数, 待补证线索数)。

    两者都是 status='pending'，区别在于是否已经整理出可审的 proposal：
    有 proposal 的才算完整草稿，没有的只是线索。
    """
    with get_engine().connect() as connection:
        drafts = int(
            connection.execute(
                text(
                    "SELECT count(*) FROM discovery_candidates "
                    "WHERE status = 'pending' AND proposal IS NOT NULL"
                )
            ).scalar_one()
        )
        leads = int(
            connection.execute(
                text(
                    "SELECT count(*) FROM discovery_candidates "
                    "WHERE status = 'pending' AND proposal IS NULL"
                )
            ).scalar_one()
        )
    return drafts, leads


def _last_backup() -> dict:
    if not _BACKUP_DIR.is_dir():
        return {"file": None, "at": None, "age_hours": None}
    dumps = sorted(_BACKUP_DIR.glob("runtrace-*.dump"), key=lambda path: path.stat().st_mtime)
    if not dumps:
        return {"file": None, "at": None, "age_hours": None}
    newest = dumps[-1]
    modified = datetime.fromtimestamp(newest.stat().st_mtime, tz=timezone.utc)
    age_hours = round((datetime.now(tz=timezone.utc) - modified).total_seconds() / 3600, 1)
    return {"file": newest.name, "at": modified.isoformat(), "age_hours": age_hours}


@router.get("/health", summary="服务与数据库健康检查")
def health() -> dict:
    settings = get_settings()
    db_ok, db_detail = database_reachable()

    data: dict = {
        "migrations": None,
        "published_events": None,
        "pending_drafts": None,
        "pending_leads": None,
    }
    if db_ok:
        try:
            drafts, leads = _pending_counts()
            data = {
                "migrations": _migration_version(),
                "published_events": _published_events(),
                "pending_drafts": drafts,
                "pending_leads": leads,
            }
        except Exception as error:  # noqa: BLE001 - 健康检查需要报告问题而不是抛出
            data["error"] = f"{type(error).__name__}: {error}"

    return {
        "status": "ok" if db_ok else "degraded",
        "service": settings.app_name,
        "version": settings.app_version,
        "env": settings.app_env,
        "database": {"ok": db_ok, "detail": db_detail},
        "data": data,
        "backup": _last_backup(),
        "server_time": datetime.now(tz=timezone.utc).isoformat(),
    }
