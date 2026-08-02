"""track when a client last saw a running timer

Advisory only — it never changes how elapsed time is computed. It lets the app
notice a timer that has been running unwatched and ask what to do about it.

Revision ID: 0002
Revises: 0001
Create Date: 2026-08-01
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "sessions",
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Existing running timers have never been seen by a heartbeat. Seed them from
    # their start so they read as "unwatched since they began" rather than NULL,
    # which keeps the recovery prompt's arithmetic simple.
    op.execute("update sessions set last_seen_at = started_at where ended_at is null")


def downgrade() -> None:
    op.drop_column("sessions", "last_seen_at")
