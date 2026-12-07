"""Situación actual, Iteración C: lotes de importación SISA y su staging, y la clave de confirmed_cases.batch_id.

Sin columnas de identidad: el staging guarda sólo celdas de columnas de caso ya normalizadas (ver sisa_rows.py).
"""

from alembic import op
import sqlalchemy as sa


revision = "20261201_03"
down_revision = "20261201_02"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "case_import_batches",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("file_name", sa.String(120), nullable=False),
        sa.Column("file_sha256", sa.String(64), nullable=False),
        sa.Column("sheet_name", sa.String(64), nullable=False),
        sa.Column("reference_date_source", sa.String(10), nullable=False),
        sa.Column("rows_read", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rows_valid", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rows_error", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rows_duplicate", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ignored_columns", sa.JSON(), nullable=False),
        sa.Column("mapping_json", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("code", name="uq_case_import_batches_code"),
        sa.CheckConstraint("status IN ('validado', 'importando', 'importado', 'fallido')", name="case_import_batches_status_check"),
        sa.CheckConstraint("reference_date_source IN ('fis')", name="case_import_batches_reference_check"),
        sa.CheckConstraint(
            "rows_read >= 0 AND rows_valid >= 0 AND rows_error >= 0 AND rows_duplicate >= 0",
            name="case_import_batches_counts_check",
        ),
    )

    op.create_table(
        "case_import_rows",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("batch_id", sa.Integer(), sa.ForeignKey("case_import_batches.id", ondelete="CASCADE"), nullable=False),
        sa.Column("source_row", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("cells_json", sa.JSON(), nullable=False),
        sa.Column("neighborhood_id", sa.Integer(), sa.ForeignKey("neighborhoods.id"), nullable=True),
        sa.UniqueConstraint("batch_id", "source_row", name="uq_case_import_rows_batch_row"),
        sa.CheckConstraint("status IN ('valida', 'error', 'duplicada')", name="case_import_rows_status_check"),
    )

    with op.batch_alter_table("confirmed_cases") as batch_op:
        batch_op.create_foreign_key(
            "fk_confirmed_cases_batch_id", "case_import_batches", ["batch_id"], ["id"]
        )
    op.create_index("ix_confirmed_cases_batch_id", "confirmed_cases", ["batch_id"])


def downgrade() -> None:
    op.drop_index("ix_confirmed_cases_batch_id", table_name="confirmed_cases")
    with op.batch_alter_table("confirmed_cases") as batch_op:
        batch_op.drop_constraint("fk_confirmed_cases_batch_id", type_="foreignkey")
    op.drop_table("case_import_rows")
    op.drop_table("case_import_batches")
