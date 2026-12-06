"""初始结构：events / race_categories + 同步版本序列与触发器。

Revision ID: 0001_initial
Revises:
Create Date: 2026-11-17
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None

TOUCH_EVENT_FN = """
CREATE OR REPLACE FUNCTION runtrace_touch_event_sync() RETURNS trigger AS $$
BEGIN
    NEW.sync_version := nextval('sync_change_seq');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
"""

TOUCH_CATEGORY_FN = """
CREATE OR REPLACE FUNCTION runtrace_touch_category_sync() RETURNS trigger AS $$
BEGIN
    NEW.sync_version := nextval('sync_change_seq');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
"""

BUMP_EVENT_FN = """
CREATE OR REPLACE FUNCTION runtrace_bump_event_sync() RETURNS trigger AS $$
BEGIN
    UPDATE events
       SET sync_version = nextval('sync_change_seq')
     WHERE id = COALESCE(NEW.event_id, OLD.event_id);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
"""


def upgrade() -> None:
    # 全局单调递增的同步序列：所有赛事/项目的写操作都从这里取版本号
    op.execute("CREATE SEQUENCE IF NOT EXISTS sync_change_seq AS BIGINT START WITH 1 INCREMENT BY 1")

    op.create_table(
        "events",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("province", sa.String(length=64)),
        sa.Column("city", sa.String(length=64), nullable=False),
        sa.Column("venue", sa.String(length=200)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("start_date", sa.Date()),
        sa.Column("end_date", sa.Date()),
        sa.Column("organizer", sa.String(length=200)),
        sa.Column("cover_image", sa.String(length=500)),
        sa.Column("official_url", sa.String(length=500)),
        sa.Column("registration_url", sa.String(length=500)),
        sa.Column("event_status", sa.String(length=32), nullable=False, server_default="upcoming"),
        sa.Column(
            "verification_status", sa.String(length=32), nullable=False, server_default="pending"
        ),
        sa.Column("source", sa.String(length=64)),
        sa.Column("source_url", sa.String(length=500)),
        sa.Column("is_custom", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column(
            "sync_version",
            sa.BigInteger(),
            nullable=False,
            server_default=sa.text("nextval('sync_change_seq')"),
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "event_status IN ('upcoming','ongoing','completed','postponed','cancelled')",
            name="ck_events_event_status",
        ),
        sa.CheckConstraint(
            "verification_status IN ('official_confirmed','pending','possibly_outdated')",
            name="ck_events_verification_status",
        ),
        sa.CheckConstraint("latitude IS NULL OR (latitude >= -90 AND latitude <= 90)", name="ck_events_latitude"),
        sa.CheckConstraint(
            "longitude IS NULL OR (longitude >= -180 AND longitude <= 180)", name="ck_events_longitude"
        ),
        sa.CheckConstraint(
            "start_date IS NULL OR end_date IS NULL OR start_date <= end_date",
            name="ck_events_date_range",
        ),
    )

    op.create_table(
        "race_categories",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=64), nullable=False),
        sa.Column("distance_km", sa.Float(), nullable=False),
        sa.Column("registration_fee", sa.Float()),
        sa.Column("participant_limit", sa.Integer()),
        sa.Column("registration_start", sa.DateTime(timezone=True)),
        sa.Column("registration_end", sa.DateTime(timezone=True)),
        sa.Column("registration_status", sa.String(length=32)),
        sa.Column("route_data", postgresql.JSONB()),
        sa.Column("start_latitude", sa.Float()),
        sa.Column("start_longitude", sa.Float()),
        sa.Column("finish_latitude", sa.Float()),
        sa.Column("finish_longitude", sa.Float()),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column(
            "sync_version",
            sa.BigInteger(),
            nullable=False,
            server_default=sa.text("nextval('sync_change_seq')"),
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("distance_km >= 0", name="ck_categories_distance"),
        sa.CheckConstraint(
            "registration_fee IS NULL OR registration_fee >= 0", name="ck_categories_fee"
        ),
        sa.CheckConstraint(
            "participant_limit IS NULL OR participant_limit >= 0", name="ck_categories_limit"
        ),
        sa.CheckConstraint(
            "registration_status IS NULL OR registration_status IN "
            "('not_started','open','closed','draw_pending','completed')",
            name="ck_categories_registration_status",
        ),
        sa.CheckConstraint(
            "registration_start IS NULL OR registration_end IS NULL OR registration_start <= registration_end",
            name="ck_categories_registration_window",
        ),
    )

    op.create_index("ix_events_city", "events", ["city"])
    op.create_index("ix_events_start_date", "events", ["start_date"])
    op.create_index("ix_events_name", "events", ["name"])
    # 同步查询专用：按 (sync_version, id) 做键集分页
    op.create_index("ix_events_sync_cursor", "events", ["sync_version", "id"])
    op.create_index("ix_categories_event_id", "race_categories", ["event_id"])
    op.create_index("ix_categories_sync_version", "race_categories", ["sync_version"])

    # 触发器：任意写入都会推进 sync_version；项目变更会推进所属赛事的 sync_version
    op.execute(TOUCH_EVENT_FN)
    op.execute(TOUCH_CATEGORY_FN)
    op.execute(BUMP_EVENT_FN)
    op.execute(
        "CREATE TRIGGER trg_events_sync BEFORE INSERT OR UPDATE ON events "
        "FOR EACH ROW EXECUTE FUNCTION runtrace_touch_event_sync()"
    )
    op.execute(
        "CREATE TRIGGER trg_categories_sync BEFORE INSERT OR UPDATE ON race_categories "
        "FOR EACH ROW EXECUTE FUNCTION runtrace_touch_category_sync()"
    )
    op.execute(
        "CREATE TRIGGER trg_categories_bump_event AFTER INSERT OR UPDATE OR DELETE ON race_categories "
        "FOR EACH ROW EXECUTE FUNCTION runtrace_bump_event_sync()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_categories_bump_event ON race_categories")
    op.execute("DROP TRIGGER IF EXISTS trg_categories_sync ON race_categories")
    op.execute("DROP TRIGGER IF EXISTS trg_events_sync ON events")
    op.execute("DROP FUNCTION IF EXISTS runtrace_bump_event_sync()")
    op.execute("DROP FUNCTION IF EXISTS runtrace_touch_category_sync()")
    op.execute("DROP FUNCTION IF EXISTS runtrace_touch_event_sync()")

    op.drop_index("ix_categories_sync_version", table_name="race_categories")
    op.drop_index("ix_categories_event_id", table_name="race_categories")
    op.drop_index("ix_events_sync_cursor", table_name="events")
    op.drop_index("ix_events_name", table_name="events")
    op.drop_index("ix_events_start_date", table_name="events")
    op.drop_index("ix_events_city", table_name="events")
    op.drop_table("race_categories")
    op.drop_table("events")
    op.execute("DROP SEQUENCE IF EXISTS sync_change_seq")
