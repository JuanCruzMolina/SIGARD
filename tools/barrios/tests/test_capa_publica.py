"""Aceptación §5 del SPEC sobre la capa pública ya exportada (sólo lectura; se omite si no está).

Verifica recuento, validez, superposiciones, RMSE informado, metadata sin datos internos y que los
`dudoso` sean identificables. No regenera nada ni lee data/.
"""
import json
import re
from pathlib import Path

import pytest
from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform
from shapely.strtree import STRtree

CAPA = Path(__file__).resolve().parents[3] / "frontend/public/data/barrios_la_rioja_2025.geojson"
METADATA_PERMITIDA = {"source", "derivation", "tool_version", "generated_at", "georef_rmse_m", "crs", "notice"}
SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

pytestmark = pytest.mark.skipif(not CAPA.exists(), reason="La capa pública de barrios no está en este checkout")


@pytest.fixture(scope="module")
def capa():
    return json.loads(CAPA.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def geometrias_m(capa):
    # UTM 19S: la ciudad (~-66,85°) cae en esa zona; sólo se usa para medir áreas.
    a_utm = Transformer.from_crs("EPSG:4326", "EPSG:32719", always_xy=True).transform
    return [transform(a_utm, shape(f["geometry"])) for f in capa["features"]]


def test_recuento_y_validez(capa, geometrias_m):
    assert 250 <= len(capa["features"]) <= 300
    assert all(shape(f["geometry"]).is_valid for f in capa["features"])
    assert all(g.is_valid and g.area > 0 for g in geometrias_m)
    assert {f["geometry"]["type"] for f in capa["features"]} <= {"Polygon", "MultiPolygon"}


def test_sin_superposiciones_mayores_al_uno_por_ciento(geometrias_m):
    arbol = STRtree(geometrias_m)
    peor = 0.0
    for i, g in enumerate(geometrias_m):
        for j in arbol.query(g):
            if j > i:
                menor = min(g.area, geometrias_m[j].area)
                peor = max(peor, g.intersection(geometrias_m[j]).area / menor)
    assert peor <= 0.01


def test_metadata_informa_rmse_y_aviso_sin_datos_internos(capa):
    metadata = capa["metadata"]
    assert set(metadata) <= METADATA_PERMITIDA
    assert isinstance(metadata["georef_rmse_m"], (int, float)) and 0 < metadata["georef_rmse_m"] <= 60
    assert metadata["crs"] == "EPSG:4326"
    assert "aproximados" in metadata["notice"].lower()
    texto = CAPA.read_text(encoding="utf-8")
    for interno in ("seg_id", "seg_ids", "split", "color", "area_px", "C:\\\\", "/Users/", "data/interim", "data/raw"):
        assert interno not in texto


def test_properties_minimas_codes_slug_unicos_y_dudosos_identificables(capa):
    propiedades = [f["properties"] for f in capa["features"]]
    assert all(set(p) == {"code", "name", "review_status"} for p in propiedades)
    codes = [p["code"] for p in propiedades]
    assert len(codes) == len(set(codes)) and all(SLUG.match(c) for c in codes)
    estados = {p["review_status"] for p in propiedades}
    assert estados <= {"ok", "dudoso"}
    assert any(p["review_status"] == "dudoso" for p in propiedades)
