"""数据库连接统一管理（SQLAlchemy 2.0 + psycopg 3）。"""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeoutError
from contextlib import contextmanager

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None

# 数据库无响应时，所有读写都要尽快失败，而不是让请求无限挂住。
CONNECT_TIMEOUT_SECONDS = 5
POOL_TIMEOUT_SECONDS = 5
PROBE_TIMEOUT_SECONDS = 4.0


def create_engine_for_url(database_url: str) -> Engine:
    """按连接串创建引擎（测试需要临时切换数据库时使用）。"""

    connect_args = {}
    if database_url.startswith("postgresql"):
        # libpq 的连接超时；不设的话，数据库进程被强杀后连接会长时间挂住。
        connect_args["connect_timeout"] = CONNECT_TIMEOUT_SECONDS

    return create_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
        pool_timeout=POOL_TIMEOUT_SECONDS,
        connect_args=connect_args,
        future=True,
    )


def get_engine() -> Engine:
    """返回进程级引擎单例。"""

    global _engine, _session_factory
    if _engine is None:
        settings = get_settings()
        _engine = create_engine_for_url(settings.database_url)
        _session_factory = sessionmaker(bind=_engine, expire_on_commit=False, future=True)
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    get_engine()
    assert _session_factory is not None
    return _session_factory


def get_session() -> Iterator[Session]:
    """FastAPI 依赖：每个请求一个会话，请求结束即回滚/关闭。"""

    session = get_session_factory()()
    try:
        yield session
    finally:
        session.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    """脚本/测试用的事务上下文：成功提交，异常回滚。"""

    session = get_session_factory()()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def reset_engine() -> None:
    """释放引擎单例（测试切换数据库时调用）。"""

    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None


def database_reachable(
    engine: Engine | None = None,
    *,
    timeout_seconds: float = PROBE_TIMEOUT_SECONDS,
) -> tuple[bool, str]:
    """探测数据库是否可用，返回 (是否可用, 说明)。

    连接超时只能管住「连不上」，管不住「连上了但读不动」（例如数据库进程被强杀后
    连接卡在 recv），所以再套一层线程超时，保证 /health 一定能在几秒内给出答案。
    """

    target = engine or get_engine()

    def probe() -> tuple[bool, str]:
        try:
            with target.connect() as connection:
                connection.execute(text("SELECT 1"))
            return True, "ok"
        except Exception as error:  # noqa: BLE001 - 健康检查需要吞掉底层异常并报告
            return False, f"{type(error).__name__}: {error}"

    pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="db-probe")
    try:
        return pool.submit(probe).result(timeout=timeout_seconds)
    except FutureTimeoutError:
        # 用 ASCII 说明：这条会原样进 /health 的 JSON，中文在旧版 PowerShell 里会变乱码。
        return False, f"TimeoutError: database did not respond within {timeout_seconds:g}s"
    finally:
        # 不等待：卡住的那次探测线程自己会超时结束，不能让 /health 等它。
        pool.shutdown(wait=False)
