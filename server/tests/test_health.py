"""服务端基础能力：启动、数据库连接、迁移结构、触发器。"""

from __future__ import annotations

import time

from sqlalchemy import text

from app.core.database import create_engine_for_url, database_reachable


def test_health_endpoint_ok(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"]["ok"] is True
    assert body["service"]
    assert body["server_time"]


def test_database_reachable_fails_fast_when_server_is_down():
    # 数据库进程被强杀后，健康检查必须几秒内返回 False，不能把 /health 挂住。
    engine = create_engine_for_url(
        "postgresql+psycopg://runtrace:runtrace@127.0.0.1:1/runtrace"
    )
    started = time.monotonic()
    ok, detail = database_reachable(engine, timeout_seconds=2.0)
    elapsed = time.monotonic() - started

    assert ok is False
    assert detail
    assert elapsed < 3.0, f"探测耗时 {elapsed:.1f}s，说明没有超时保护"
    engine.dispose()


def test_postgres_connection_and_version(client):
    response = client.get("/openapi.json")
    assert response.status_code == 200
    paths = response.json()["paths"]
    assert "/api/v1/events" in paths
    assert "/api/v1/sync/events" in paths


def test_migration_created_schema(test_engine):
    with test_engine.connect() as connection:
        version = connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
        tables = {
            row[0]
            for row in connection.execute(
                text(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema = 'public'"
                )
            )
        }
        triggers = {
            row[0]
            for row in connection.execute(
                text("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")
            )
        }
    assert version == "0009_research_jobs"
    assert {"events", "race_categories", "alembic_version", "research_jobs"} <= tables
    assert {"trg_events_sync", "trg_categories_sync", "trg_categories_bump_event"} <= triggers


def test_sync_version_sequence_advances(test_engine):
    with test_engine.begin() as connection:
        first = connection.execute(text("SELECT nextval('sync_change_seq')")).scalar_one()
        second = connection.execute(text("SELECT nextval('sync_change_seq')")).scalar_one()
    assert second > first
