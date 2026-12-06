"""为候选赛事保存完整草稿和核实证据，供管理员只审查与发布。"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0005_discovery_review_drafts"
down_revision = "0004_discovery_sources"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("discovery_candidates", sa.Column("proposal", postgresql.JSONB()))
    op.add_column("discovery_candidates", sa.Column("evidence", postgresql.JSONB()))


def downgrade() -> None:
    op.drop_column("discovery_candidates", "evidence")
    op.drop_column("discovery_candidates", "proposal")
