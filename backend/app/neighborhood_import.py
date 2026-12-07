"""Importador idempotente de barrios (GeoJSON DGEyC 2025 digitalizado). Sin dependencias geoespaciales.

Valida todo el archivo antes de escribir: un error no deja filas a medio importar.
Reglas de validación:
- `code` es un slug ASCII (minúsculas, dígitos y guiones simples) y no se repite;
- geometrías Polygon o MultiPolygon, con coordenadas dentro de BBOX;
- anillos con al menos 4 posiciones y cerrados;
- cada polígono tiene área > 0: |anillo exterior| - Σ|huecos| > 0 (rechaza anillos degenerados,
  bowtie simétrico y huecos mayores que el contorno).
Errores de validación: NeighborhoodImportError, con mensaje propio; la CLI sale con código 1 y no
escribe nada. Errores de base (SQLAlchemyError) se informan aparte.

CLI (desde backend/, con SECRET_KEY y DATABASE_URL en el entorno o en .env):
    python -m app.neighborhood_import <ruta.geojson> [--create-schema]
"""

import argparse
import json
import math
import re
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .config import get_settings
from .database import Base, build_engine, build_session_factory
from .geo_utils import clear_neighborhood_cache, geojson_column, geojson_value, parse_geojson
from .models import Neighborhood, utcnow


# Bbox amplio de la ciudad: sólo detecta coordenadas claramente erróneas (no reemplaza CITY_BOUNDS).
BBOX = {"west": -67.05, "east": -66.70, "south": -29.60, "north": -29.30}
REVIEW_STATUSES = ("ok", "dudoso")
CODE_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
EARTH_RADIUS_M = 6_371_008.8
COORDINATE_DECIMALS = 9
MAX_CODE = 64
MAX_NAME = 120
MAX_SOURCE = 200
MAX_VERSION = 80


class NeighborhoodImportError(ValueError):
    """Archivo o barrio inválido; el mensaje indica qué corregir."""


def _fail(message: str) -> None:
    raise NeighborhoodImportError(message)


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _text(value: Any, where: str, field: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        _fail(f"{where}: {field} vacío o inválido (máximo {limit} caracteres)")
    return value.strip()


def _position(value: Any, where: str) -> list[float]:
    if not isinstance(value, list) or len(value) < 2 or not all(_is_number(v) for v in value[:2]):
        _fail(f"{where}: posición inválida")
    lon, lat = float(value[0]), float(value[1])
    if not (math.isfinite(lon) and math.isfinite(lat)):
        _fail(f"{where}: coordenada no finita")
    if not (BBOX["west"] <= lon <= BBOX["east"] and BBOX["south"] <= lat <= BBOX["north"]):
        _fail(f"{where}: coordenada {lon}, {lat} fuera de los límites de la ciudad")
    return [round(lon, COORDINATE_DECIMALS), round(lat, COORDINATE_DECIMALS)]


def _ring(value: Any, where: str) -> list[list[float]]:
    if not isinstance(value, list) or len(value) < 4:
        _fail(f"{where}: anillo con menos de 4 posiciones")
    ring = [_position(position, where) for position in value]
    if ring[0] != ring[-1]:
        _fail(f"{where}: anillo no cerrado")
    return ring


def _polygon(value: Any, where: str) -> list[list[list[float]]]:
    if not isinstance(value, list) or not value:
        _fail(f"{where}: polígono sin anillos")
    return [_ring(ring, where) for ring in value]


def _multipolygon(geometry: Any, where: str) -> dict[str, Any]:
    """Normaliza Polygon y MultiPolygon a MultiPolygon EPSG:4326."""
    if not isinstance(geometry, dict):
        _fail(f"{where}: geometría ausente")
    kind, coordinates = geometry.get("type"), geometry.get("coordinates")
    if kind == "Polygon":
        polygons = [_polygon(coordinates, where)]
    elif kind == "MultiPolygon":
        if not isinstance(coordinates, list) or not coordinates:
            _fail(f"{where}: MultiPolygon sin polígonos")
        polygons = [_polygon(polygon, where) for polygon in coordinates]
    else:
        _fail(f"{where}: geometría {kind!r} no admitida; se esperaba Polygon o MultiPolygon")
    return {"type": "MultiPolygon", "coordinates": polygons}


def _ring_area_m2(ring: list[list[float]], mean_lat: float) -> float:
    # Proyección equirectangular local: error despreciable a la escala de la ciudad.
    points = [
        (EARTH_RADIUS_M * math.radians(lon) * math.cos(mean_lat), EARTH_RADIUS_M * math.radians(lat))
        for lon, lat in ring
    ]
    shoelace = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(points, points[1:]))
    return abs(shoelace) / 2


def _mean_latitude(geometry: dict[str, Any]) -> float:
    latitudes = [lat for polygon in geometry["coordinates"] for ring in polygon for _lon, lat in ring]
    return math.radians(sum(latitudes) / len(latitudes))


def _polygon_area_m2(rings: list[list[list[float]]], mean_lat: float) -> float:
    """|exterior| - Σ|huecos|, en m²."""
    outer, *holes = rings
    return _ring_area_m2(outer, mean_lat) - sum(_ring_area_m2(hole, mean_lat) for hole in holes)


def area_m2(geometry: dict[str, Any]) -> float:
    """Área aproximada en m², descontando huecos. Sólo informativa."""
    mean_lat = _mean_latitude(geometry)
    return round(sum(_polygon_area_m2(rings, mean_lat) for rings in geometry["coordinates"]), 2)


def _check_polygon_areas(geometry: dict[str, Any], where: str) -> None:
    """Exige área > 0 en cada polígono: rechaza anillos degenerados, bowtie simétrico o huecos mayores que el contorno."""
    mean_lat = _mean_latitude(geometry)
    for number, rings in enumerate(geometry["coordinates"], start=1):
        if _polygon_area_m2(rings, mean_lat) <= 0:
            _fail(f"{where}: polígono {number} con área nula o negativa "
                  "(anillo degenerado, bowtie simétrico o hueco mayor que el contorno)")


def _load(source: str | Path | Mapping) -> Any:
    if isinstance(source, Mapping):
        return source
    try:
        return json.loads(Path(source).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        _fail("No se pudo leer el GeoJSON: archivo inexistente o JSON inválido")


def parse_neighborhoods(source: str | Path | Mapping, source_version: str | None = None) -> dict[str, Any]:
    """Valida el FeatureCollection completo y devuelve filas normalizadas. No escribe nada."""
    collection = _load(source)
    if not isinstance(collection, dict) or collection.get("type") != "FeatureCollection":
        _fail("Se esperaba un FeatureCollection")
    features = collection.get("features")
    if not isinstance(features, list) or not features:
        _fail("El FeatureCollection no contiene barrios")
    metadata = collection.get("metadata")
    if not isinstance(metadata, dict):
        _fail("Falta el objeto metadata")
    label = _text(metadata.get("source"), "metadata", "source", MAX_SOURCE)
    version = _text(source_version or metadata.get("tool_version"), "metadata", "source_version", MAX_VERSION)

    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, feature in enumerate(features):
        where = f"feature {index}"
        if not isinstance(feature, dict) or feature.get("type") != "Feature":
            _fail(f"{where}: no es un Feature")
        properties = feature.get("properties")
        if not isinstance(properties, dict):
            _fail(f"{where}: properties ausentes")
        code = _text(properties.get("code"), where, "code", MAX_CODE)
        where = f"barrio {code!r}"
        if not CODE_PATTERN.fullmatch(code):
            _fail(f"{where}: code debe ser un slug: minúsculas ASCII, dígitos y guiones (p. ej. «barrio-alfa»)")
        if code in seen:
            _fail(f"code duplicado en el archivo: {code!r}")
        seen.add(code)
        review_status = properties.get("review_status")
        if review_status not in REVIEW_STATUSES:
            _fail(f"{where}: review_status debe ser ok o dudoso")
        geometry = _multipolygon(feature.get("geometry"), where)
        _check_polygon_areas(geometry, where)
        rows.append({
            "code": code,
            "name": _text(properties.get("name"), where, "name", MAX_NAME),
            "review_status": review_status,
            "geom": geometry,
            "area_m2": area_m2(geometry),
        })
    return {"rows": rows, "source": label, "source_version": version}


def import_neighborhoods(db: Session, geojson_path_or_dict: str | Path | Mapping, source_version: str | None = None) -> dict[str, Any]:
    """Inserta, actualiza o deja igual cada barrio por `code`. Idempotente: una segunda corrida no cambia nada."""
    parsed = parse_neighborhoods(geojson_path_or_dict, source_version)
    rows, label, version = parsed["rows"], parsed["source"], parsed["source_version"]
    codes = [row["code"] for row in rows]
    existing = {item.code: item for item in db.scalars(select(Neighborhood).where(Neighborhood.code.in_(codes)))}
    stored = {
        item_id: parse_geojson(value)
        for item_id, value in db.execute(
            select(Neighborhood.id, geojson_column(db)).where(Neighborhood.code.in_(codes))
        ).all()
    }
    counts = {"inserted": 0, "updated": 0, "unchanged": 0}
    now = utcnow()
    for row in rows:
        current = existing.get(row["code"])
        if current is None:
            db.add(Neighborhood(
                code=row["code"], name=row["name"], source=label, source_version=version,
                geom=geojson_value(db, row["geom"]), area_m2=row["area_m2"], review_status=row["review_status"],
                created_at=now, updated_at=now,
            ))
            counts["inserted"] += 1
            continue
        desired = {
            "name": row["name"], "source": label, "source_version": version,
            "area_m2": row["area_m2"], "review_status": row["review_status"],
        }
        changed = False
        for field, value in desired.items():
            if getattr(current, field) != value:
                setattr(current, field, value)
                changed = True
        if stored.get(current.id) != row["geom"]:
            current.geom = geojson_value(db, row["geom"])
            changed = True
        if changed:
            current.updated_at = now
            counts["updated"] += 1
        else:
            counts["unchanged"] += 1
    db.commit()
    clear_neighborhood_cache()
    return {"total": len(rows), **counts, "source": label, "source_version": version}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Importa barrios GeoJSON en la base de DATABASE_URL.")
    parser.add_argument("geojson", type=Path, help="Ruta del FeatureCollection de barrios")
    parser.add_argument("--create-schema", action="store_true", help="Crea las tablas del ORM si faltan (sólo desarrollo local)")
    args = parser.parse_args(argv)
    engine = build_engine(get_settings().database_url)
    try:
        if args.create_schema:
            Base.metadata.create_all(engine)
        with build_session_factory(engine)() as db:
            result = import_neighborhoods(db, args.geojson)
    except NeighborhoodImportError as error:
        print(f"Importación rechazada por validación (no se escribió nada): {error}", file=sys.stderr)
        return 1
    except SQLAlchemyError as error:
        print(f"Error de base de datos ({type(error).__name__}). Verificá la conexión de DATABASE_URL "
              "y que las migraciones estén aplicadas (o usá --create-schema en desarrollo local).", file=sys.stderr)
        return 1
    finally:
        engine.dispose()
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
