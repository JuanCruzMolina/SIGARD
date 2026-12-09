"""Situación actual: el lote de Excel admite la fecha de toma de muestra como origen de la fecha de referencia.

`reference_date_source` pasa de `fis` a `fis`, `muestra` o `mixta`. Sin columnas nuevas ni cambios en los casos.
"""

from alembic import op


revision = "20261209_02"
down_revision = "20261209_01"
branch_labels = None
depends_on = None

CHECK = "case_import_batches_reference_check"
BEFORE = "reference_date_source IN ('fis')"
AFTER = "reference_date_source IN ('fis', 'muestra', 'mixta')"


def upgrade() -> None:
    with op.batch_alter_table("case_import_batches") as batch_op:
        batch_op.drop_constraint(CHECK, type_="check")
        batch_op.create_check_constraint(CHECK, AFTER)


def downgrade() -> None:
    # Antes de este cambio todo lote era «fis»: muestra y mixta vuelven a ese valor.
    op.execute("UPDATE case_import_batches SET reference_date_source = 'fis' WHERE reference_date_source IN ('muestra', 'mixta')")
    with op.batch_alter_table("case_import_batches") as batch_op:
        batch_op.drop_constraint(CHECK, type_="check")
        batch_op.create_check_constraint(CHECK, BEFORE)
