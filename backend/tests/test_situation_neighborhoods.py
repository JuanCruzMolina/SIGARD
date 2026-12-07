"""Situación actual, Iteración 0: capa de barrios. Datos ficticios generados en la prueba."""
import importlib.util
import json
from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.geo_utils import geojson_value, locate_neighborhood, parse_geojson, point_in_multipolygon
from app.models import Neighborhood, utcnow
from app.neighborhood_import import NeighborhoodImportError, import_neighborhoods
from test_prevention_content import add_user, auth


ADMIN_LIST = "/api/v1/admin/situation/neighborhoods"
PUBLIC_LIST = "/api/v1/public/neighborhoods"
REAL_GEOJSON = Path(__file__).resolve().parents[2] / "frontend/public/data/barrios_la_rioja_2025.geojson"
NOTICE = "Límites aproximados; no oficiales."


def session(client):
    return client.app.state.SessionLocal()


def square(west, south, east, north):
    return [[west, south], [east, south], [east, north], [west, north], [west, south]]


def feature(code, name, review_status, geometry):
    return {"type": "Feature", "properties": {"code": code, "name": name, "review_status": review_status}, "geometry": geometry}


def fictional_features():
    """Tres barrios ficticios: Polygon, MultiPolygon y Polygon con hueco."""
    return [
        feature("barrio-alfa", "Barrio Alfa ficticio", "ok",
                {"type": "Polygon", "coordinates": [square(-66.86, -29.42, -66.85, -29.41)]}),
        feature("barrio-beta", "Barrio Beta ficticio", "dudoso",
                {"type": "MultiPolygon", "coordinates": [
                    [square(-66.84, -29.42, -66.83, -29.41)],
                    [square(-66.82, -29.40, -66.81, -29.39)],
                ]}),
        feature("barrio-gamma", "Barrio Gamma ficticio", "ok",
                {"type": "Polygon", "coordinates": [
                    square(-66.80, -29.40, -66.78, -29.38),
                    square(-66.795, -29.395, -66.785, -29.385),
                ]}),
    ]


def fictional_collection(**metadata):
    return {
        "type": "FeatureCollection",
        "metadata": {
            "source": "Fuente ficticia de prueba",
            "derivation": "generada en la prueba",
            "tool_version": "test-1",
            "crs": "EPSG:4326",
            "notice": NOTICE,
            **metadata,
        },
        "features": fictional_features(),
    }


def count_rows(client):
    with session(client) as db:
        return db.scalar(select(func.count()).select_from(Neighborhood))


def test_import_is_idempotent_and_reads_a_file(client, tmp_path):
    path = tmp_path / "barrios-ficticios.geojson"
    path.write_text(json.dumps(fictional_collection()), encoding="utf-8")
    with session(client) as db:
        first = import_neighborhoods(db, path)
        second = import_neighborhoods(db, path)
    assert first == {"total": 3, "inserted": 3, "updated": 0, "unchanged": 0,
                     "source": "Fuente ficticia de prueba", "source_version": "test-1"}
    assert second["inserted"] == 0 and second["updated"] == 0 and second["unchanged"] == 3
    assert count_rows(client) == 3


def test_changed_name_or_geometry_updates_only_that_neighborhood(client):
    data = fictional_collection()
    with session(client) as db:
        import_neighborhoods(db, data)
    data["features"][0]["properties"]["name"] = "Barrio Alfa renombrado"
    data["features"][2]["geometry"] = {"type": "Polygon", "coordinates": [square(-66.80, -29.40, -66.78, -29.38)]}
    with session(client) as db:
        result = import_neighborhoods(db, data)
        renamed = db.scalar(select(Neighborhood).where(Neighborhood.code == "barrio-alfa"))
        reshaped = db.scalar(select(Neighborhood).where(Neighborhood.code == "barrio-gamma"))
        assert (result["inserted"], result["updated"], result["unchanged"]) == (0, 2, 1)
        assert renamed.name == "Barrio Alfa renombrado"
        assert parse_geojson(reshaped.geom)["type"] == "MultiPolygon" and len(parse_geojson(reshaped.geom)["coordinates"]) == 1


def test_polygon_is_normalized_to_multipolygon_and_area_is_approximate(client):
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
        alfa = db.scalar(select(Neighborhood).where(Neighborhood.code == "barrio-alfa"))
        gamma = db.scalar(select(Neighborhood).where(Neighborhood.code == "barrio-gamma"))
    assert parse_geojson(alfa.geom)["type"] == "MultiPolygon"
    # 0.01 x 0.01 grados cerca de -29.4 ≈ 1.08 km²; gamma es un cuadrado de lado doble menos un hueco igual a alfa.
    assert 1.0e6 < alfa.area_m2 < 1.2e6
    assert gamma.area_m2 == pytest.approx(3 * alfa.area_m2, rel=1e-3)


@pytest.mark.parametrize("mutate, message", [
    (lambda d: d["features"][1]["properties"].update(code="barrio-alfa"), "code duplicado"),
    (lambda d: d["features"][0]["properties"].update(review_status="revisado"), "review_status"),
    (lambda d: d["features"][0]["properties"].update(code="   "), "code vacío"),
    (lambda d: d["features"][0].update(geometry={"type": "Polygon", "coordinates": [square(-66.0, -29.42, -65.99, -29.41)]}),
     "fuera de los límites"),
    (lambda d: d["features"][0].update(geometry={"type": "LineString", "coordinates": [[-66.86, -29.42], [-66.85, -29.41]]}),
     "no admitida"),
    (lambda d: d["features"][0].update(geometry={"type": "Polygon", "coordinates": [[[-66.86, -29.42], [-66.85, -29.42], [-66.85, -29.41], [-66.84, -29.41]]]}),
     "no cerrado"),
    (lambda d: d["metadata"].pop("source"), "source"),
    (lambda d: d.update(type="Feature"), "FeatureCollection"),
    # El último barrio es inválido: los dos anteriores, válidos, tampoco deben escribirse.
    (lambda d: d["features"][2]["properties"].update(name=""), "name vacío"),
])
def test_invalid_input_is_rejected_without_writing(client, mutate, message):
    data = fictional_collection()
    mutate(data)
    with session(client) as db:
        with pytest.raises(NeighborhoodImportError, match=message):
            import_neighborhoods(db, data)
    assert count_rows(client) == 0


def test_point_in_multipolygon_handles_holes_and_several_parts():
    features = {item["properties"]["code"]: item["geometry"] for item in fictional_features()}
    gamma, beta = features["barrio-gamma"], features["barrio-beta"]
    assert point_in_multipolygon(-66.782, -29.382, gamma)  # dentro del anillo exterior
    assert not point_in_multipolygon(-66.79, -29.39, gamma)  # dentro del hueco
    assert not point_in_multipolygon(-66.5, -29.4, gamma)  # fuera de la figura
    assert point_in_multipolygon(-66.815, -29.395, beta)  # segunda parte del MultiPolygon
    assert not point_in_multipolygon(-66.825, -29.395, beta)  # entre las dos partes
    with pytest.raises(ValueError):
        point_in_multipolygon(0.0, 0.0, {"type": "Point", "coordinates": [0.0, 0.0]})


def test_locate_neighborhood_uses_imported_polygons(client):
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
        # Argumentos en orden (lat, lng).
        assert locate_neighborhood(db, -29.415, -66.855).code == "barrio-alfa"
        assert locate_neighborhood(db, -29.395, -66.815).code == "barrio-beta"
        assert locate_neighborhood(db, -29.39, -66.79) is None  # hueco de gamma
        assert locate_neighborhood(db, -29.5, -66.5) is None


def test_admin_list_requires_admin_and_returns_items_and_geojson(client):
    admin = add_user(client)
    viewer = add_user(client, email="usuario@example.test", role="user")
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
    assert client.get(ADMIN_LIST).status_code == 401
    assert client.get(ADMIN_LIST, headers=auth(viewer)).status_code == 403
    response = client.get(ADMIN_LIST, headers=auth(admin))
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert [item["name"] for item in body["items"]] == sorted(item["name"] for item in body["items"])
    assert set(body["items"][0]) == {"id", "code", "name", "review_status"}
    assert body["geojson"]["type"] == "FeatureCollection"
    assert len(body["geojson"]["features"]) == 3
    assert all(item["geometry"]["type"] in {"Polygon", "MultiPolygon"} for item in body["geojson"]["features"])


def test_public_neighborhoods_is_open_and_exposes_only_delimitation(client):
    assert client.get(PUBLIC_LIST).status_code == 404  # sin carga todavía
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
    response = client.get(PUBLIC_LIST)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=300"
    body = response.json()
    assert body["type"] == "FeatureCollection" and len(body["features"]) == 3
    assert all(set(item["properties"]) == {"code", "name", "review_status"} for item in body["features"])
    assert body["metadata"] == {"source": "Fuente ficticia de prueba", "notice": NOTICE, "source_version": "test-1"}


def test_migration_is_chained_after_internal_alerts_and_declares_the_table():
    # La migración usa geometría PostGIS: SQLite no la ejecuta. Su SQL se revisa en modo offline (ver informe).
    path = Path(__file__).parents[1] / "migrations/versions/20261201_01_neighborhoods.py"
    spec = importlib.util.spec_from_file_location("neighborhoods_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert migration.revision == "20261201_01" and migration.down_revision == "20261114_06"
    source = path.read_text(encoding="utf-8")
    assert '"neighborhoods"' in source and "postgresql_using=\"gist\"" in source


@pytest.mark.skipif(not REAL_GEOJSON.exists(), reason="El GeoJSON público de barrios no está en este checkout")
def test_real_public_geojson_imports_296_neighborhoods_idempotently(client):
    with session(client) as db:
        first = import_neighborhoods(db, REAL_GEOJSON)
        second = import_neighborhoods(db, REAL_GEOJSON)
    assert first["total"] == 296 and first["inserted"] == 296
    assert second["unchanged"] == 296 and second["inserted"] == 0 and second["updated"] == 0
    assert count_rows(client) == 296


def test_public_response_and_404_do_not_expose_internal_fields(client):
    empty = client.get(PUBLIC_LIST)
    assert empty.status_code == 404 and "public" not in empty.headers.get("cache-control", "")
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
    body = client.get(PUBLIC_LIST).json()
    assert set(body) == {"type", "features", "metadata"}
    assert all(set(item) == {"type", "properties", "geometry"} for item in body["features"])
    assert all(item["geometry"]["type"] == "MultiPolygon" for item in body["features"])
    text = json.dumps(body)
    for internal in ('"id"', "area_m2", "created_at", "updated_at", "tool_version"):
        assert internal not in text


def test_review_status_change_is_an_update_and_dudoso_is_listed(client):
    admin = add_user(client)
    data = fictional_collection()
    with session(client) as db:
        import_neighborhoods(db, data)
    data["features"][0]["properties"]["review_status"] = "dudoso"
    with session(client) as db:
        result = import_neighborhoods(db, data)
    assert (result["updated"], result["unchanged"]) == (1, 2)
    items = client.get(ADMIN_LIST, headers=auth(admin)).json()["items"]
    assert sorted(item["code"] for item in items if item["review_status"] == "dudoso") == ["barrio-alfa", "barrio-beta"]


def test_cli_imports_once_and_rejects_invalid_file(tmp_path, monkeypatch, capsys):
    from app import neighborhood_import
    from app.config import get_settings

    database = tmp_path / "cli.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{database.as_posix()}")
    get_settings.cache_clear()
    try:
        valid = tmp_path / "ficticio.geojson"
        valid.write_text(json.dumps(fictional_collection()), encoding="utf-8")
        assert neighborhood_import.main([str(valid), "--create-schema"]) == 0
        assert json.loads(capsys.readouterr().out)["inserted"] == 3
        assert neighborhood_import.main([str(valid)]) == 0
        assert json.loads(capsys.readouterr().out)["unchanged"] == 3
        invalid_data = fictional_collection()
        invalid_data["features"][1]["properties"]["review_status"] = "revisado"
        invalid = tmp_path / "invalido.geojson"
        invalid.write_text(json.dumps(invalid_data), encoding="utf-8")
        assert neighborhood_import.main([str(invalid)]) == 1
        error = capsys.readouterr().err
        assert "Importación rechazada por validación" in error and "DATABASE_URL" not in error
    finally:
        get_settings.cache_clear()


DEGENERATE_RINGS = {
    "sin área": [[[-66.86, -29.42], [-66.85, -29.42], [-66.86, -29.42], [-66.85, -29.42], [-66.86, -29.42]]],
    "bowtie simétrico": [[[-66.86, -29.42], [-66.85, -29.41], [-66.85, -29.42], [-66.86, -29.41], [-66.86, -29.42]]],
    "hueco mayor que el contorno": [
        square(-66.86, -29.42, -66.85, -29.41),
        square(-66.87, -29.43, -66.84, -29.40),
    ],
}


@pytest.mark.parametrize("label", sorted(DEGENERATE_RINGS))
def test_degenerate_geometry_is_rejected_before_writing(client, label):
    data = fictional_collection()
    data["features"][0]["geometry"] = {"type": "Polygon", "coordinates": DEGENERATE_RINGS[label]}
    with session(client) as db:
        with pytest.raises(NeighborhoodImportError, match="área nula o negativa"):
            import_neighborhoods(db, data)
    assert count_rows(client) == 0


@pytest.mark.parametrize("code", ["Barrio Alfa", "barrio_alfa", "barrio-Alfa", "barrio--alfa", "-barrio-alfa", "barrio-ñandú"])
def test_code_must_be_a_slug(client, code):
    data = fictional_collection()
    data["features"][0]["properties"]["code"] = code
    with session(client) as db:
        with pytest.raises(NeighborhoodImportError, match="slug"):
            import_neighborhoods(db, data)
    assert count_rows(client) == 0


def test_locate_reuses_parsed_polygons_until_the_layer_changes(client, monkeypatch):
    from app import geo_utils

    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
        assert locate_neighborhood(db, -29.415, -66.855).code == "barrio-alfa"
        parsed = []
        original = geo_utils.parse_geojson
        monkeypatch.setattr(geo_utils, "parse_geojson", lambda value: parsed.append(value) or original(value))
        assert locate_neighborhood(db, -29.395, -66.815).code == "barrio-beta"
        assert locate_neighborhood(db, -29.415, -66.855).code == "barrio-alfa"
        assert parsed == []  # índice en caché: ningún polígono se parsea de nuevo


def test_locate_cache_is_invalidated_after_reimport(client):
    moved = fictional_collection()
    moved["features"][0]["geometry"] = {"type": "Polygon", "coordinates": [square(-66.75, -29.50, -66.74, -29.49)]}
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
        assert locate_neighborhood(db, -29.415, -66.855).code == "barrio-alfa"
        import_neighborhoods(db, moved)
        assert locate_neighborhood(db, -29.415, -66.855) is None
        assert locate_neighborhood(db, -29.495, -66.745).code == "barrio-alfa"


def test_locate_cache_detects_direct_writes_by_version(client):
    with session(client) as db:
        import_neighborhoods(db, fictional_collection())
        assert locate_neighborhood(db, -29.415, -66.855).code == "barrio-alfa"
        row = db.scalar(select(Neighborhood).where(Neighborhood.code == "barrio-alfa"))
        row.geom = geojson_value(db, {"type": "MultiPolygon", "coordinates": [[square(-66.75, -29.50, -66.74, -29.49)]]})
        # Estrictamente posterior a la importación: en Windows el reloj de pared (GetSystemTimeAsFileTime) puede
        # devolver el mismo instante para la importación y esta escritura si caen en el mismo tick, y entonces la
        # versión (URL, cantidad, max(updated_at)) no cambia. Era la causa de la falla intermitente en la regresión.
        row.updated_at = utcnow() + timedelta(seconds=1)
        db.commit()
        assert locate_neighborhood(db, -29.415, -66.855) is None
