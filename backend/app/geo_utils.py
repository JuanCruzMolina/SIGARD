"""Geometría de barrios portable: PostGIS en ejecución, Python puro en SQLite (pruebas y demos).

Sin dependencias geoespaciales: el ray casting alcanza para polígonos con huecos.
En SQLite, los polígonos se parsean una vez y se guardan en un índice en memoria con su bbox. El índice
se revalida en cada consulta con (URL de la base, cantidad de filas, max(updated_at)) y el importador lo
descarta al terminar con clear_neighborhood_cache().
"""

import json
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import Neighborhood

# (versión, [(id, bbox, geometría GeoJSON), ...]). None hasta la primera consulta en SQLite.
_INDEX: tuple[tuple, list[tuple[int, tuple[float, float, float, float], dict[str, Any]]]] | None = None


def is_sqlite(db: Session) -> bool:
    return db.get_bind().dialect.name == "sqlite"


def geojson_column(db: Session):
    """Columna que devuelve la geometría como texto GeoJSON."""
    if is_sqlite(db):
        return Neighborhood.geom
    return func.ST_AsGeoJSON(Neighborhood.geom)


def geojson_value(db: Session, geometry: dict[str, Any]):
    """Valor de escritura: texto GeoJSON en SQLite, ST_GeomFromGeoJSON en PostGIS."""
    text = json.dumps(geometry, separators=(",", ":"))
    if is_sqlite(db):
        return text
    return func.ST_SetSRID(func.ST_GeomFromGeoJSON(text), 4326)


def parse_geojson(value: Any) -> dict[str, Any]:
    return json.loads(value) if isinstance(value, str) else value


def clear_neighborhood_cache() -> None:
    """Descarta el índice en memoria de barrios (SQLite). Lo llama el importador tras cada escritura."""
    global _INDEX
    _INDEX = None


def _point_in_ring(lon: float, lat: float, ring: list) -> bool:
    inside = False
    previous = len(ring) - 1
    for current in range(len(ring)):
        x1, y1 = ring[current][0], ring[current][1]
        x2, y2 = ring[previous][0], ring[previous][1]
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
        previous = current
    return inside


def _point_in_polygon(lon: float, lat: float, rings: list) -> bool:
    outer, *holes = rings
    return _point_in_ring(lon, lat, outer) and not any(_point_in_ring(lon, lat, hole) for hole in holes)


def _polygons(geojson_geom: dict[str, Any]) -> list:
    kind = geojson_geom.get("type")
    if kind == "Polygon":
        return [geojson_geom["coordinates"]]
    if kind == "MultiPolygon":
        return geojson_geom["coordinates"]
    raise ValueError("Se esperaba Polygon o MultiPolygon")


def _bbox(geojson_geom: dict[str, Any]) -> tuple[float, float, float, float]:
    """(oeste, sur, este, norte) de todos los anillos."""
    points = [point for polygon in _polygons(geojson_geom) for ring in polygon for point in ring]
    lons = [point[0] for point in points]
    lats = [point[1] for point in points]
    return min(lons), min(lats), max(lons), max(lats)


def point_in_multipolygon(lon: float, lat: float, geojson_geom: dict[str, Any]) -> bool:
    """True si el punto cae dentro de un Polygon o MultiPolygon GeoJSON, descontando huecos."""
    return any(_point_in_polygon(lon, lat, rings) for rings in _polygons(geojson_geom))


def _neighborhood_index(db: Session) -> list:
    """Polígonos de SQLite ordenados por code, parseados una sola vez; se reconstruyen si cambia la versión."""
    global _INDEX
    count, latest = db.execute(select(func.count(Neighborhood.id), func.max(Neighborhood.updated_at))).one()
    version = (str(db.get_bind().url), count, latest)
    index = _INDEX  # copia local: clear_neighborhood_cache() en otro hilo no la invalida a mitad de camino
    if index is None or index[0] != version:
        rows = db.execute(select(Neighborhood.id, geojson_column(db)).order_by(Neighborhood.code)).all()
        entries = []
        for item_id, value in rows:
            geometry = parse_geojson(value)
            entries.append((item_id, _bbox(geometry), geometry))
        index = (version, entries)
        _INDEX = index
    return index[1]


def locate_neighborhood(db: Session, lat: float, lng: float) -> Neighborhood | None:
    """Barrio que contiene el punto, o None si cae fuera de todos los polígonos.

    Caso de borde: un punto exactamente sobre el límite de un barrio puede resolverse distinto según el
    motor. En SQLite (ray casting) la paridad decide, así que el punto puede quedar en uno de los barrios
    vecinos o en ninguno. En PostGIS, ST_Contains devuelve false sobre el borde y el resultado es null.
    En SQLite se descartan los polígonos por bbox antes del ray casting.
    """
    if not is_sqlite(db):
        point = func.ST_SetSRID(func.ST_MakePoint(lng, lat), 4326)
        return db.scalar(
            select(Neighborhood)
            .where(func.ST_Contains(Neighborhood.geom, point))
            .order_by(Neighborhood.code)
            .limit(1)
        )
    for item_id, (west, south, east, north), geometry in _neighborhood_index(db):
        if west <= lng <= east and south <= lat <= north and point_in_multipolygon(lng, lat, geometry):
            return db.get(Neighborhood, item_id)
    return None
