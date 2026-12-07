"""Pruebas de georef.py con puntos FICTICIOS generados desde una transformación conocida."""
import json

import numpy as np
import pytest
from pyproj import Transformer
from shapely.geometry import Polygon, mapping

import georef


def _px_a_utm(px):
    """Transformación ficticia px -> UTM 19S (EPSG:32719): 0,5 m por píxel con leve rotación.

    El origen 700000 E queda cerca de -66,9° de longitud, como la ciudad.
    """
    x, y = px[:, 0], px[:, 1]
    return 700000 + 0.5 * x + 0.02 * y, 6745000 - 0.03 * x + 0.5 * y


def _puntos_ficticios(n=8, ruido_m=0.0, seed=3, epsg=32719):
    rng = np.random.default_rng(seed)
    px = rng.uniform(0, 6000, size=(n, 2))
    este, norte = _px_a_utm(px)
    este = este + rng.normal(0, ruido_m, n)
    norte = norte + rng.normal(0, ruido_m, n)
    inv = Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True)
    lon, lat = inv.transform(este, norte)
    return [{"name": f"P{i}", "px": [float(x), float(y)], "lonlat": [float(a), float(b)]}
            for i, ((x, y), a, b) in enumerate(zip(px, lon, lat))]


def test_ajuste_afin_con_rmse_menor_a_un_metro():
    modelo = georef.ajustar(_puntos_ficticios(8), orden=1)
    assert modelo["rmse_m"] < 1.0
    assert len(modelo["residuos"]) == 8


def test_ajuste_polinomico_orden_2_requiere_diez_puntos():
    with pytest.raises(ValueError):
        georef.ajustar(_puntos_ficticios(9), orden=2)
    modelo = georef.ajustar(_puntos_ficticios(10), orden=2)
    assert modelo["rmse_m"] < 1.0


def test_afin_requiere_seis_puntos():
    with pytest.raises(ValueError):
        georef.ajustar(_puntos_ficticios(5), orden=1)


def test_rmse_con_ruido_se_informa():
    modelo = georef.ajustar(_puntos_ficticios(12, ruido_m=2.0), orden=1)
    assert 0.5 < modelo["rmse_m"] < 6.0


def test_epsg_por_defecto_es_utm_19s():
    assert georef.EPSG_UTM_DEFECTO == 32719
    assert georef.ajustar(_puntos_ficticios(8), orden=1)["epsg"] == 32719


def test_epsg_configurable_ajusta_en_la_proyeccion_indicada():
    modelo = georef.ajustar(_puntos_ficticios(8, epsg=32720), orden=1, epsg=32720)
    assert modelo["epsg"] == 32720
    assert modelo["rmse_m"] < 1.0


def test_transforma_geometria_a_lonlat():
    modelo = georef.ajustar(_puntos_ficticios(8), orden=1)
    cuadrado = Polygon([(1000, 1000), (1400, 1000), (1400, 1300), (1000, 1300)])
    geo = georef.transformar_geometria(modelo, cuadrado)
    este, norte = _px_a_utm(np.array([[1000.0, 1000.0]]))
    lon, lat = Transformer.from_crs("EPSG:32719", "EPSG:4326", always_xy=True).transform(este, norte)
    x0, y0 = geo.exterior.coords[0]
    assert abs(x0 - lon[0]) < 1e-6 and abs(y0 - lat[0]) < 1e-6


def test_rechaza_puntos_de_ejemplo(tmp_path):
    ruta = tmp_path / "control_points.json"
    puntos = _puntos_ficticios(8)
    for p in puntos[:3]:
        p["ejemplo"] = True
    ruta.write_text(json.dumps(puntos), encoding="utf-8")
    with pytest.raises(ValueError, match="ejemplo"):
        georef.cargar_puntos(ruta)


def test_georreferenciar_escribe_salidas(tmp_path):
    ruta_puntos = tmp_path / "puntos.json"
    ruta_puntos.write_text(json.dumps(_puntos_ficticios(8)), encoding="utf-8")
    segmentos = tmp_path / "segments_px.geojson"
    cuadrado = Polygon([(100, 100), (300, 100), (300, 250), (100, 250)])
    segmentos.write_text(json.dumps({
        "type": "FeatureCollection", "metadata": {"unidades": "px"},
        "features": [{"type": "Feature", "properties": {"seg_id": 1},
                      "geometry": mapping(cuadrado)}]}), encoding="utf-8")
    reporte = georef.georreferenciar(ruta_puntos, segmentos, tmp_path / "salida", orden=1)
    assert reporte["cumple_umbral"] is True
    assert reporte["crs_proyeccion_intermedia"] == "EPSG:32719"
    salida = json.loads((tmp_path / "salida" / "barrios_georef.geojson").read_text(encoding="utf-8"))
    assert salida["metadata"]["crs"] == "EPSG:4326"
    assert salida["features"][0]["properties"]["seg_id"] == 1
    lon, lat = salida["features"][0]["geometry"]["coordinates"][0][0]
    assert -67.5 < lon < -66.0 and -30.0 < lat < -29.0
