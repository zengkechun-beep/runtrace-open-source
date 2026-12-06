"""pytest 公共装置：真实 PostgreSQL（runtrace_test）+ Alembic 迁移 + FastAPI TestClient。"""

from __future__ import annotations

import os
import pathlib
import sys
from collections.abc import Iterator

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text

SERVER_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(SERVER_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVER_ROOT))

from app.core import database as database_module  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402

ADMIN_KEY = "test-admin-key"


@pytest.fixture(scope="session", autouse=True)
def _configure_test_env() -> Iterator[None]:
    os.environ["APP_ENV"] = "test"
    os.environ["ADMIN_API_KEY"] = ADMIN_KEY
    get_settings.cache_clear()
    settings = get_settings()
    assert "runtrace_test" in settings.test_database_url, "测试必须使用 runtrace_test 数据库"
    os.environ["DATABASE_URL"] = settings.test_database_url
    get_settings.cache_clear()
    yield


@pytest.fixture(scope="session")
def test_engine():
    settings = get_settings()
    engine = database_module.create_engine_for_url(settings.test_database_url)
    yield engine
    engine.dispose()


def _reset_schema(engine) -> None:
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))


def _run_migrations() -> None:
    config = Config(str(SERVER_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(SERVER_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", get_settings().test_database_url)
    command.upgrade(config, "head")


@pytest.fixture(scope="session", autouse=True)
def _migrated_database(test_engine) -> Iterator[None]:
    _reset_schema(test_engine)
    _run_migrations()
    database_module.reset_engine()
    yield
    database_module.reset_engine()


@pytest.fixture()
def db_session(test_engine) -> Iterator:
    factory = database_module.sessionmaker(bind=test_engine, expire_on_commit=False, future=True)
    session = factory()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(test_engine) -> Iterator[TestClient]:
    from app.api.deps import get_db

    factory = database_module.sessionmaker(bind=test_engine, expire_on_commit=False, future=True)

    def _override() -> Iterator:
        session = factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def _clean_tables(test_engine) -> Iterator[None]:
    """每个用例前清空业务表，保持用例独立。"""

    with test_engine.begin() as connection:
        connection.execute(text("DELETE FROM research_jobs"))
        connection.execute(text("DELETE FROM discovery_candidates"))
        connection.execute(text("DELETE FROM discovery_sources"))
        connection.execute(text("DELETE FROM race_categories"))
        connection.execute(text("DELETE FROM events"))
    yield


@pytest.fixture()
def admin_headers() -> dict[str, str]:
    return {"X-Admin-Key": ADMIN_KEY}


def event_payload(**overrides) -> dict:
    payload = {
        "name": "2026 广州马拉松",
        "province": "广东",
        "city": "广州",
        "venue": "天河体育中心",
        "start_date": "2026-12-20",
        "end_date": "2026-12-20",
        "official_url": "https://example.com/gz",
        "registration_url": "https://example.com/gz/register",
        "event_status": "upcoming",
        "verification_status": "official_confirmed",
        "source": "manual",
        "categories": [
            {
                "name": "马拉松",
                "distance_km": 42.195,
                "registration_fee": 200,
                "participant_limit": 30000,
                "registration_status": "open",
            },
            {
                "name": "半程马拉松",
                "distance_km": 21.0975,
                "registration_fee": 150,
                "participant_limit": 15000,
                "registration_status": "open",
            },
        ],
    }
    payload.update(overrides)
    return payload
