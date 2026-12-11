import uuid
from datetime import date, datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import UserDefinedType

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class PortableGeometry(UserDefinedType):
    """PostGIS en ejecución y texto GeoJSON en las pruebas SQLite aisladas."""

    cache_ok = True

    def get_col_spec(self, **_kwargs) -> str:
        return "geometry(GEOMETRY,4326)"


@compiles(PortableGeometry, "sqlite")
def compile_portable_geometry_sqlite(_type, _compiler, **_kwargs) -> str:
    return "TEXT"


class User(Base):
    __tablename__ = "usuarios"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(150), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    rol: Mapped[str] = mapped_column(String(20), default="user")
    active: Mapped[bool] = mapped_column("activo", Boolean, default=True)
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (Index("uq_usuarios_email_normalized", func.lower(func.trim(email)), unique=True),)


class AdminAccountAudit(Base):
    __tablename__ = "admin_account_audit"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    target_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    action: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CitizenReport(Base):
    __tablename__ = "citizen_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    tracking_code: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    submission_key_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    category: Mapped[str] = mapped_column(String(64), index=True)
    description: Mapped[str] = mapped_column(Text)
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    address_reference: Mapped[str | None] = mapped_column(String(200), nullable=True)
    neighborhood: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(40), default="recibido", index=True)
    public_status_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    possible_duplicate_of: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("citizen_reports.id", ondelete="SET NULL"), nullable=True
    )
    privacy_notice_version: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    retention_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)

    audits: Mapped[list["CitizenReportAudit"]] = relationship(
        back_populates="report", cascade="all, delete-orphan"
    )


class CitizenReportAudit(Base):
    __tablename__ = "citizen_report_audit"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    report_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("citizen_reports.id", ondelete="CASCADE"), nullable=True, index=True
    )
    actor_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    action: Mapped[str] = mapped_column(String(60))
    changes_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    report: Mapped[CitizenReport | None] = relationship(back_populates="audits")


class PublicationBatch(Base):
    __tablename__ = "publication_batches"
    __table_args__ = (
        CheckConstraint("status IN ('staged', 'published', 'retired')", name="publication_batches_status_check"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    version: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    input_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="staged", index=True)
    default_cutoff_date: Mapped[date] = mapped_column(Date, nullable=False)
    metadata_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    model_evaluation_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PublicationWeek(Base):
    __tablename__ = "publication_weeks"

    batch_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("publication_batches.id", ondelete="CASCADE"), primary_key=True
    )
    cutoff_date: Mapped[date] = mapped_column(Date, primary_key=True)
    target_week_start: Mapped[date] = mapped_column(Date, nullable=False)
    target_week_end: Mapped[date] = mapped_column(Date, nullable=False)
    cutoff_label: Mapped[str] = mapped_column(String(40), nullable=False)
    target_week_label: Mapped[str] = mapped_column(String(80), nullable=False)
    has_temporal_prediction: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    has_experimental_spatial: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class TemporalPrediction(Base):
    __tablename__ = "temporal_predictions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["batch_id", "cutoff_date"],
            ["publication_weeks.batch_id", "publication_weeks.cutoff_date"],
            ondelete="CASCADE",
        ),
        CheckConstraint("predicted_cases >= 0", name="temporal_predictions_nonnegative_check"),
    )

    batch_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    cutoff_date: Mapped[date] = mapped_column(Date, primary_key=True)
    target_week_start: Mapped[date] = mapped_column(Date, nullable=False)
    target_week_end: Mapped[date] = mapped_column(Date, nullable=False)
    predicted_cases: Mapped[float] = mapped_column(Float, nullable=False)
    predicted_cases_rounded: Mapped[int] = mapped_column(Integer, nullable=False)
    official_cases: Mapped[float | None] = mapped_column(Float, nullable=True)
    absolute_error: Mapped[float | None] = mapped_column(Float, nullable=True)
    persistence_prediction: Mapped[float | None] = mapped_column(Float, nullable=True)
    persistence_absolute_error: Mapped[float | None] = mapped_column(Float, nullable=True)


class TerritorialRadio(Base):
    __tablename__ = "territorial_radios"
    __table_args__ = (
        UniqueConstraint("batch_id", "radio_id", name="uq_territorial_radios_batch_radio"),
        CheckConstraint("population >= 0", name="territorial_radios_population_check"),
        CheckConstraint("households >= 0", name="territorial_radios_households_check"),
        CheckConstraint("dwellings >= 0", name="territorial_radios_dwellings_check"),
        CheckConstraint("area_km2 > 0", name="territorial_radios_area_check"),
        CheckConstraint("percentile >= 0 AND percentile <= 100", name="territorial_radios_percentile_check"),
        CheckConstraint(
            "relative_level IN ('very_low', 'low', 'medium', 'high')",
            name="territorial_radios_level_check",
        ),
    )

    batch_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("publication_batches.id", ondelete="CASCADE"), primary_key=True
    )
    radio_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    population: Mapped[int] = mapped_column(Integer, nullable=False)
    population_density: Mapped[float] = mapped_column(Float, nullable=False)
    households: Mapped[int] = mapped_column(Integer, nullable=False)
    dwellings: Mapped[int] = mapped_column(Integer, nullable=False)
    area_km2: Mapped[float] = mapped_column(Float, nullable=False)
    demographic_residential_component: Mapped[float] = mapped_column(Float, nullable=False)
    density_component: Mapped[float] = mapped_column(Float, nullable=False)
    territorial_context_score: Mapped[float] = mapped_column(Float, nullable=False)
    percentile: Mapped[float] = mapped_column(Float, nullable=False)
    relative_level: Mapped[str] = mapped_column(String(20), nullable=False)
    geom: Mapped[object] = mapped_column(PortableGeometry(), nullable=False)


class ExperimentalSpatialResult(Base):
    __tablename__ = "experimental_spatial_results"
    __table_args__ = (
        ForeignKeyConstraint(
            ["batch_id", "cutoff_date"],
            ["publication_weeks.batch_id", "publication_weeks.cutoff_date"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["batch_id", "radio_id"],
            ["territorial_radios.batch_id", "territorial_radios.radio_id"],
            ondelete="CASCADE",
        ),
        CheckConstraint("experimental_spatial_score >= 0", name="experimental_spatial_score_check"),
        CheckConstraint("percentile >= 0 AND percentile <= 100", name="experimental_spatial_percentile_check"),
        CheckConstraint(
            "relative_level IN ('very_low', 'low', 'medium', 'high')",
            name="experimental_spatial_level_check",
        ),
    )

    batch_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    cutoff_date: Mapped[date] = mapped_column(Date, primary_key=True)
    radio_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    target_week_start: Mapped[date] = mapped_column(Date, nullable=False)
    target_week_end: Mapped[date] = mapped_column(Date, nullable=False)
    experimental_spatial_score: Mapped[float] = mapped_column(Float, nullable=False)
    percentile: Mapped[float] = mapped_column(Float, nullable=False)
    relative_level: Mapped[str] = mapped_column(String(20), nullable=False)
    synthetic_scenario: Mapped[str] = mapped_column(String(80), nullable=False)


class PreventionSection(Base):
    """Editable preventive content: a working copy plus the last published snapshot.

    The public API reads only ``published_json`` while ``status`` is published, so
    later edits to the working copy never leak before an explicit publication.
    """

    __tablename__ = "prevention_sections"
    __table_args__ = (
        CheckConstraint("status IN ('draft', 'published')", name="prevention_sections_status_check"),
        CheckConstraint("position >= 0 AND position <= 1000", name="prevention_sections_position_check"),
        CheckConstraint("version >= 0", name="prevention_sections_version_check"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="draft", index=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    published_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    updated_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    published_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Optimistic locking: concurrent stale writes fail instead of overwriting.
    __mapper_args__ = {"version_id_col": revision}


class PreventionAudit(Base):
    __tablename__ = "prevention_audit"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    section_id: Mapped[int] = mapped_column(
        ForeignKey("prevention_sections.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # NULL only for the system initial import; every admin action has an actor.
    actor_user_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    before_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    after_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class InternalAlertRule(Base):
    """Administrator-defined rule over already integrated predictions (internal channel only)."""

    __tablename__ = "internal_alert_rules"
    __table_args__ = (
        CheckConstraint("capability IN ('presence', 'quantity')", name="internal_alert_rules_capability_check"),
        CheckConstraint("consecutive_weeks >= 1 AND consecutive_weeks <= 4", name="internal_alert_rules_consecutive_check"),
        CheckConstraint("(capability = 'presence' AND threshold IS NULL) OR (capability = 'quantity' AND threshold >= 5)",
                        name="internal_alert_rules_threshold_check"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    capability: Mapped[str] = mapped_column(String(20), nullable=False)
    model: Mapped[str] = mapped_column(String(64), nullable=False)
    radio_ids: Mapped[list | None] = mapped_column(JSON, nullable=True)  # NULL = whole common territory
    threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    consecutive_weeks: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    updated_by_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __mapper_args__ = {"version_id_col": revision}


class InternalAlertEvaluation(Base):
    __tablename__ = "internal_alert_evaluations"
    __table_args__ = (CheckConstraint("status IN ('completed', 'no_data')", name="internal_alert_evaluations_status_check"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    target_week: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    source_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    summary_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    triggered_by_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class InternalAlertCandidate(Base):
    """Only disclosed (protected) values are stored. There is no published state."""

    __tablename__ = "internal_alert_candidates"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'approved_internal', 'discarded')", name="internal_alert_candidates_status_check"),
        CheckConstraint("discard_reason IS NULL OR discard_reason IN ('false_alarm', 'insufficient_context', 'duplicate', 'other')",
                        name="internal_alert_candidates_reason_check"),
        UniqueConstraint("rule_id", "rule_revision", "target_week", "radio_id", name="uq_internal_alert_candidate"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    rule_id: Mapped[int] = mapped_column(ForeignKey("internal_alert_rules.id"), nullable=False, index=True)
    rule_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    rule_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    evaluation_id: Mapped[int] = mapped_column(ForeignKey("internal_alert_evaluations.id"), nullable=False)
    target_week: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    radio_id: Mapped[str] = mapped_column(String(16), nullable=False)
    evidence_json: Mapped[list] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending", index=True)
    decision_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    discard_reason: Mapped[str | None] = mapped_column(String(30), nullable=True)
    decided_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    __mapper_args__ = {"version_id_col": revision}


class InternalAlertAudit(Base):
    __tablename__ = "internal_alert_audit"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    action: Mapped[str] = mapped_column(String(40), nullable=False)
    entity: Mapped[str] = mapped_column(String(20), nullable=False)
    entity_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    before_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    after_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class Neighborhood(Base):
    """Barrio del plano DGEyC 2025 (digitalización aproximada). Sólo delimitación: no es dato epidemiológico."""

    __tablename__ = "neighborhoods"
    __table_args__ = (
        CheckConstraint("review_status IN ('ok', 'dudoso')", name="neighborhoods_review_status_check"),
        CheckConstraint("area_m2 > 0", name="neighborhoods_area_check"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    source: Mapped[str] = mapped_column(String(200), nullable=False)
    source_version: Mapped[str] = mapped_column(String(80), nullable=False)
    geom: Mapped[object] = mapped_column(PortableGeometry(), nullable=False)
    area_m2: Mapped[float] = mapped_column(Float, nullable=False)
    review_status: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ConfirmedCase(Base):
    """Caso confirmado georreferenciado (Situación actual, Iteración A). Sin columnas de identidad."""

    __tablename__ = "confirmed_cases"
    __table_args__ = (
        CheckConstraint("origin IN ('manual', 'excel_sisa')", name="confirmed_cases_origin_check"),
        CheckConstraint("status IN ('activo', 'retirado')", name="confirmed_cases_status_check"),
        CheckConstraint("classification = 'confirmado'", name="confirmed_cases_classification_check"),
        CheckConstraint("epi_week >= 1 AND epi_week <= 53", name="confirmed_cases_epi_week_check"),
        CheckConstraint("latitude >= -90 AND latitude <= 90", name="confirmed_cases_latitude_check"),
        CheckConstraint("longitude >= -180 AND longitude <= 180", name="confirmed_cases_longitude_check"),
        Index("ix_confirmed_cases_confirmed_on", "confirmed_on"),
        Index("ix_confirmed_cases_status", "status"),
        Index("ix_confirmed_cases_neighborhood_id", "neighborhood_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    address: Mapped[str] = mapped_column(String(160), nullable=False)
    neighborhood_id: Mapped[int | None] = mapped_column(ForeignKey("neighborhoods.id"), nullable=True)
    confirmed_on: Mapped[date] = mapped_column(Date, nullable=False)
    symptoms_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notified_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    epi_year: Mapped[int] = mapped_column(Integer, nullable=False)
    epi_week: Mapped[int] = mapped_column(Integer, nullable=False)
    classification: Mapped[str] = mapped_column(String(20), nullable=False, default="confirmado")
    origin: Mapped[str] = mapped_column(String(20), nullable=False)
    # Lote de importación SISA (Iteración C). NULL en las cargas manuales y en los datos sembrados.
    batch_id: Mapped[int | None] = mapped_column(ForeignKey("case_import_batches.id"), nullable=True, index=True)
    source_row: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="activo")
    is_fictitious: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ConfirmedCaseAudit(Base):
    """Auditoría de casos y clima. `case_id` es NULL en `weather_upsert` (el clima no es un caso)."""

    __tablename__ = "confirmed_case_audit"
    __table_args__ = (
        CheckConstraint(
            "action IN ('create', 'update', 'withdraw', 'import', 'view_detail', 'weather_upsert')",
            name="confirmed_case_audit_action_check",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    case_id: Mapped[int | None] = mapped_column(ForeignKey("confirmed_cases.id"), nullable=True, index=True)
    actor_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    action: Mapped[str] = mapped_column(String(20), nullable=False)
    changes_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class WeeklyWeather(Base):
    """Clima semanal por semana epidemiológica (una fila por año+SE)."""

    __tablename__ = "weekly_weather"
    __table_args__ = (
        UniqueConstraint("epi_year", "epi_week", name="uq_weekly_weather_epi_week"),
        CheckConstraint("epi_week >= 1 AND epi_week <= 53", name="weekly_weather_epi_week_check"),
        CheckConstraint("temp_min <= temp_mean AND temp_mean <= temp_max", name="weekly_weather_temp_order_check"),
        CheckConstraint("rain_days IS NULL OR (rain_days >= 0 AND rain_days <= 7)", name="weekly_weather_rain_days_check"),
        CheckConstraint("humidity_mean >= 0 AND humidity_mean <= 100", name="weekly_weather_humidity_check"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epi_year: Mapped[int] = mapped_column(Integer, nullable=False)
    epi_week: Mapped[int] = mapped_column(Integer, nullable=False)
    temp_max: Mapped[float] = mapped_column(Float, nullable=False)
    temp_min: Mapped[float] = mapped_column(Float, nullable=False)
    temp_mean: Mapped[float] = mapped_column(Float, nullable=False)
    rain: Mapped[bool] = mapped_column(Boolean, nullable=False)
    rain_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    humidity_mean: Mapped[float] = mapped_column(Float, nullable=False)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    updated_by: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class CaseImportBatch(Base):
    """Lote de importación de un Excel SISA (Iteración C). Guarda contadores y el mapeo, nunca el archivo."""

    __tablename__ = "case_import_batches"
    __table_args__ = (
        CheckConstraint(
            "status IN ('validado', 'importando', 'importado', 'fallido', 'borrado')", name="case_import_batches_status_check"
        ),
        CheckConstraint("reference_date_source IN ('fis', 'muestra', 'mixta')", name="case_import_batches_reference_check"),
        CheckConstraint(
            "rows_read >= 0 AND rows_valid >= 0 AND rows_error >= 0 AND rows_duplicate >= 0",
            name="case_import_batches_counts_check",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    file_name: Mapped[str] = mapped_column(String(120), nullable=False)
    file_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    # Hoja del libro de la que se leyeron las filas (nombre del libro, no un valor de datos).
    sheet_name: Mapped[str] = mapped_column(String(64), nullable=False)
    # Origen de la fecha de referencia de las filas válidas: «fis» (inicio de síntomas), «muestra» (toma de muestra,
    # cuando la fila no tiene FIS) o «mixta».
    reference_date_source: Mapped[str] = mapped_column(String(10), nullable=False)
    rows_read: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows_valid: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows_error: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rows_duplicate: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Nombres canónicos de las columnas de identidad detectadas (sin valores).
    ignored_columns: Mapped[list] = mapped_column(JSON, nullable=False)
    # Lista de {column, source, target, status}: el mapeo corregible. `source` es el encabezado tal como viene (hasta
    # 60 caracteres), también el de columnas no reconocidas; nunca se guardan sus valores.
    mapping_json: Mapped[list] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(12), nullable=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Borrado de la carga: sus casos activos pasan a «retirado». Nulos mientras el lote no se borró.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_by: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    deleted_cases: Mapped[int | None] = mapped_column(Integer, nullable=True)


class CaseImportRow(Base):
    """Fila de staging de una carga SISA. Sólo celdas de columnas de caso, ya normalizadas: sin identidad."""

    __tablename__ = "case_import_rows"
    __table_args__ = (
        CheckConstraint("status IN ('valida', 'error', 'duplicada')", name="case_import_rows_status_check"),
        UniqueConstraint("batch_id", "source_row", name="uq_case_import_rows_batch_row"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("case_import_batches.id", ondelete="CASCADE"), nullable=False)
    source_row: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # {"<columna>": {"v": valor normalizado o null, "bad": motivo o null}}; la columna es la del archivo.
    cells_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    neighborhood_id: Mapped[int | None] = mapped_column(ForeignKey("neighborhoods.id"), nullable=True)


class NeighborhoodPublication(Base):
    """Foto publicada del mapa por barrio para un bloque de 4 SE. `items_json` guarda sólo lo público: `cases` es un
    entero desde el umbral, 0 sin casos o null por debajo del umbral; nunca una cantidad entre 1 y umbral−1."""

    __tablename__ = "neighborhood_publications"
    __table_args__ = (
        UniqueConstraint("epi_year", "block", name="uq_neighborhood_publications_block"),
        CheckConstraint("block >= 1 AND block <= 13", name="neighborhood_publications_block_check"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epi_year: Mapped[int] = mapped_column(Integer, nullable=False)
    block: Mapped[int] = mapped_column(Integer, nullable=False)
    # Último día con datos: el menor entre el día de publicación y el fin del bloque.
    through: Mapped[date] = mapped_column(Date, nullable=False)
    threshold: Mapped[int] = mapped_column(Integer, nullable=False)
    show_ranking: Mapped[bool] = mapped_column(Boolean, nullable=False)
    fictitious: Mapped[bool] = mapped_column(Boolean, nullable=False)
    items_json: Mapped[list] = mapped_column(JSON, nullable=False)
    published_by: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class NeighborhoodPublicationAudit(Base):
    """Publicar, actualizar o despublicar un bloque. Se escribe en la misma transacción que la acción."""

    __tablename__ = "neighborhood_publication_audit"
    __table_args__ = (
        CheckConstraint("action IN ('publish', 'update', 'withdraw')", name="neighborhood_publication_audit_action_check"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epi_year: Mapped[int] = mapped_column(Integer, nullable=False)
    block: Mapped[int] = mapped_column(Integer, nullable=False)
    actor_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), nullable=False)
    action: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
