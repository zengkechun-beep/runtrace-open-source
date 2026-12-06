"""新增 AI 研究任务表：来源页面 → 待审草稿的工作队列。"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0009_research_jobs"
down_revision = "0008_category_venues"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "research_jobs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("kind", sa.String(20), nullable=False, server_default="lead"),
        sa.Column("target", sa.String(300), nullable=False),
        sa.Column("city", sa.String(64)),
        sa.Column("year", sa.Integer()),
        sa.Column("note", sa.String(500)),
        sa.Column("status", sa.String(20), nullable=False, server_default="queued"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="2"),
        sa.Column("candidate_id", sa.Uuid(),
                  sa.ForeignKey("discovery_candidates.id", ondelete="SET NULL")),
        sa.Column("seed_url", sa.String(500)),
        sa.Column("page_urls", postgresql.JSONB()),
        sa.Column("result", postgresql.JSONB()),
        sa.Column("gaps", postgresql.JSONB()),
        sa.Column("error", sa.Text()),
        sa.Column("model", sa.String(64)),
        sa.Column("tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_research_jobs_status", "research_jobs", ["status"])
    op.create_index("ix_research_jobs_candidate_id", "research_jobs", ["candidate_id"])


def downgrade() -> None:
    op.drop_index("ix_research_jobs_candidate_id", table_name="research_jobs")
    op.drop_index("ix_research_jobs_status", table_name="research_jobs")
    op.drop_table("research_jobs")
