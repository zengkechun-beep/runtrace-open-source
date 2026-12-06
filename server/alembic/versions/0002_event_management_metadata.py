"""赛事管理元数据：简介、赛事级报名时间、来源名称、最后核实时间。

Revision ID: 0002_event_management_metadata
Revises: 0001_initial
Create Date: 2026-11-17

说明（第十阶段）：
- 五个字段全部可为空，兼容既有数据（历史行保持 NULL，不会回填猜测值）。
- `last_verified_at` 由服务层维护：只有核实状态发生人工变更时才写入，普通编辑不刷新。
- 不改动 0001_initial 的任何列、约束与索引。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0002_event_management_metadata"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("events", sa.Column("description", sa.Text()))
    op.add_column("events", sa.Column("registration_start", sa.DateTime(timezone=True)))
    op.add_column("events", sa.Column("registration_end", sa.DateTime(timezone=True)))
    op.add_column("events", sa.Column("source_name", sa.String(length=200)))
    op.add_column("events", sa.Column("last_verified_at", sa.DateTime(timezone=True)))

    op.create_check_constraint(
        "ck_events_registration_window",
        "events",
        "registration_start IS NULL OR registration_end IS NULL "
        "OR registration_start <= registration_end",
    )


def downgrade() -> None:
    op.drop_constraint("ck_events_registration_window", "events", type_="check")
    op.drop_column("events", "last_verified_at")
    op.drop_column("events", "source_name")
    op.drop_column("events", "registration_end")
    op.drop_column("events", "registration_start")
    op.drop_column("events", "description")
