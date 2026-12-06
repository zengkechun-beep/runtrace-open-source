"""管理后台静态托管测试：SPA 回退不能影响 API。"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, APIRouter
from fastapi.testclient import TestClient

from app.admin_static import ADMIN_PREFIX, mount_admin_static


def build_app(dist: Path) -> FastAPI:
    (dist / "assets").mkdir(parents=True, exist_ok=True)
    (dist / "index.html").write_text("<!doctype html><title>admin</title>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log('admin')", encoding="utf-8")
    (dist / "favicon.ico").write_bytes(b"icon")

    app = FastAPI()
    api = APIRouter()

    @api.get("/ping")
    def ping() -> dict:
        return {"pong": True}

    app.include_router(api, prefix="/api/v1")
    app.get("/health")(lambda: {"status": "ok"})
    assert mount_admin_static(app, dist) is True
    return app


def test_admin_mount_serves_index_and_assets(tmp_path: Path) -> None:
    client = TestClient(build_app(tmp_path))

    root = client.get(f"{ADMIN_PREFIX}/")
    assert root.status_code == 200
    assert "admin" in root.text

    # 前端路由刷新回落 SPA 入口
    deep_link = client.get(f"{ADMIN_PREFIX}/events/123")
    assert deep_link.status_code == 200
    assert "admin" in deep_link.text

    asset = client.get(f"{ADMIN_PREFIX}/assets/app.js")
    assert asset.status_code == 200
    assert "console.log" in asset.text

    favicon = client.get(f"{ADMIN_PREFIX}/favicon.ico")
    assert favicon.status_code == 200
    assert favicon.content == b"icon"


def test_admin_mount_does_not_swallow_api(tmp_path: Path) -> None:
    client = TestClient(build_app(tmp_path))

    assert client.get("/api/v1/ping").json() == {"pong": True}
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/api/v1/unknown").status_code == 404


def test_admin_mount_skips_when_dist_missing(tmp_path: Path) -> None:
    app = FastAPI()
    assert mount_admin_static(app, tmp_path / "missing") is False
    assert TestClient(app).get(f"{ADMIN_PREFIX}/").status_code == 404


def test_admin_mount_blocks_path_traversal(tmp_path: Path) -> None:
    client = TestClient(build_app(tmp_path))
    response = client.get(f"{ADMIN_PREFIX}/../app/main.py")
    # 越界路径一律回落 SPA 入口，绝不返回服务端源码
    assert response.status_code in (200, 404)
    assert "FastAPI" not in response.text
