"""已发布赛事的周边资料独立审核。"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0007_nearby_review"
down_revision = "0006_event_nearby_places"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "nearby_review_drafts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("event_id", sa.Uuid(), sa.ForeignKey("events.id", ondelete="CASCADE"), nullable=False),
        sa.Column("places", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("review_note", sa.String(500)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_nearby_review_event_status", "nearby_review_drafts", ["event_id", "status"])
    op.create_index("ux_nearby_review_pending_event", "nearby_review_drafts", ["event_id"],
                    unique=True, postgresql_where=sa.text("status = 'pending'"))


def downgrade() -> None:
    op.drop_index("ux_nearby_review_pending_event", table_name="nearby_review_drafts")
    op.drop_index("ix_nearby_review_event_status", table_name="nearby_review_drafts")
    op.drop_table("nearby_review_drafts")
