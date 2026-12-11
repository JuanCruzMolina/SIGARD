"""Contratos de la API «Situación actual» (admin). Entradas cerradas (`extra="forbid"`) y respuestas explícitas."""

from datetime import date, datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .schemas import clean_anonymous_text
from .sisa_columns import CASE_FIELDS


# Windows no trae base de zonas horarias del sistema y no se agrega ninguna dependencia: Argentina no
# tiene horario de verano desde 2009, así que UTC−3 fijo es equivalente a America/Argentina/Cordoba.
ARGENTINA = timezone(timedelta(hours=-3), "UTC-03:00 (Argentina)")
CaseStatus = Literal["activo", "retirado"]
ADDRESS_MAX_LENGTH = 160
WEATHER_SOURCE_DEFAULT = "Pendiente de definir"


def argentina_today() -> date:
    return datetime.now(ARGENTINA).date()


def as_utc(value: datetime) -> datetime:
    """SQLite devuelve datetimes sin zona: los valores guardados son UTC."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class CaseUpdate(BaseModel):
    """Campos editables de un caso. Coordenadas y origen no son editables en la Iteración A."""

    model_config = ConfigDict(extra="forbid")

    address: str | None = None
    neighborhood_id: int | None = Field(default=None, ge=1)
    confirmed_on: date | None = None
    symptoms_on: date | None = None
    epi_year: int | None = None
    epi_week: int | None = Field(default=None, ge=1, le=53)
    status: CaseStatus | None = None

    @field_validator("address", mode="before")
    @classmethod
    def clean_address(cls, value: str | None) -> str:
        cleaned = clean_anonymous_text(value)
        if not cleaned:
            raise ValueError("La dirección no puede quedar vacía")
        if len(cleaned) > ADDRESS_MAX_LENGTH:
            raise ValueError(f"La dirección admite hasta {ADDRESS_MAX_LENGTH} caracteres")
        return cleaned

    @field_validator("confirmed_on", "epi_year", "epi_week", "status", mode="before")
    @classmethod
    def reject_null_required(cls, value):
        if value is None:
            raise ValueError("Este campo no puede quedar vacío")
        return value

    @field_validator("confirmed_on", "symptoms_on")
    @classmethod
    def not_in_the_future(cls, value: date | None) -> date | None:
        if value is not None and value > argentina_today():
            raise ValueError("La fecha no puede ser futura")
        return value

    @model_validator(mode="after")
    def validate_changes(self):
        if not self.model_fields_set:
            raise ValueError("No se informaron cambios")
        if ("epi_year" in self.model_fields_set) != ("epi_week" in self.model_fields_set):
            raise ValueError("Año y semana epidemiológica deben enviarse juntos")
        return self


class CaseCreate(BaseModel):
    """Carga manual de un caso. `extra="forbid"`: cualquier campo de identidad o desconocido responde 422.

    Las reglas de contenido (ciudad, fechas, dirección, SE, barrio) se validan en la ruta para devolver un
    error por campo; aquí quedan sólo tipos y límites globales.
    """

    model_config = ConfigDict(extra="forbid")

    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    address: str
    neighborhood_id: int | None = Field(default=None, ge=1)
    confirmed_on: date
    symptoms_on: date | None = None
    notified_on: date | None = None
    epi_year: int | None = None
    epi_week: int | None = Field(default=None, ge=1, le=53)
    classification: Literal["confirmado"]


class ImportMappingUpdate(BaseModel):
    """Elige qué columna del Excel provee un campo del caso (`column: null` quita el proveedor). Cerrado."""

    model_config = ConfigDict(extra="forbid")

    target: str
    column: int | None

    @field_validator("target")
    @classmethod
    def known_field(cls, value: str) -> str:
        if value not in CASE_FIELDS:
            raise ValueError("Campo del caso desconocido")
        return value


class NeighborhoodItem(BaseModel):
    id: int
    code: str
    name: str
    review_status: str


class NeighborhoodLocate(BaseModel):
    # Null si el punto cae fuera de la ciudad o de todos los barrios; `inside_city` distingue ambos casos.
    neighborhood: NeighborhoodItem | None
    inside_city: bool


class WeatherUpsert(BaseModel):
    model_config = ConfigDict(extra="forbid")

    epi_year: int
    epi_week: int = Field(ge=1, le=53)
    temp_max: float = Field(ge=-20, le=55, allow_inf_nan=False)
    temp_min: float = Field(ge=-20, le=55, allow_inf_nan=False)
    temp_mean: float | None = Field(default=None, ge=-20, le=55, allow_inf_nan=False)
    rain: bool
    rain_days: int | None = Field(default=None, ge=0, le=7)
    humidity_mean: float = Field(ge=0, le=100, allow_inf_nan=False)
    source: str = Field(default=WEATHER_SOURCE_DEFAULT, min_length=1, max_length=120)

    @field_validator("source", mode="before")
    @classmethod
    def clean_source(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("La fuente no puede quedar vacía")
        return clean_anonymous_text(value) or ""

    @model_validator(mode="after")
    def fill_mean_and_check_order(self):
        if self.temp_mean is None:
            # La media calculada se acota a [mín, máx] tras redondear (p. ej. 20,05 con mín = máx = 20,05).
            mean = round((self.temp_max + self.temp_min) / 2, 1)
            self.temp_mean = min(max(mean, self.temp_min), self.temp_max)
        if not self.temp_min <= self.temp_mean <= self.temp_max:
            raise ValueError("Debe cumplirse temp_mín ≤ temp_media ≤ temp_máx")
        if not self.rain and (self.rain_days or 0) > 0:
            raise ValueError("Sin lluvia no corresponde indicar días con lluvia")
        if self.rain and self.rain_days == 0:
            raise ValueError("Si llovió, indicá al menos 1 día con lluvia o dejá el campo vacío")
        return self


class NeighborhoodRef(BaseModel):
    id: int
    name: str


class CaseItem(BaseModel):
    id: int
    latitude: float
    longitude: float
    address: str
    neighborhood: NeighborhoodRef | None
    confirmed_on: date
    epi_year: int
    epi_week: int
    window_ends_on: date
    in_window: bool
    origin: str
    batch_code: str | None
    source_row: int | None
    is_fictitious: bool


class CaseList(BaseModel):
    items: list[CaseItem]
    total: int
    reference_date: date
    window_days: int


class CaseDetail(BaseModel):
    id: int
    latitude: float
    longitude: float
    address: str
    neighborhood: NeighborhoodRef | None
    confirmed_on: date
    symptoms_on: date | None
    notified_on: date | None
    epi_year: int
    epi_week: int
    classification: str
    origin: str
    batch_code: str | None
    source_row: int | None
    status: CaseStatus
    is_fictitious: bool
    created_at: datetime
    updated_at: datetime


class EpiWeekRef(BaseModel):
    epi_year: int
    epi_week: int
    start: date
    end: date


class EpiWeekCases(EpiWeekRef):
    cases: int


class EpiWeekCasesList(BaseModel):
    items: list[EpiWeekCases]


class YearCaseItem(BaseModel):
    """Caso en la vista anual: sin dirección ni campos de ventana."""

    id: int
    latitude: float
    longitude: float
    neighborhood: NeighborhoodRef | None
    confirmed_on: date
    epi_year: int
    epi_week: int
    origin: str
    is_fictitious: bool


class YearCaseList(BaseModel):
    epi_year: int
    total: int
    items: list[YearCaseItem]


class LastLoad(BaseModel):
    at: datetime
    origin: str
    rows: int | None


class CalendarLimit(BaseModel):
    verified_until: date
    version: str


class CaseSummary(BaseModel):
    reference_date: date
    window_days: int
    active_in_window: int
    # Null cuando la referencia cae fuera del calendario verificado (no se extrapola).
    current_epi_week: EpiWeekRef | None
    calendar_limit: CalendarLimit
    neighborhoods_with_cases: int
    neighborhoods_total: int
    last_load: LastLoad | None


class WeatherOut(BaseModel):
    epi_year: int
    epi_week: int
    start: date
    end: date
    temp_max: float
    temp_min: float
    temp_mean: float
    rain: bool
    rain_days: int | None
    humidity_mean: float
    source: str
    updated_at: datetime


class PublicationCreate(BaseModel):
    """Publicar o actualizar la foto pública de un bloque de 4 SE del mapa por barrio."""

    model_config = ConfigDict(extra="forbid")

    epi_year: int
    block: int = Field(ge=1, le=13)
    show_ranking: bool
