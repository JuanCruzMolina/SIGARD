"""Capa de barrios (Iteración 0 de Situación actual): delimitación DGEyC 2025 digitalizada.

Schema only. Los polígonos son aproximados y no son epidemiológicos; no contiene casos.
"""

from alembic import op
from geoalchemy2 import Geometry
import sqlalchemy as sa


revision = "20261201_01"
down_revision = "20261114_06"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "neighborhoods",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("code", sa.String(64), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("source", sa.String(200), nullable=False),
        sa.Column("source_version", sa.String(80), nullable=False),
        sa.Column("geom", Geometry("GEOMETRY", srid=4326, spatial_index=False), nullable=False),
        sa.Column("area_m2", sa.Float(), nullable=False),
        sa.Column("review_status", sa.String(10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("review_status IN ('ok', 'dudoso')", name="neighborhoods_review_status_check"),
        sa.CheckConstraint("area_m2 > 0", name="neighborhoods_area_check"),
    )
    op.create_index("ix_neighborhoods_code", "neighborhoods", ["code"], unique=True)
    op.create_index("ix_neighborhoods_geom", "neighborhoods", ["geom"], postgresql_using="gist")


def downgrade() -> None:
    op.drop_index("ix_neighborhoods_geom", table_name="neighborhoods", postgresql_using="gist")
    op.drop_index("ix_neighborhoods_code", table_name="neighborhoods")
    op.drop_table("neighborhoods")
