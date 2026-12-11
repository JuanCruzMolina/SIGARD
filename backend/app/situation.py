"""Situación actual (administración). Neighborhoods desde la Iteración 0; casos, resumen y clima desde la A.

Todas las rutas exigen `get_current_admin`. Los casos guardan sólo datos no identificatorios: la ubicación
exacta es sólo para el admin y ninguna ruta pública la expone.
"""

import json
from dataclasses import dataclass
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .database import get_db
from .epi_calendar import CALENDAR_VERSION, EpiCalendarError, epi_week as calendar_week, epi_week_bounds, verified_until
from .geo_utils import geojson_column, locate_neighborhood, parse_geojson
from .models import CaseImportBatch, ConfirmedCase, ConfirmedCaseAudit, Neighborhood, User, WeeklyWeather, utcnow
from . import neighborhood_counts
from .reports import inside_city
from .schemas import clean_anonymous_text
from .security import get_current_admin
from .situation_schemas import (
    ADDRESS_MAX_LENGTH,
    CaseCreate,
    CaseDetail,
    CaseList,
    CaseStatus,
    CaseSummary,
    CaseUpdate,
    EpiWeekCasesList,
    NeighborhoodItem,
    NeighborhoodLocate,
    PublicationCreate,
    WeatherOut,
    WeatherUpsert,
    YearCaseList,
    argentina_today,
    as_utc,
)


router = APIRouter(prefix="/api/v1/admin/situation", tags=["situación actual"])

DEFAULT_WINDOW_DAYS, MIN_WINDOW_DAYS, MAX_WINDOW_DAYS = 10, 8, 12
# Con include_outside_window=true se listan también los casos de los 30 días previos a la referencia.
OUTSIDE_WINDOW_LOOKBACK_DAYS = 30
# Campos editables con su nombre en changes_json (los valores van en {"from","to"}).
EDITABLE_CASE_FIELDS = ("address", "neighborhood_id", "confirmed_on", "symptoms_on", "epi_year", "epi_week", "status")
WEATHER_FIELDS = ("temp_max", "temp_min", "temp_mean", "rain", "rain_days", "humidity_mean", "source")
# Campos guardados que figuran en `to` de la auditoría `create` (sin coordenadas, como en las ediciones de A).
CREATE_AUDIT_FIELDS = ("address", "neighborhood_id", "confirmed_on", "symptoms_on", "notified_on", "epi_year", "epi_week", "status")
OUTSIDE_CITY_MESSAGE = "Fuera de la ciudad"


@router.get("/neighborhoods")
def list_neighborhoods(db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    rows = db.execute(
        select(Neighborhood, geojson_column(db)).order_by(Neighborhood.name, Neighborhood.code)
    ).all()
    items = [
        {"id": neighborhood.id, "code": neighborhood.code, "name": neighborhood.name, "review_status": neighborhood.review_status}
        for neighborhood, _geometry in rows
    ]
    return {
        "items": items,
        "geojson": {
            "type": "FeatureCollection",
            "features": [
                {"type": "Feature", "properties": item, "geometry": parse_geojson(geometry)}
                for item, (_neighborhood, geometry) in zip(items, rows)
            ],
        },
    }


@router.get("/neighborhoods/locate", response_model=NeighborhoodLocate)
def locate_point(
    lat: float = Query(ge=-90, le=90),
    lng: float = Query(ge=-180, le=180),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    """Barrio sugerido para un punto. Fuera de la ciudad responde 200 con `inside_city: false` y `neighborhood: null`."""
    if not inside_city(lat, lng):
        return {"neighborhood": None, "inside_city": False}
    found = locate_neighborhood(db, lat, lng)
    neighborhood = None if found is None else NeighborhoodItem(
        id=found.id, code=found.code, name=found.name, review_status=found.review_status,
    )
    return {"neighborhood": neighborhood, "inside_city": True}


# ---------------------------------------------------------------- período y ventana

@dataclass(frozen=True)
class Period:
    reference: date
    window_days: int
    confirmed_from: date | None
    confirmed_to: date | None


def _epi_week_bounds_or_422(epi_year: int, epi_week_number: int) -> tuple[date, date]:
    try:
        return epi_week_bounds(epi_year, epi_week_number)
    except EpiCalendarError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None


def _epi_week_end(epi_year: int, epi_week_number: int) -> date:
    return _epi_week_bounds_or_422(epi_year, epi_week_number)[1]


def period_params(
    epi_year: int | None = None,
    epi_week: int | None = Query(default=None, ge=1, le=53),
    confirmed_from: date | None = None,
    confirmed_to: date | None = None,
    window_days: int = Query(default=DEFAULT_WINDOW_DAYS, ge=MIN_WINDOW_DAYS, le=MAX_WINDOW_DAYS),
) -> Period:
    """Fecha de referencia: min(confirmed_to, hoy); si no, la SE pedida como min(sábado de la SE, hoy); si no, hoy.

    Nunca se usa una fecha futura: una SE futura colapsa a hoy y un «Hasta» futuro se acota a hoy. «Desde»
    futuro no tiene casos posibles y se rechaza.
    """
    if (epi_year is None) != (epi_week is None):
        raise HTTPException(status_code=422, detail="Año y semana epidemiológica deben indicarse juntos")
    today = argentina_today()
    if confirmed_from and confirmed_from > today:
        raise HTTPException(status_code=422, detail="La fecha Desde no puede ser posterior a hoy")
    if confirmed_from and confirmed_to and confirmed_from > confirmed_to:
        raise HTTPException(status_code=422, detail="La fecha Desde no puede ser posterior a Hasta")
    if confirmed_to:
        reference = min(confirmed_to, today)
    elif epi_year is not None:
        reference = min(_epi_week_end(epi_year, epi_week), today)
    else:
        reference = today
    return Period(reference, window_days, confirmed_from, confirmed_to)


def period_conditions(period: Period, include_outside_window: bool = False) -> list:
    lookback = OUTSIDE_WINDOW_LOOKBACK_DAYS if include_outside_window else period.window_days
    conditions = [
        ConfirmedCase.confirmed_on <= period.reference,
        ConfirmedCase.confirmed_on >= period.reference - timedelta(days=lookback),
    ]
    if period.confirmed_from:
        conditions.append(ConfirmedCase.confirmed_on >= period.confirmed_from)
    if period.confirmed_to:
        conditions.append(ConfirmedCase.confirmed_on <= period.confirmed_to)
    return conditions


# ---------------------------------------------------------------- serialización

def _neighborhood_ref(case: ConfirmedCase, name: str | None) -> dict | None:
    return {"id": case.neighborhood_id, "name": name} if case.neighborhood_id is not None and name is not None else None


def _plain(value):
    return value.isoformat() if isinstance(value, date) else value


def _case_item(case: ConfirmedCase, name: str | None, batch_code: str | None, period: Period) -> dict:
    window_ends_on = case.confirmed_on + timedelta(days=period.window_days)
    return {
        "id": case.id,
        "latitude": case.latitude,
        "longitude": case.longitude,
        "address": case.address,
        "neighborhood": _neighborhood_ref(case, name),
        "confirmed_on": case.confirmed_on,
        "epi_year": case.epi_year,
        "epi_week": case.epi_week,
        "window_ends_on": window_ends_on,
        "in_window": case.confirmed_on <= period.reference <= window_ends_on,
        "origin": case.origin,
        "batch_code": batch_code,
        "source_row": case.source_row,
        "is_fictitious": case.is_fictitious,
    }


def _case_detail(case: ConfirmedCase, name: str | None, batch_code: str | None) -> dict:
    return {
        "id": case.id,
        "latitude": case.latitude,
        "longitude": case.longitude,
        "address": case.address,
        "neighborhood": _neighborhood_ref(case, name),
        "confirmed_on": case.confirmed_on,
        "symptoms_on": case.symptoms_on,
        "notified_on": case.notified_on,
        "epi_year": case.epi_year,
        "epi_week": case.epi_week,
        "classification": case.classification,
        "origin": case.origin,
        "batch_code": batch_code,
        "source_row": case.source_row,
        "status": case.status,
        "is_fictitious": case.is_fictitious,
        "created_at": as_utc(case.created_at),
        "updated_at": as_utc(case.updated_at),
    }


def _with_refs(statement):
    """Agrega barrio y código de lote (nulos si no hay) a una consulta de casos."""
    return (
        statement.outerjoin(Neighborhood, Neighborhood.id == ConfirmedCase.neighborhood_id)
        .outerjoin(CaseImportBatch, CaseImportBatch.id == ConfirmedCase.batch_id)
    )


def _case_with_neighborhood(db: Session, case_id: int):
    return db.execute(
        _with_refs(select(ConfirmedCase, Neighborhood.name, CaseImportBatch.code)).where(ConfirmedCase.id == case_id)
    ).first()


# ---------------------------------------------------------------- casos

@router.get("/cases", response_model=CaseList)
def list_cases(
    neighborhood_id: int | None = Query(default=None, ge=1),
    status: CaseStatus = "activo",
    include_outside_window: bool = False,
    period: Period = Depends(period_params),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    conditions = period_conditions(period, include_outside_window) + [ConfirmedCase.status == status]
    if neighborhood_id is not None:
        conditions.append(ConfirmedCase.neighborhood_id == neighborhood_id)
    rows = db.execute(
        _with_refs(select(ConfirmedCase, Neighborhood.name, CaseImportBatch.code))
        .where(*conditions)
        .order_by(ConfirmedCase.confirmed_on.desc(), ConfirmedCase.id.desc())
    ).all()
    items = [_case_item(case, name, code, period) for case, name, code in rows]
    return {"items": items, "total": len(items), "reference_date": period.reference, "window_days": period.window_days}


@router.get("/weeks", response_model=EpiWeekCasesList)
def list_weeks_with_cases(db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    """Semanas epidemiológicas con casos activos, de la más reciente a la más antigua."""
    rows = db.execute(
        select(ConfirmedCase.epi_year, ConfirmedCase.epi_week, func.count(ConfirmedCase.id))
        .where(ConfirmedCase.status == "activo")
        .group_by(ConfirmedCase.epi_year, ConfirmedCase.epi_week)
        .order_by(ConfirmedCase.epi_year.desc(), ConfirmedCase.epi_week.desc())
    ).all()
    items = []
    for year, week, cases in rows:
        start, end = epi_week_bounds(year, week)
        items.append({"epi_year": year, "epi_week": week, "start": start, "end": end, "cases": cases})
    return {"items": items}


@router.get("/years/{epi_year}/cases", response_model=YearCaseList)
def list_year_cases(epi_year: int, db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    """Casos activos de un año epidemiológico (no calendario), sin dirección ni ventana."""
    _epi_week_bounds_or_422(epi_year, 1)
    rows = db.execute(
        select(ConfirmedCase, Neighborhood.name)
        .outerjoin(Neighborhood, Neighborhood.id == ConfirmedCase.neighborhood_id)
        .where(ConfirmedCase.status == "activo", ConfirmedCase.epi_year == epi_year)
        .order_by(ConfirmedCase.confirmed_on.desc(), ConfirmedCase.id.desc())
    ).all()
    items = [
        {
            "id": case.id,
            "latitude": case.latitude,
            "longitude": case.longitude,
            "neighborhood": _neighborhood_ref(case, name),
            "confirmed_on": case.confirmed_on,
            "epi_year": case.epi_year,
            "epi_week": case.epi_week,
            "origin": case.origin,
            "is_fictitious": case.is_fictitious,
        }
        for case, name in rows
    ]
    return {"epi_year": epi_year, "total": len(items), "items": items}


@router.get("/cases/{case_id}", response_model=CaseDetail)
def case_detail(case_id: int, db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    found = _case_with_neighborhood(db, case_id)
    if found is None:
        raise HTTPException(status_code=404, detail="Caso no encontrado")
    case, name, batch_code = found
    # Ver la ubicación exacta es una consulta sensible: se audita sin copiar datos del caso.
    db.add(ConfirmedCaseAudit(case_id=case.id, actor_id=admin.id, action="view_detail"))
    db.commit()
    return _case_detail(case, name, batch_code)


@router.patch("/cases/{case_id}", response_model=CaseDetail)
def update_case(
    case_id: int,
    payload: CaseUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    case = db.get(ConfirmedCase, case_id)
    if case is None:
        raise HTTPException(status_code=404, detail="Caso no encontrado")
    sent = payload.model_dump(exclude_unset=True)

    if sent.get("neighborhood_id") is not None and db.get(Neighborhood, sent["neighborhood_id"]) is None:
        raise HTTPException(status_code=422, detail="El barrio indicado no existe")
    confirmed_on = sent.get("confirmed_on", case.confirmed_on)
    symptoms_on = sent["symptoms_on"] if "symptoms_on" in sent else case.symptoms_on
    if symptoms_on is not None and symptoms_on > confirmed_on:
        raise HTTPException(status_code=422, detail="La fecha de síntomas no puede ser posterior a la confirmación")

    # SE: la enviada debe contener la fecha de confirmación resultante y se audita; si cambia la fecha
    # de confirmación sin SE, se recalcula.
    if "epi_year" in sent:
        start, end = _epi_week_bounds_or_422(sent["epi_year"], sent["epi_week"])
        if not start <= confirmed_on <= end:
            raise HTTPException(status_code=422, detail="La semana epidemiológica indicada no contiene la fecha de confirmación")
    elif "confirmed_on" in sent:
        try:
            sent["epi_year"], sent["epi_week"] = calendar_week(confirmed_on)
        except EpiCalendarError as error:
            raise HTTPException(status_code=422, detail=str(error)) from None

    current = {field: getattr(case, field) for field in EDITABLE_CASE_FIELDS}
    target = {**current, **sent}
    changes = {
        field: {"from": _plain(current[field]), "to": _plain(target[field])}
        for field in EDITABLE_CASE_FIELDS if current[field] != target[field]
    }
    if changes:
        for field in changes:
            setattr(case, field, target[field])
        case.updated_at = utcnow()
        withdrawn = changes.get("status", {}).get("to") == "retirado"
        db.add(ConfirmedCaseAudit(
            case_id=case.id,
            actor_id=admin.id,
            action="withdraw" if withdrawn else "update",
            changes_json=json.dumps(changes, ensure_ascii=False),
        ))
        db.commit()
    found = _case_with_neighborhood(db, case_id)
    return _case_detail(*found)


def _field_error(field: str, message: str) -> dict:
    """Error por campo con la forma de FastAPI. Se responde con HTTPException porque el handler de validación
    del admin oculta los mensajes de RequestValidationError; así el mensaje de cada campo llega al cliente."""
    return {"loc": ["body", field], "msg": message, "type": "value_error"}


def case_rules(
    db: Session, *, latitude: float, longitude: float, address: str | None, confirmed_on: date,
    symptoms_on: date | None, notified_on: date | None, epi_year: int | None, epi_week: int | None,
    neighborhood_id: int | None, today: date,
) -> tuple[list[tuple[str, str]], dict]:
    """Reglas de un caso, compartidas por la carga manual (B) y la importación SISA (C).

    Devuelve los errores como (campo, mensaje), en el orden de validación, y los datos derivados: dirección limpia,
    SE calculada o enviada y barrio (sugerido por punto-en-polígono si no viene). Sin efectos en la base.
    """
    errors: list[tuple[str, str]] = []
    inside = inside_city(latitude, longitude)
    if not inside:
        errors += [("latitude", OUTSIDE_CITY_MESSAGE), ("longitude", OUTSIDE_CITY_MESSAGE)]

    cleaned = ""
    try:
        cleaned = clean_anonymous_text(address) or ""
    except ValueError as error:
        errors.append(("address", str(error)))
    else:
        if not cleaned:
            errors.append(("address", "La dirección no puede quedar vacía"))
        elif len(cleaned) > ADDRESS_MAX_LENGTH:
            errors.append(("address", f"La dirección admite hasta {ADDRESS_MAX_LENGTH} caracteres"))

    if confirmed_on > today:
        errors.append(("confirmed_on", "La fecha no puede ser futura"))
    if notified_on is not None and notified_on > today:
        errors.append(("notified_on", "La fecha no puede ser futura"))
    if symptoms_on is not None and symptoms_on > confirmed_on:
        errors.append(("symptoms_on", "La fecha de síntomas no puede ser posterior a la confirmación"))

    # SE: la calculada con el calendario verificado (también valida el límite) o la enviada, que debe contener
    # la fecha de confirmación y se audita como «manual».
    calculated = None
    try:
        calculated = calendar_week(confirmed_on)
    except EpiCalendarError as error:
        errors.append(("confirmed_on", str(error)))
    year, number, source = None, None, None
    if (epi_year is None) != (epi_week is None):
        missing = "epi_week" if epi_year is not None else "epi_year"
        errors.append((missing, "Año y semana epidemiológica deben indicarse juntos"))
    elif epi_year is not None:
        year, number, source = epi_year, epi_week, "manual"
        try:
            start, end = epi_week_bounds(year, number)
        except EpiCalendarError as error:
            errors.append(("epi_year", str(error)))
        else:
            if not start <= confirmed_on <= end:
                errors.append(("epi_week", "La semana epidemiológica indicada no contiene la fecha de confirmación"))
    elif calculated is not None:
        year, number = calculated
        source = "calculada"

    # Barrio: el enviado debe existir; si no viene (o viene null), se sugiere con punto-en-polígono.
    found_id = neighborhood_id
    if neighborhood_id is not None:
        if db.get(Neighborhood, neighborhood_id) is None:
            errors.append(("neighborhood_id", "El barrio indicado no existe"))
    elif inside:
        found = locate_neighborhood(db, latitude, longitude)
        found_id = found.id if found is not None else None

    facts = {
        "latitude": latitude, "longitude": longitude, "address": cleaned, "neighborhood_id": found_id,
        "confirmed_on": confirmed_on, "symptoms_on": symptoms_on, "notified_on": notified_on,
        "epi_year": year, "epi_week": number, "epi_source": source,
    }
    return errors, facts


@router.post("/cases", response_model=CaseDetail, status_code=201)
def create_case(
    payload: CaseCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    errors, facts = case_rules(
        db, latitude=payload.latitude, longitude=payload.longitude, address=payload.address,
        confirmed_on=payload.confirmed_on, symptoms_on=payload.symptoms_on, notified_on=payload.notified_on,
        epi_year=payload.epi_year, epi_week=payload.epi_week, neighborhood_id=payload.neighborhood_id,
        today=argentina_today(),
    )
    if errors:
        raise HTTPException(status_code=422, detail=[_field_error(field, message) for field, message in errors])

    case = ConfirmedCase(
        latitude=facts["latitude"], longitude=facts["longitude"], address=facts["address"],
        neighborhood_id=facts["neighborhood_id"], confirmed_on=facts["confirmed_on"], symptoms_on=facts["symptoms_on"],
        notified_on=facts["notified_on"], epi_year=facts["epi_year"], epi_week=facts["epi_week"],
        classification=payload.classification, origin="manual", status="activo", is_fictitious=False, created_by=admin.id,
    )
    db.add(case)
    db.flush()
    saved = {field: _plain(getattr(case, field)) for field in CREATE_AUDIT_FIELDS}
    db.add(ConfirmedCaseAudit(
        case_id=case.id,
        actor_id=admin.id,
        action="create",
        changes_json=json.dumps({"to": saved, "epi_week_source": facts["epi_source"]}, ensure_ascii=False),
    ))
    db.commit()
    return _case_detail(*_case_with_neighborhood(db, case.id))


def _current_epi_week(reference: date) -> dict | None:
    """SE que contiene la referencia, o None si cae fuera del calendario verificado (no se extrapola)."""
    try:
        year, number = calendar_week(reference)
    except EpiCalendarError:
        return None
    start, end = epi_week_bounds(year, number)
    return {"epi_year": year, "epi_week": number, "start": start, "end": end}


@router.get("/summary", response_model=CaseSummary)
def case_summary(
    period: Period = Depends(period_params),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    in_window = db.scalars(
        select(ConfirmedCase.neighborhood_id).where(*period_conditions(period), ConfirmedCase.status == "activo")
    ).all()
    return {
        "reference_date": period.reference,
        "window_days": period.window_days,
        "active_in_window": len(in_window),
        "current_epi_week": _current_epi_week(period.reference),
        "calendar_limit": {"verified_until": verified_until(), "version": CALENDAR_VERSION},
        "neighborhoods_with_cases": len({item for item in in_window if item is not None}),
        "neighborhoods_total": db.scalar(select(func.count()).select_from(Neighborhood)) or 0,
        "last_load": _last_load(db),
    }


def _last_load(db: Session) -> dict | None:
    """Último caso creado. En cargas SISA `rows` son los casos de su lote; sin lote (datos sembrados) cuenta los de
    su mismo origen y minuto. En manual, null."""
    last = db.execute(
        select(ConfirmedCase.created_at, ConfirmedCase.origin, ConfirmedCase.batch_id)
        .order_by(ConfirmedCase.created_at.desc(), ConfirmedCase.id.desc())
        .limit(1)
    ).first()
    if last is None:
        return None
    created_at, origin = as_utc(last.created_at), last.origin
    rows = None
    if origin == "excel_sisa" and last.batch_id is not None:
        rows = db.scalar(select(func.count()).select_from(ConfirmedCase).where(ConfirmedCase.batch_id == last.batch_id))
    elif origin == "excel_sisa":
        minute = created_at.replace(second=0, microsecond=0)
        rows = db.scalar(
            select(func.count()).select_from(ConfirmedCase).where(
                ConfirmedCase.origin == origin,
                ConfirmedCase.created_at >= minute,
                ConfirmedCase.created_at < minute + timedelta(minutes=1),
            )
        )
    return {"at": created_at, "origin": origin, "rows": rows}


# ---------------------------------------------------------------- publicación del mapa por barrio

@router.get("/publications")
def list_neighborhood_publications(request: Request, db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    """Bloques publicables con su estado de publicación (`outdated` si hay cambios sin publicar)."""
    return neighborhood_counts.list_publications(db, request.app.state.public_neighborhood_counts)


@router.post("/publications")
def publish_neighborhood_block(
    payload: PublicationCreate, request: Request, db: Session = Depends(get_db), admin: User = Depends(get_current_admin)
):
    """Publica la foto del bloque o reemplaza la existente. Con la publicación apagada responde 409."""
    return neighborhood_counts.publish(
        db, admin, request.app.state.public_neighborhood_counts, payload.epi_year, payload.block, payload.show_ranking
    )


@router.delete("/publications/{epi_year}/{block}")
def withdraw_neighborhood_block(
    epi_year: int, block: int, request: Request, db: Session = Depends(get_db), admin: User = Depends(get_current_admin)
):
    """Despublica el bloque. 404 si no estaba publicado; funciona también con la publicación apagada."""
    return neighborhood_counts.withdraw(db, admin, request.app.state.public_neighborhood_counts, epi_year, block)


@router.get("/public-preview")
def neighborhood_public_preview(
    request: Request,
    _: User = Depends(get_current_admin),
    query: tuple[int, int] | None = Depends(neighborhood_counts.block_query),
    db: Session = Depends(get_db),
):
    """Lo que vería el público al publicar ahora, más las cantidades exactas sólo para el equipo."""
    return neighborhood_counts.preview_payload(db, request.app.state.public_neighborhood_counts, query)


# ---------------------------------------------------------------- clima

def _weather_out(row: WeeklyWeather) -> dict:
    start, end = epi_week_bounds(row.epi_year, row.epi_week)
    return {
        "epi_year": row.epi_year,
        "epi_week": row.epi_week,
        "start": start,
        "end": end,
        "temp_max": row.temp_max,
        "temp_min": row.temp_min,
        "temp_mean": row.temp_mean,
        "rain": row.rain,
        "rain_days": row.rain_days,
        "humidity_mean": row.humidity_mean,
        "source": row.source,
        "updated_at": as_utc(row.updated_at),
    }


@router.get("/weather/{epi_year}/{epi_week}", response_model=WeatherOut)
def get_weather(epi_year: int, epi_week: int, db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    _epi_week_end(epi_year, epi_week)
    row = db.scalar(select(WeeklyWeather).where(WeeklyWeather.epi_year == epi_year, WeeklyWeather.epi_week == epi_week))
    if row is None:
        raise HTTPException(status_code=404, detail="No hay clima cargado para esa semana epidemiológica")
    return _weather_out(row)


@router.post("/weather", response_model=WeatherOut)
def upsert_weather(payload: WeatherUpsert, db: Session = Depends(get_db), admin: User = Depends(get_current_admin)):
    _epi_week_end(payload.epi_year, payload.epi_week)
    values = {field: getattr(payload, field) for field in WEATHER_FIELDS}
    row = db.scalar(
        select(WeeklyWeather).where(WeeklyWeather.epi_year == payload.epi_year, WeeklyWeather.epi_week == payload.epi_week)
    )
    if row is None:
        row = WeeklyWeather(epi_year=payload.epi_year, epi_week=payload.epi_week, updated_by=admin.id, **values)
        db.add(row)
        changes = {field: {"from": None, "to": value} for field, value in values.items()}
        created = True
    else:
        changes = {
            field: {"from": getattr(row, field), "to": value}
            for field, value in values.items() if getattr(row, field) != value
        }
        created = False
        if changes:
            for field in changes:
                setattr(row, field, values[field])
            row.updated_by = admin.id
            row.updated_at = utcnow()
    if created or changes:
        # Clima no es un caso: case_id queda NULL y el año+SE va en changes_json.
        db.add(ConfirmedCaseAudit(
            case_id=None,
            actor_id=admin.id,
            action="weather_upsert",
            changes_json=json.dumps(
                {"epi_year": payload.epi_year, "epi_week": payload.epi_week, "created": created, "changes": changes},
                ensure_ascii=False,
            ),
        ))
    db.commit()
    db.refresh(row)
    return _weather_out(row)
