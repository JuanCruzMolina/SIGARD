"""Fixture ficticia de «Situación actual»: barrios, casos y clima generados con semilla fija.

Todo es inventado: barrios `fixture-*` (cuatro rectángulos dentro de CITY_BOUNDS), direcciones «Calle Ficticia N»
y casos con `is_fictitious=True`. Sirve para pruebas y demos locales; no es cartografía ni evidencia real, y
nunca se escribe en `frontend/public`.
"""

import math
import random
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.epi_calendar import epi_week
from app.geo_utils import geojson_value, locate_neighborhood
from app.models import ConfirmedCase, Neighborhood, User, WeeklyWeather
from app.reports import CITY_BOUNDS
from app.security import hash_password


CASES_PER_FIXTURE = 30
FIXTURE_PREFIX = "fixture-"
FIXTURE_SOURCE = "Fixture ficticia de Situación actual"
GAP = 0.002  # separación entre rectángulos, en grados


def _boxes() -> list[tuple[str, str, tuple[float, float, float, float]]]:
    """(código, nombre, (oeste, sur, este, norte)) de cuatro barrios ficticios dentro de la ciudad."""
    west, east = CITY_BOUNDS["west"] + 0.01, CITY_BOUNDS["east"] - 0.01
    south, north = CITY_BOUNDS["south"] + 0.01, CITY_BOUNDS["north"] - 0.01
    mid_lng, mid_lat = (west + east) / 2, (south + north) / 2
    return [
        ("fixture-norte-este", "Barrio Norte Este ficticio", (mid_lng + GAP, mid_lat + GAP, east, north)),
        ("fixture-norte-oeste", "Barrio Norte Oeste ficticio", (west, mid_lat + GAP, mid_lng - GAP, north)),
        ("fixture-sur-este", "Barrio Sur Este ficticio", (mid_lng + GAP, south, east, mid_lat - GAP)),
        ("fixture-sur-oeste", "Barrio Sur Oeste ficticio", (west, south, mid_lng - GAP, mid_lat - GAP)),
    ]


def _square(west: float, south: float, east: float, north: float) -> list:
    return [[west, south], [east, south], [east, north], [west, north], [west, south]]


def _ensure_neighborhoods(db: Session) -> dict[str, Neighborhood]:
    """Crea los barrios ficticios si la base no tiene ninguno. Si ya hay barrios (por ejemplo, la capa pública
    importada por la fixture del mapa por barrio), los usa tal cual y no agrega cajas ficticias."""
    existing = db.scalars(select(Neighborhood)).all()
    if not existing:
        for code, name, (west, south, east, north) in _boxes():
            geometry = {"type": "MultiPolygon", "coordinates": [[_square(west, south, east, north)]]}
            # Área aproximada (grados a metros en la latitud media); sólo debe ser positiva.
            area = (east - west) * (north - south) * 111_320 ** 2 * math.cos(math.radians(abs((south + north) / 2)))
            db.add(Neighborhood(
                code=code, name=name, source=FIXTURE_SOURCE, source_version="fixture-1",
                geom=geojson_value(db, geometry), area_m2=area, review_status="ok",
            ))
        db.flush()
        existing = db.scalars(select(Neighborhood)).all()
    return {item.code: item for item in existing}


def _fixture_admin(db: Session) -> User:
    admin = db.scalar(select(User).where(User.rol == "admin").order_by(User.id).limit(1))
    if admin is None:
        admin = User(email="fixture-admin@example.test", password_hash=hash_password("fictitious-password"), rol="admin")
        db.add(admin)
        db.flush()
    return admin


def seed_situation(db: Session, seed: int = 20261201, reference: date = date(2026, 11, 22)) -> dict:
    """Carga barrios, 30 casos y clima de dos semanas. Idempotente: si ya hay casos ficticios, no escribe."""
    rng = random.Random(seed)
    neighborhoods = _ensure_neighborhoods(db)
    admin = _fixture_admin(db)
    created_cases = db.scalar(select(func.count()).select_from(ConfirmedCase).where(ConfirmedCase.is_fictitious.is_(True)))
    weeks = [epi_week(reference), epi_week(reference - timedelta(days=7))]
    if not created_cases:
        base = datetime.combine(reference, time(12, 0), tzinfo=timezone.utc)
        for index in range(CASES_PER_FIXTURE):
            _, _, (west, south, east, north) = rng.choice(_boxes())
            latitude, longitude = rng.uniform(south, north), rng.uniform(west, east)
            confirmed_on = reference - timedelta(days=rng.randint(0, 27))
            symptoms_on = confirmed_on - timedelta(days=rng.randint(1, 5)) if rng.random() < 0.7 else None
            year, number = epi_week(confirmed_on)
            origin = "excel_sisa" if rng.random() < 0.5 else "manual"
            neighborhood = locate_neighborhood(db, latitude, longitude)
            db.add(ConfirmedCase(
                latitude=latitude, longitude=longitude, address=f"Calle Ficticia {rng.randint(1, 999)}",
                neighborhood_id=neighborhood.id if neighborhood else None,
                confirmed_on=confirmed_on, symptoms_on=symptoms_on, epi_year=year, epi_week=number,
                classification="confirmado", origin=origin, batch_id=None,
                source_row=index + 2 if origin == "excel_sisa" else None,
                status="retirado" if index % 10 == 9 else "activo", is_fictitious=True,
                created_by=admin.id, created_at=base + timedelta(seconds=index), updated_at=base + timedelta(seconds=index),
            ))
        for year, number in weeks:
            temp_max = round(rng.uniform(24.0, 35.0), 1)
            temp_min = round(rng.uniform(12.0, 20.0), 1)
            rain_days = rng.randint(0, 7)
            db.add(WeeklyWeather(
                epi_year=year, epi_week=number, temp_max=temp_max, temp_min=temp_min,
                temp_mean=round((temp_max + temp_min) / 2, 1), rain=rain_days > 0, rain_days=rain_days,
                humidity_mean=round(rng.uniform(45.0, 85.0), 1), source="Fixture ficticia (no oficial)",
                updated_by=admin.id, updated_at=base,
            ))
        db.commit()
    return {"neighborhoods": len(neighborhoods), "cases": CASES_PER_FIXTURE, "weeks": weeks}
