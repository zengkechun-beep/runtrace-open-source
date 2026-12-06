"""把 Vite 构建产物挂载到 FastAPI 的 /admin 路径。

约定：
- `/admin/assets/*` 直接由静态文件处理器返回；
- `/admin` 与 `/admin/<任意前端路由>` 都回退到 SPA 入口 index.html；
- `/api/v1` 与 `/health` 在挂载之前注册，不会被前端路由回退拦截。
"""

from __future__ import annotations

import logging
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

logger = logging.getLogger(__name__)

ADMIN_PREFIX = "/admin"


def default_admin_dist() -> Path:
    """默认构建目录：<repo>/admin/dist。"""

    return Path(__file__).resolve().parents[2] / "admin" / "dist"


def mount_admin_static(app: FastAPI, dist_dir: str | Path | None = None) -> bool:
    """挂载后台静态产物，返回是否成功挂载。"""

    dist = Path(dist_dir) if dist_dir else default_admin_dist()
    index_file = dist / "index.html"
    if not index_file.is_file():
        logger.info("未找到管理后台构建产物（%s），跳过 /admin 挂载", dist)
        return False

    assets = dist / "assets"
    if assets.is_dir():
        app.mount(
            f"{ADMIN_PREFIX}/assets",
            StaticFiles(directory=str(assets)),
            name="admin-assets",
        )

    resolved_dist = dist.resolve()

    @app.get(ADMIN_PREFIX, include_in_schema=False)
    async def admin_root() -> RedirectResponse:  # pragma: no cover - 简单重定向
        return RedirectResponse(url=f"{ADMIN_PREFIX}/")

    @app.get(f"{ADMIN_PREFIX}/{{requested_path:path}}", include_in_schema=False)
    async def admin_spa(requested_path: str):
        # 先尝试命中真实文件（favicon 等），越界路径一律回退到入口
        candidate = (resolved_dist / requested_path).resolve()
        if requested_path and candidate.is_file() and resolved_dist in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(index_file, headers={"Cache-Control": "no-store"})

    logger.info("管理后台已挂载：%s -> %s", ADMIN_PREFIX, dist)
    return True
