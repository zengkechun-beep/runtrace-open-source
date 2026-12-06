"""候选赛事隔离表：扫描不会写入正式赛事或推进同步游标。"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0003_discovery_candidates"
down_revision = "0002_event_management_metadata"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "discovery_candidates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("url", sa.String(500), nullable=False, unique=True),
        sa.Column("source_name", sa.String(200), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("city", sa.String(64)),
        sa.Column("start_date", sa.Date()),
        sa.Column("description", sa.Text()),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("review_note", sa.String(500)),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("published_event_id", sa.Uuid(), sa.ForeignKey("events.id", ondelete="SET NULL")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("status IN ('pending', 'rejected', 'published')", name="ck_discovery_status"),
    )
    op.create_index("ix_discovery_status_created", "discovery_candidates", ["status", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_discovery_status_created", table_name="discovery_candidates")
    op.drop_table("discovery_candidates")
