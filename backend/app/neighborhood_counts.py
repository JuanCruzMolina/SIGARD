"""Publicación del mapa por barrio (SPEC publicacion-mapa-barrios): cálculo, fotos por bloque y vista previa.

Unidad: barrio × bloque fijo de 4 SE (el bloque 13 suma la SE 53 cuando el año la tiene). Cuentan sólo casos
`activo` con barrio, por `confirmed_on`. El admin publica una foto por bloque (`neighborhood_publications`) que guarda
sólo lo público: la cantidad exacta desde el umbral, 0 sin casos y null por debajo del umbral. La ruta pública
(`public_neighborhood_counts.py`) sirve esas fotos y nunca consulta casos; las rutas admin viven en `situation.py`.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date

from fastapi import HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .epi_calendar import EpiCalendarError, epi_week as calendar_week, epi_week_bounds
from .models import (
    ConfirmedCase,
    Neighborhood,
    NeighborhoodPublication,
    NeighborhoodPublicationAudit,
    User,
    utcnow,
)
from .situation_schemas import argentina_today, as_utc


BLOCK_WEEKS = 4
BLOCKS_PER_YEAR = 13
LAST_EPI_WEEK = 53
BLOCK_QUERY_PARAMS = frozenset({"epi_year", "block"})
PUBLISHING_DISABLED = "La publicación está desactivada en este entorno"
NO_NEIGHBORHOODS = "No hay barrios cargados para publicar"
NOT_STARTED = "El bloque todavía no empezó"
NO_CURRENT_BLOCK = "Hoy está fuera del calendario epidemiológico validado: indicá el año y el bloque"
NOT_PUBLISHED = "El bloque no está publicado"
NO_PUBLICATIONS = "No hay bloques publicados"


class PeriodError(ValueError):
    """Bloque fuera de 1–13 o que todavía no empezó."""


@dataclass(frozen=True)
class Period:
    epi_year: int
    block: int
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
    return Period(epi_year, block, start, end, tuple(range(first, last + 1)))


def block_of(value: date) -> tuple[int, int]:
    """(año, bloque) de una fecha. La SE 53 pertenece al bloque 13. Fuera del calendario lanza EpiCalendarError."""
    year, week = calendar_week(value)
    return year, min((week - 1) // BLOCK_WEEKS + 1, BLOCKS_PER_YEAR)


def current_block(today: date) -> Period | None:
    """Bloque en curso, o None si hoy cae fuera del calendario validado (no se extrapola)."""
    try:
        return block_period(*block_of(today))
    except EpiCalendarError:
        return None


def started_block(epi_year: int, block: int, today: date) -> Period:
    """Bloque histórico o en curso. Uno que todavía no empezó, o fuera del calendario, lanza ValueError."""
    period = block_period(epi_year, block)
    if period.start > today:
        raise PeriodError(NOT_STARTED)
    return period


def through_of(period: Period, today: date) -> date:
    return min(today, period.end)


def period_out(period: Period, through: date) -> dict:
    return {"type": "block", "epi_year": period.epi_year, "block": period.block,
            "start": period.start.isoformat(), "end": period.end.isoformat(),
            "through": through.isoformat(), "partial": through < period.end}


def block_query(
    request: Request,
    epi_year: int | None = Query(default=None),
    block: int | None = Query(default=None, ge=1, le=BLOCKS_PER_YEAR),
) -> tuple[int, int] | None:
    """Dependencia FastAPI: `epi_year` y `block` van juntos o no van. Parámetros desconocidos responden 422."""
    unknown = sorted(set(request.query_params) - BLOCK_QUERY_PARAMS)
    if unknown:
        raise HTTPException(status_code=422, detail=f"Parámetro no admitido: {unknown[0]}")
    if (epi_year is None) != (block is None):
        raise HTTPException(status_code=422, detail="Indicá juntos el año epidemiológico (epi_year) y el bloque (block)")
    return None if epi_year is None else (epi_year, block)


# ---------------------------------------------------------------- clases y ranking

def count_classes(threshold: int) -> list[dict]:
    """Clases en orden ascendente (leyenda): sin casos, menos del umbral y bandas desde el umbral.

    Las bandas superiores son 10, 11–20 y 21 o más, recortadas para empezar en el umbral. Una banda de un solo valor
    (U=10 → «10», U=20 → «20») se fusiona con la siguiente. Con U=5: 0 · 1–4 · 5–10 · 11–20 · 21+. Con U=8: 8–10 ·
    11–20 · 21+. Con U=10: 0 · 1–9 · 10–20 · 21+. Con U=12: 12–20 · 21+. Con U=20: 20+. Con U=25: 25+.
    Para U=3..50 los rangos son contiguos, sin solapes ni bandas singulares.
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


def public_items(neighborhoods: list[tuple[int, str, str]], counts: dict[int, int], threshold: int) -> list[dict]:
    """Ítems públicos `{code, name, class, cases, rank}`.

    Primero los barrios que llegan al umbral, por cantidad descendente y nombre; después los que están por debajo
    (`cases: null`) sólo por nombre y código, para que el orden no delate su cantidad; al final los de 0 casos.
    """
    classes = count_classes(threshold)
    rows = [(code, name, counts.get(neighborhood_id, 0)) for neighborhood_id, code, name in neighborhoods]

    def by_name(row):
        return row[1].casefold(), row[0]

    shown = sorted((row for row in rows if row[2] >= threshold), key=lambda row: (-row[2], *by_name(row)))
    hidden = sorted((row for row in rows if 0 < row[2] < threshold), key=by_name)
    empty = sorted((row for row in rows if row[2] == 0), key=by_name)
    return [
        {"code": code, "name": name, "class": class_of(count, classes),
         "cases": count if count >= threshold or count == 0 else None, "rank": rank}
        for rank, (code, name, count) in enumerate(shown + hidden + empty, start=1)
    ]


# ---------------------------------------------------------------- datos

def neighborhood_rows(db: Session) -> list[tuple[int, str, str]]:
    return [tuple(row) for row in db.execute(
        select(Neighborhood.id, Neighborhood.code, Neighborhood.name).order_by(Neighborhood.code)
    ).all()]


@dataclass
class BlockCases:
    by_neighborhood: dict[int, int] = field(default_factory=dict)
    unassigned: int = 0
    fictitious: bool = False  # algún caso ficticio contado (activo y con barrio)

    @property
    def assigned(self) -> int:
        return sum(self.by_neighborhood.values())


def block_cases(db: Session, period: Period | None = None) -> dict[tuple[int, int], BlockCases]:
    """Casos activos agrupados por bloque en una sola consulta. Con `period`, sólo los de ese bloque.

    Los casos fuera del calendario validado no pertenecen a ningún bloque y se omiten.
    """
    statement = (
        select(ConfirmedCase.confirmed_on, ConfirmedCase.neighborhood_id, ConfirmedCase.is_fictitious, func.count())
        .where(ConfirmedCase.status == "activo")
        .group_by(ConfirmedCase.confirmed_on, ConfirmedCase.neighborhood_id, ConfirmedCase.is_fictitious)
    )
    if period is not None:
        statement = statement.where(ConfirmedCase.confirmed_on >= period.start, ConfirmedCase.confirmed_on <= period.end)
    result: dict[tuple[int, int], BlockCases] = defaultdict(BlockCases)
    for day, neighborhood_id, fictitious, count in db.execute(statement).all():
        try:
            key = block_of(day)
        except EpiCalendarError:
            continue
        entry = result[key]
        if neighborhood_id is None:
            entry.unassigned += count
        else:
            entry.by_neighborhood[neighborhood_id] = entry.by_neighborhood.get(neighborhood_id, 0) + count
            entry.fictitious = entry.fictitious or bool(fictitious)
    return dict(result)


def _publication_state(row: NeighborhoodPublication, period: Period, today: date, items: list[dict],
                       threshold: int, cases: BlockCases) -> dict:
    """`outdated`: al republicar cambiarían los ítems, el umbral, la marca de ficticio o el paso de parcial a
    completo. Que sólo avance el día dentro de un bloque en curso no cuenta."""
    outdated = (
        row.items_json != items
        or row.threshold != threshold
        or row.fictitious != cases.fictitious
        or (row.through < period.end) != (through_of(period, today) < period.end)
    )
    return {"published_at": as_utc(row.published_at).isoformat(), "through": row.through.isoformat(),
            "show_ranking": row.show_ranking, "outdated": outdated}


def _block_out(period: Period, today: date, cases: BlockCases, row: NeighborhoodPublication | None,
               neighborhoods: list[tuple[int, str, str]], threshold: int) -> dict:
    publication = None
    if row is not None:
        items = public_items(neighborhoods, cases.by_neighborhood, threshold)
        publication = _publication_state(row, period, today, items, threshold, cases)
    return {
        "epi_year": period.epi_year,
        "block": period.block,
        "start": period.start.isoformat(),
        "end": period.end.isoformat(),
        "in_progress": period.start <= today <= period.end,
        "cases": cases.assigned,
        "unassigned_cases": cases.unassigned,
        "publication": publication,
    }


def _publication(db: Session, epi_year: int, block: int) -> NeighborhoodPublication | None:
    return db.scalar(select(NeighborhoodPublication).where(
        NeighborhoodPublication.epi_year == epi_year, NeighborhoodPublication.block == block))


# ---------------------------------------------------------------- acciones del admin

def list_publications(db: Session, config: dict) -> dict:
    """Bloques con algún caso activo, los publicados y el actual, del más reciente al más antiguo. Tres consultas."""
    today = argentina_today()
    threshold = config["min_count"]
    neighborhoods = neighborhood_rows(db)
    cases = block_cases(db)
    publications = {(row.epi_year, row.block): row for row in db.scalars(select(NeighborhoodPublication))}
    keys = set(cases) | set(publications)
    current = current_block(today)
    if current is not None:
        keys.add((current.epi_year, current.block))
    blocks = [
        _block_out(block_period(*key), today, cases.get(key, BlockCases()), publications.get(key), neighborhoods, threshold)
        for key in sorted(keys, reverse=True)
    ]
    return {"enabled": config["enabled"], "threshold": threshold, "blocks": blocks}


def publish(db: Session, admin: User, config: dict, epi_year: int, block: int, show_ranking: bool) -> dict:
    """Crea la foto del bloque o reemplaza la existente; la auditoría va en la misma transacción."""
    if not config["enabled"]:
        raise HTTPException(status_code=409, detail=PUBLISHING_DISABLED)
    neighborhoods = neighborhood_rows(db)
    if not neighborhoods:
        raise HTTPException(status_code=409, detail=NO_NEIGHBORHOODS)
    today = argentina_today()
    try:
        period = started_block(epi_year, block, today)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    threshold = config["min_count"]
    cases = block_cases(db, period).get((epi_year, block), BlockCases())
    row = _publication(db, epi_year, block)
    action = "update" if row is not None else "publish"
    if row is None:
        row = NeighborhoodPublication(epi_year=epi_year, block=block)
        db.add(row)
    row.through = through_of(period, today)
    row.threshold = threshold
    row.show_ranking = show_ranking
    row.fictitious = cases.fictitious
    row.items_json = public_items(neighborhoods, cases.by_neighborhood, threshold)
    row.published_by = admin.id
    row.published_at = utcnow()
    db.add(NeighborhoodPublicationAudit(epi_year=epi_year, block=block, actor_id=admin.id, action=action))
    db.commit()
    db.refresh(row)
    return _block_out(period, today, cases, row, neighborhoods, threshold)


def withdraw(db: Session, admin: User, config: dict, epi_year: int, block: int) -> dict:
    """Borra la foto del bloque. Funciona también con la publicación apagada."""
    row = _publication(db, epi_year, block)
    if row is None:
        raise HTTPException(status_code=404, detail=NOT_PUBLISHED)
    period = block_period(epi_year, block)
    db.delete(row)
    db.add(NeighborhoodPublicationAudit(epi_year=epi_year, block=block, actor_id=admin.id, action="withdraw"))
    db.commit()
    cases = block_cases(db, period).get((epi_year, block), BlockCases())
    return _block_out(period, argentina_today(), cases, None, [], config["min_count"])


def preview_payload(db: Session, config: dict, query: tuple[int, int] | None) -> dict:
    """Lo que vería el público al publicar ahora, más las cantidades exactas sólo para el equipo."""
    today = argentina_today()
    if query is None:
        period = current_block(today)
        if period is None:
            raise HTTPException(status_code=422, detail=NO_CURRENT_BLOCK)
    else:
        try:
            period = started_block(*query, today)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from None
    threshold = config["min_count"]
    neighborhoods = neighborhood_rows(db)
    cases = block_cases(db, period).get((period.epi_year, period.block), BlockCases())
    names = {neighborhood_id: (code, name) for neighborhood_id, code, name in neighborhoods}
    internal = sorted(
        ({"code": names[neighborhood_id][0], "name": names[neighborhood_id][1], "cases": count}
         for neighborhood_id, count in cases.by_neighborhood.items() if neighborhood_id in names),
        key=lambda item: (-item["cases"], item["name"].casefold(), item["code"]),
    )
    return {
        "period": period_out(period, through_of(period, today)),
        "updated_at": as_utc(utcnow()).isoformat(),
        "threshold": threshold,
        "show_ranking": True,
        "classes": count_classes(threshold),
        "fictitious": cases.fictitious,
        "items": public_items(neighborhoods, cases.by_neighborhood, threshold),
        "total_cases": cases.assigned,
        "unassigned_cases": cases.unassigned,
        "internal_counts": internal,
    }


# ---------------------------------------------------------------- respuesta pública

def public_payload(db: Session, query: tuple[int, int] | None) -> dict:
    """La foto publicada del bloque pedido, o la más reciente. Lee sólo `neighborhood_publications`.

    Las clases se calculan con el umbral guardado en la foto, no con el actual. No expone quién publicó.
    """
    published = [tuple(row) for row in db.execute(
        select(NeighborhoodPublication.epi_year, NeighborhoodPublication.block)
        .order_by(NeighborhoodPublication.epi_year.desc(), NeighborhoodPublication.block.desc())
    ).all()]
    if not published:
        raise HTTPException(status_code=404, detail=NO_PUBLICATIONS)
    key = query or published[0]
    row = _publication(db, *key) if key in published else None
    if row is None:
        raise HTTPException(status_code=404, detail=NOT_PUBLISHED)
    return {
        "period": period_out(block_period(row.epi_year, row.block), row.through),
        "updated_at": as_utc(row.published_at).isoformat(),
        "threshold": row.threshold,
        "show_ranking": row.show_ranking,
        "classes": count_classes(row.threshold),
        "fictitious": row.fictitious,
        "items": row.items_json,
        "published_blocks": [{"epi_year": year, "block": block} for year, block in published],
    }
