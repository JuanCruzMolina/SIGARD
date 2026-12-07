"""Conteos por barrio para el mapa público y su vista previa (Situación actual, Iteración D).

Unidad: barrio × período, con bloques fijos de 4 SE (o una SE). Cuentan sólo casos `activo` con barrio, por fecha
de referencia `confirmed_on` (en importaciones es la FIS). Las respuestas nunca traen conteos exactos: sólo clases
según el umbral. Este módulo no conoce HTTP más allá del parseo de parámetros de período; las rutas viven en
`public_neighborhood_counts.py` (pública, bajo flag) y en `situation.py` (vista previa admin).
"""

import hashlib
import random
from dataclasses import dataclass
from datetime import date
from typing import Literal

from fastapi import HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .epi_calendar import EpiCalendarError, epi_week as calendar_week, epi_week_bounds
from .models import ConfirmedCase, Neighborhood
from .situation_schemas import argentina_today


BLOCK_WEEKS = 4
BLOCKS_PER_YEAR = 13
LAST_EPI_WEEK = 53
FLAG_FIXTURE = "fixture"
FIXTURE_NOTICE = "Datos ficticios de demostración"
PERIOD_QUERY_PARAMS = frozenset({"period", "epi_year", "block", "epi_week"})
# Valores ficticios posibles por barrio. Sólo los usa la fixture pública; nunca se leen casos.
FIXTURE_COUNTS = (0, 0, 0, 1, 2, 3, 4, 5, 6, 8, 10, 11, 14, 18, 21, 27, 33)
PENDING = (
    {"code": "autorizacion_ministerio", "label": "Autorización del Ministerio de Salud de La Rioja"},
    {"code": "umbral_definitivo", "label": "Umbral definitivo de publicación (configurable, sin valor final)"},
    {"code": "poblacion_minima", "label": "Población mínima por barrio"},
    {"code": "licencia_dgeyc", "label": "Licencia o uso del plano DGEyC 2025 (límites aproximados)"},
    {"code": "postgis_sin_verificar", "label": "Recorrido completo con PostGIS sin verificar"},
)


class PeriodError(ValueError):
    """Parámetros de período incompatibles, bloque fuera de 1–13 o período que todavía no cerró."""


@dataclass(frozen=True)
class Period:
    kind: Literal["block", "week"]
    epi_year: int
    number: int  # número de bloque (1–13) o de semana epidemiológica
    start: date
    end: date
    weeks: tuple[int, ...]


def _has_week_53(epi_year: int) -> bool:
    try:
        epi_week_bounds(epi_year, LAST_EPI_WEEK)
    except EpiCalendarError:
        return False
    return True


def block_period(epi_year: int, block: int) -> Period:
    """Bloque n = SE 4n−3..4n; el bloque 13 suma la SE 53 cuando el año la tiene. Fechas del calendario validado."""
    if not 1 <= block <= BLOCKS_PER_YEAR:
        raise PeriodError(f"El bloque va de 1 a {BLOCKS_PER_YEAR}")
    first = block * BLOCK_WEEKS - (BLOCK_WEEKS - 1)
    last = block * BLOCK_WEEKS
    if block == BLOCKS_PER_YEAR and _has_week_53(epi_year):
        last = LAST_EPI_WEEK
    start, _ = epi_week_bounds(epi_year, first)
    _, end = epi_week_bounds(epi_year, last)
    return Period("block", epi_year, block, start, end, tuple(range(first, last + 1)))


def week_period(epi_year: int, epi_week: int) -> Period:
    start, end = epi_week_bounds(epi_year, epi_week)
    return Period("week", epi_year, epi_week, start, end, (epi_week,))


def last_closed_block(today: date) -> Period:
    """Último bloque cuyo sábado final es anterior a hoy (Argentina). El bloque en curso nunca cuenta como cerrado."""
    year, week = calendar_week(today)
    # La SE 53 pertenece al bloque 13: la semana 53 da 14 sin este tope, que no es un bloque válido.
    number = min((week - 1) // BLOCK_WEEKS + 1, BLOCKS_PER_YEAR)
    period = block_period(year, number)
    while period.end >= today:
        if number == 1:
            year, number = year - 1, BLOCKS_PER_YEAR
        else:
            number -= 1
        period = block_period(year, number)
    return period


def resolve_period(
    today: date,
    *,
    period: str | None,
    epi_year: int | None,
    block: int | None,
    epi_week: int | None,
) -> Period:
    """Interpreta los parámetros de período. Sin parámetros, devuelve el último bloque cerrado.

    Con `period=block` se exige `block` y se prohíbe `epi_week`; con `period=week` al revés. Si se omite `period`
    se asume `block`. Un período que todavía no cerró (su fin es hoy o posterior) responde error: no se publican
    conteos parciales.
    """
    if period is None and epi_year is None and block is None and epi_week is None:
        return last_closed_block(today)
    if epi_year is None:
        raise PeriodError("Indicá el año epidemiológico (epi_year)")
    kind = period or "block"
    if kind == "block":
        if epi_week is not None:
            raise PeriodError("epi_week sólo aplica con period=week")
        if block is None:
            raise PeriodError("Indicá el bloque (block, de 1 a 13)")
        result = block_period(epi_year, block)
    else:
        if block is not None:
            raise PeriodError("block sólo aplica con period=block")
        if epi_week is None:
            raise PeriodError("Indicá la semana epidemiológica (epi_week)")
        result = week_period(epi_year, epi_week)
    if result.end >= today:
        raise PeriodError("El período todavía no cerró; elegí un período anterior")
    return result


def neighborhood_period(
    request: Request,
    period: Literal["block", "week"] | None = Query(default=None),
    epi_year: int | None = Query(default=None),
    block: int | None = Query(default=None, ge=1, le=BLOCKS_PER_YEAR),
    epi_week: int | None = Query(default=None, ge=1, le=LAST_EPI_WEEK),
) -> Period:
    """Dependencia FastAPI: parámetros de período estrictos. Parámetros desconocidos responden 422."""
    unknown = sorted(set(request.query_params) - PERIOD_QUERY_PARAMS)
    if unknown:
        raise HTTPException(status_code=422, detail=f"Parámetro no admitido: {unknown[0]}")
    try:
        return resolve_period(argentina_today(), period=period, epi_year=epi_year, block=block, epi_week=epi_week)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None


def period_out(period: Period) -> dict:
    key = "block" if period.kind == "block" else "epi_week"
    return {"type": period.kind, "epi_year": period.epi_year, key: period.number,
            "start": period.start.isoformat(), "end": period.end.isoformat()}


# ---------------------------------------------------------------- clases y ranking

def count_classes(threshold: int) -> list[dict]:
    """Clases en orden ascendente (leyenda): sin casos, menos del umbral y bandas desde el umbral.

    Las bandas superiores son 10, 11–20 y 21 o más, recortadas para empezar en el umbral. Una banda de un solo valor
    (U=10 → «10», U=20 → «20») publicaría un conteo exacto: se fusiona con la siguiente. Con U=5: 0 · 1–4 · 5–10 ·
    11–20 · 21+. Con U=8: 8–10 · 11–20 · 21+. Con U=10: 0 · 1–9 · 10–20 · 21+. Con U=12: 12–20 · 21+. Con U=20: 20+.
    Con U=25: 25+. Para U=3..50 los rangos son contiguos, sin solapes ni bandas singulares.
    """
    classes = [
        {"code": "sin_casos", "label": "Sin casos", "min": 0, "max": 0},
        {"code": "menos_del_umbral", "label": f"Menos de {threshold}", "min": 1, "max": threshold - 1},
    ]
    bands = []
    for low, high in ((threshold, 10), (11, 20), (21, None)):
        low = max(low, threshold)
        if high is not None and high < low:
            continue
        bands.append([low, high])
    merged = []
    carried = None
    for low, high in bands:
        if carried is not None:
            low, carried = carried, None
        if high is not None and high == low:
            carried = low  # banda singular: su valor pasa a la banda siguiente
            continue
        merged.append((low, high))
    for low, high in merged:
        if high is None:
            classes.append({"code": f"{low}+", "label": f"{low}+", "min": low, "max": None})
        else:
            classes.append({"code": f"{low}-{high}", "label": f"{low}–{high}", "min": low, "max": high})
    return classes


def class_of(count: int, classes: list[dict]) -> str:
    for item in classes:
        if item["min"] <= count and (item["max"] is None or count <= item["max"]):
            return item["code"]
    raise ValueError("conteo negativo")


def ranked_items(rows: list[tuple[str, str, str]], classes: list[dict]) -> list[dict]:
    """Ordena por clase descendente y luego por nombre. `rank` es la posición 1-based en ese orden."""
    order = {item["code"]: index for index, item in enumerate(classes)}
    ordered = sorted(rows, key=lambda row: (-order[row[2]], row[1].casefold(), row[0]))
    return [
        {"code": code, "name": name, "class": code_class, "rank": position}
        for position, (code, name, code_class) in enumerate(ordered, start=1)
    ]


# ---------------------------------------------------------------- datos

def neighborhood_rows(db: Session) -> list[tuple[int, str, str]]:
    return [tuple(row) for row in db.execute(
        select(Neighborhood.id, Neighborhood.code, Neighborhood.name).order_by(Neighborhood.code)
    ).all()]


def case_counts(db: Session, period: Period) -> tuple[dict[int, int], int]:
    """Casos activos por barrio en el período, y cuántos quedan sin barrio (sólo para la vista admin)."""
    rows = db.execute(
        select(ConfirmedCase.neighborhood_id, func.count())
        .where(
            ConfirmedCase.status == "activo",
            ConfirmedCase.confirmed_on >= period.start,
            ConfirmedCase.confirmed_on <= period.end,
        )
        .group_by(ConfirmedCase.neighborhood_id)
    ).all()
    by_neighborhood = {neighborhood_id: count for neighborhood_id, count in rows if neighborhood_id is not None}
    unassigned = sum(count for neighborhood_id, count in rows if neighborhood_id is None)
    return by_neighborhood, unassigned


def fixture_counts(period: Period, codes: list[str]) -> dict[str, int]:
    """Conteos ficticios y deterministas: semilla derivada del período. No depende de los casos reales."""
    key = f"{period.kind}:{period.epi_year}:{period.number}".encode()
    rng = random.Random(int(hashlib.sha256(key).hexdigest()[:16], 16))
    return {code: rng.choice(FIXTURE_COUNTS) for code in codes}


def public_payload(db: Session, period: Period, threshold: int, updated_at: str) -> dict:
    """Respuesta pública bajo el flag `fixture`: sólo conteos ficticios sobre los barrios cargados (nunca casos)."""
    rows = neighborhood_rows(db)
    classes = count_classes(threshold)
    counts = fixture_counts(period, [code for _, code, _ in rows])
    items = ranked_items([(code, name, class_of(counts[code], classes)) for _, code, name in rows], classes)
    return {
        "period": period_out(period),
        "updated_at": updated_at,
        "threshold": threshold,
        "classes": classes,
        "fictitious": True,
        "notice": FIXTURE_NOTICE,
        "items": items,
    }


def admin_preview_payload(db: Session, period: Period, threshold: int, flag: str, updated_at: str) -> dict:
    """Vista previa del admin con casos internos reales. Mismo umbral y clases que la pública, sin conteos exactos."""
    rows = neighborhood_rows(db)
    by_neighborhood, unassigned = case_counts(db, period)
    classes = count_classes(threshold)
    items = ranked_items(
        [(code, name, class_of(by_neighborhood.get(neighborhood_id, 0), classes)) for neighborhood_id, code, name in rows],
        classes,
    )
    return {
        "period": period_out(period),
        "updated_at": updated_at,
        "threshold": threshold,
        "classes": classes,
        "published": False,
        "flag": flag,
        "fictitious": fictitious_counted_cases(db, period),
        "pending": [dict(item) for item in PENDING],
        "unassigned_cases": unassigned,
        "items": items,
    }


def fictitious_counted_cases(db: Session, period: Period) -> bool:
    """Hay algún caso ficticio contado en el período (activo y con barrio): la vista previa lo marca como ficticio."""
    count = db.scalar(
        select(func.count()).select_from(ConfirmedCase).where(
            ConfirmedCase.status == "activo",
            ConfirmedCase.neighborhood_id.is_not(None),
            ConfirmedCase.confirmed_on >= period.start,
            ConfirmedCase.confirmed_on <= period.end,
            ConfirmedCase.is_fictitious.is_(True),
        )
    )
    return bool(count)
