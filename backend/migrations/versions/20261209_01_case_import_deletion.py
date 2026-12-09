"""Situación actual: borrar una carga de Excel. El lote admite el estado `borrado` y guarda quién y cuándo.

Sin cambios en confirmed_cases ni en la auditoría: los casos pasan a `retirado` con la acción `withdraw` existente.
"""

from alembic import op
import sqlalchemy as sa


revision = "20261209_01"
down_revision = "20261201_03"
branch_labels = None
depends_on = None

CHECK = "case_import_batches_status_check"
BEFORE = "status IN ('validado', 'importando', 'importado', 'fallido')"
AFTER = "status IN ('validado', 'importando', 'importado', 'fallido', 'borrado')"


def upgrade() -> None:
    with op.batch_alter_table("case_import_batches") as batch_op:
        batch_op.drop_constraint(CHECK, type_="check")
        batch_op.add_column(sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(sa.Column("deleted_by", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("deleted_cases", sa.Integer(), nullable=True))
        batch_op.create_foreign_key("fk_case_import_batches_deleted_by", "usuarios", ["deleted_by"], ["id"])
        batch_op.create_check_constraint(CHECK, AFTER)


def downgrade() -> None:
    # Un lote borrado no existía antes: vuelve a «importado», que es el estado del que salió.
    op.execute("UPDATE case_import_batches SET status = 'importado' WHERE status = 'borrado'")
    with op.batch_alter_table("case_import_batches") as batch_op:
        batch_op.drop_constraint(CHECK, type_="check")
        batch_op.drop_constraint("fk_case_import_batches_deleted_by", type_="foreignkey")
        batch_op.drop_column("deleted_cases")
        batch_op.drop_column("deleted_by")
        batch_op.drop_column("deleted_at")
        batch_op.create_check_constraint(CHECK, BEFORE)
