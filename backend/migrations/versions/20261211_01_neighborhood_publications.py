"""Publicación del mapa por barrio: fotos por bloque de 4 SE y su auditoría.

Tablas nuevas `neighborhood_publications` (única por año y bloque) y `neighborhood_publication_audit`. No modifica
tablas existentes.
"""

import sqlalchemy as sa
from alembic import op


revision = "20261211_01"
down_revision = "20261209_02"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "neighborhood_publications",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("epi_year", sa.Integer(), nullable=False),
        sa.Column("block", sa.Integer(), nullable=False),
        sa.Column("through", sa.Date(), nullable=False),
        sa.Column("threshold", sa.Integer(), nullable=False),
        sa.Column("show_ranking", sa.Boolean(), nullable=False),
        sa.Column("fictitious", sa.Boolean(), nullable=False),
        sa.Column("items_json", sa.JSON(), nullable=False),
        sa.Column("published_by", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("epi_year", "block", name="uq_neighborhood_publications_block"),
        sa.CheckConstraint("block >= 1 AND block <= 13", name="neighborhood_publications_block_check"),
    )
    op.create_table(
        "neighborhood_publication_audit",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("epi_year", sa.Integer(), nullable=False),
        sa.Column("block", sa.Integer(), nullable=False),
        sa.Column("actor_id", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("action", sa.String(10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("action IN ('publish', 'update', 'withdraw')", name="neighborhood_publication_audit_action_check"),
    )
    op.create_index(
        "ix_neighborhood_publication_audit_created_at", "neighborhood_publication_audit", ["created_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_neighborhood_publication_audit_created_at", table_name="neighborhood_publication_audit")
    op.drop_table("neighborhood_publication_audit")
    op.drop_table("neighborhood_publications")
