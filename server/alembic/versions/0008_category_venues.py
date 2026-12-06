"""按比赛项目保存起终点名称，防止全马半马位置混用。"""
import sqlalchemy as sa
from alembic import op

revision = "0008_category_venues"
down_revision = "0007_nearby_review"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("race_categories", sa.Column("start_venue", sa.String(200)))
    op.add_column("race_categories", sa.Column("finish_venue", sa.String(200)))


def downgrade() -> None:
    op.drop_column("race_categories", "finish_venue")
    op.drop_column("race_categories", "start_venue")
