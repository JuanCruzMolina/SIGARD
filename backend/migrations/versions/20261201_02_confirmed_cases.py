"""Situación actual, Iteración A: casos confirmados, auditoría y clima semanal.

Schema only. Sin columnas de identidad. `confirmed_cases.batch_id` y `source_row` quedan sin FK: la tabla
`case_import_batches` llega en la Iteración C (esa migración agregará la clave).
"""

from alembic import op
import sqlalchemy as sa


revision = "20261201_02"
down_revision = "20261201_01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "confirmed_cases",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("address", sa.String(160), nullable=False),
        sa.Column("neighborhood_id", sa.Integer(), sa.ForeignKey("neighborhoods.id"), nullable=True),
        sa.Column("confirmed_on", sa.Date(), nullable=False),
        sa.Column("symptoms_on", sa.Date(), nullable=True),
        sa.Column("notified_on", sa.Date(), nullable=True),
        sa.Column("epi_year", sa.Integer(), nullable=False),
        sa.Column("epi_week", sa.Integer(), nullable=False),
        sa.Column("classification", sa.String(20), nullable=False, server_default="confirmado"),
        sa.Column("origin", sa.String(20), nullable=False),
        sa.Column("batch_id", sa.Integer(), nullable=True),
        sa.Column("source_row", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(10), nullable=False, server_default="activo"),
        sa.Column("is_fictitious", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("origin IN ('manual', 'excel_sisa')", name="confirmed_cases_origin_check"),
        sa.CheckConstraint("status IN ('activo', 'retirado')", name="confirmed_cases_status_check"),
        sa.CheckConstraint("classification = 'confirmado'", name="confirmed_cases_classification_check"),
        sa.CheckConstraint("epi_week >= 1 AND epi_week <= 53", name="confirmed_cases_epi_week_check"),
        sa.CheckConstraint("latitude >= -90 AND latitude <= 90", name="confirmed_cases_latitude_check"),
        sa.CheckConstraint("longitude >= -180 AND longitude <= 180", name="confirmed_cases_longitude_check"),
    )
    op.create_index("ix_confirmed_cases_confirmed_on", "confirmed_cases", ["confirmed_on"])
    op.create_index("ix_confirmed_cases_status", "confirmed_cases", ["status"])
    op.create_index("ix_confirmed_cases_neighborhood_id", "confirmed_cases", ["neighborhood_id"])

    op.create_table(
        "confirmed_case_audit",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("case_id", sa.Integer(), sa.ForeignKey("confirmed_cases.id"), nullable=True),
        sa.Column("actor_id", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("changes_json", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "action IN ('create', 'update', 'withdraw', 'import', 'view_detail', 'weather_upsert')",
            name="confirmed_case_audit_action_check",
        ),
    )
    op.create_index("ix_confirmed_case_audit_case_id", "confirmed_case_audit", ["case_id"])
    op.create_index("ix_confirmed_case_audit_created_at", "confirmed_case_audit", ["created_at"])

    op.create_table(
        "weekly_weather",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("epi_year", sa.Integer(), nullable=False),
        sa.Column("epi_week", sa.Integer(), nullable=False),
        sa.Column("temp_max", sa.Float(), nullable=False),
        sa.Column("temp_min", sa.Float(), nullable=False),
        sa.Column("temp_mean", sa.Float(), nullable=False),
        sa.Column("rain", sa.Boolean(), nullable=False),
        sa.Column("rain_days", sa.Integer(), nullable=True),
        sa.Column("humidity_mean", sa.Float(), nullable=False),
        sa.Column("source", sa.String(120), nullable=False),
        sa.Column("updated_by", sa.Integer(), sa.ForeignKey("usuarios.id"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("epi_year", "epi_week", name="uq_weekly_weather_epi_week"),
        sa.CheckConstraint("epi_week >= 1 AND epi_week <= 53", name="weekly_weather_epi_week_check"),
        sa.CheckConstraint("temp_min <= temp_mean AND temp_mean <= temp_max", name="weekly_weather_temp_order_check"),
        sa.CheckConstraint("rain_days IS NULL OR (rain_days >= 0 AND rain_days <= 7)", name="weekly_weather_rain_days_check"),
        sa.CheckConstraint("humidity_mean >= 0 AND humidity_mean <= 100", name="weekly_weather_humidity_check"),
    )


def downgrade() -> None:
    op.drop_table("weekly_weather")
    op.drop_index("ix_confirmed_case_audit_created_at", table_name="confirmed_case_audit")
    op.drop_index("ix_confirmed_case_audit_case_id", table_name="confirmed_case_audit")
    op.drop_table("confirmed_case_audit")
    op.drop_index("ix_confirmed_cases_neighborhood_id", table_name="confirmed_cases")
    op.drop_index("ix_confirmed_cases_status", table_name="confirmed_cases")
    op.drop_index("ix_confirmed_cases_confirmed_on", table_name="confirmed_cases")
    op.drop_table("confirmed_cases")
