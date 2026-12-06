"""FastAPI 入口：`uvicorn app.main:app --reload`。"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.admin_static import mount_admin_static
from app.api.v1.health import router as health_router
from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.errors import register_exception_handlers

logger = logging.getLogger(__name__)


def _scan_registered_sources() -> None:
    """后台扫描使用独立数据库会话，错误不会使 API 服务退出。"""

    from app.core.database import get_session_factory
    from app.services.discovery_service import DiscoveryService

    with get_session_factory()() as session:
        DiscoveryService(session).scan_registered()


async def _periodic_discovery(interval: int) -> None:
    while True:
        await asyncio.sleep(interval)
        try:
            await asyncio.to_thread(_scan_registered_sources)
        except Exception:  # noqa: BLE001 - 后台任务失败仍保留 API 服务
            logger.exception("定时扫描赛事来源失败")


def _research_catch_up() -> None:
    """电脑关机期间排队的 AI 研究任务，在下次启动后台时补齐。

    只在配置了 AI 密钥时执行；任务本身有每日上限，不会因为开机就无限调用。
    """

    from app.core.database import get_session_factory
    from app.services.research_service import ResearchService

    with get_session_factory()() as session:
        done = ResearchService(session).process_queued()
    if done:
        logger.info("开机补齐研究任务 %s 个", len(done))


@asynccontextmanager
async def lifespan(_: FastAPI):
    tasks: list[asyncio.Task] = []
    settings = get_settings()
    if not settings.is_test:
        tasks.append(asyncio.create_task(
            _periodic_discovery(settings.discovery_scan_interval_seconds)
        ))
        if settings.research_run_on_startup and settings.llm_configured:
            tasks.append(asyncio.create_task(asyncio.to_thread(_research_catch_up)))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="跑迹 RunTrace 公共赛事数据服务（赛事列表/详情/管理与增量同步）",
        lifespan=lifespan,
    )

    # 发布准备：允许通过 CORS_ALLOW_ORIGINS 收敛来源（逗号分隔），
    # 未配置时保持 "*"，仅为本地调试与 App/小程序直连方便（App 端不受同源策略限制）。
    origins = [
        item.strip()
        for item in (settings.cors_allow_origins or "*").split(",")
        if item.strip()
    ]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins or ["*"],
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    register_exception_handlers(app)
    # /health 直接挂在根路径（运维探活最常用），业务接口统一走 /api/v1
    app.include_router(health_router)
    app.include_router(api_router, prefix=settings.api_v1_prefix)

    @app.get("/", tags=["health"], summary="服务信息")
    def index() -> dict:
        return {
            "service": settings.app_name,
            "version": settings.app_version,
            "docs": "/docs",
            "health": "/health",
            "api_prefix": settings.api_v1_prefix,
            "admin": "/admin/",
        }

    # 管理后台（Vite 构建产物）挂载在 /admin：无产物时自动跳过，不影响 API
    mount_admin_static(app, settings.admin_dist_path or None)

    return app


app = create_app()
