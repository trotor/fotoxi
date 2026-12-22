"""remember user decisions over missing files; unhide AI failures

Adds images.decision_before_missing and repairs rows earlier versions damaged:
- kept/rejected overwritten with "indexed" or "error" (by the AI phase, or by a
  file going missing and coming back). Undoing a decision clears its timestamp,
  so a timestamp on such a row means the decision was lost, not undone.
- images hidden as "error" only because the AI analysis failed.

Revision ID: c3a7e19d5f42
Revises: 4fbc1d948603
Create Date: 2026-12-23 00:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c3a7e19d5f42'
down_revision: Union[str, Sequence[str], None] = '4fbc1d948603'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_AI_ERROR = "status = 'error' AND error_message LIKE 'AI analysis%'"
_DECIDED = "(kept_at IS NOT NULL OR rejected_at IS NOT NULL)"
_DECISION = (
    "CASE WHEN rejected_at IS NULL OR kept_at > rejected_at "
    "THEN 'kept' ELSE 'rejected' END"
)


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('images', schema=None) as batch_op:
        batch_op.add_column(sa.Column('decision_before_missing', sa.Text(), nullable=True))

    op.execute(
        f"UPDATE images SET decision_before_missing = {_DECISION} "
        f"WHERE status = 'missing' AND {_DECIDED}"
    )
    op.execute(
        f"UPDATE images SET status = {_DECISION} "
        f"WHERE {_DECIDED} AND (status = 'indexed' OR ({_AI_ERROR}))"
    )
    # Never read properly (no size, no fingerprint): the next run does it again.
    op.execute(
        "UPDATE images SET status = 'pending', error_message = NULL "
        f"WHERE {_AI_ERROR} AND width IS NULL AND phash IS NULL"
    )
    op.execute(f"UPDATE images SET status = 'indexed' WHERE {_AI_ERROR}")


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('images', schema=None) as batch_op:
        batch_op.drop_column('decision_before_missing')
