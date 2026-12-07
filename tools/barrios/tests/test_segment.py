"""Pruebas de segment.py con un plano FICTICIO generado en memoria."""
from shapely.geometry import Point

import segment
from fixtures import config_prueba, plano_sintetico


def _barrio_con(barrios, punto):
    p = Point(punto)
    for b in barrios:
        if b["geom"].contains(p):
            return b
    return None


def test_segmenta_cuatro_barrios_sin_superposiciones():
    rgb, esperados = plano_sintetico()
    barrios, est = segment.segmentar(rgb, (rgb.shape[1], rgb.shape[0]), config_prueba())

    assert len(barrios) == 4
    assert est["superposicion_pct"] < 0.5
    for nombre in ("celeste", "verde", "lila"):
        assert _barrio_con(barrios, esperados[nombre]) is not None, nombre
    # Cada manzana cae en un barrio distinto, salvo las dos amarillas (misma calle).
    distintos = {id(_barrio_con(barrios, esperados[n])) for n in ("celeste", "verde", "lila")}
    assert len(distintos) == 3


def test_fusiona_manzanas_del_mismo_color_separadas_por_calle():
    rgb, esperados = plano_sintetico()
    barrios, _ = segment.segmentar(rgb, (rgb.shape[1], rgb.shape[0]), config_prueba())

    amarillo = _barrio_con(barrios, esperados["amarillo_a"])
    assert amarillo is _barrio_con(barrios, esperados["amarillo_b"])
    assert amarillo["n_bloques"] == 2
    # La calle entre ambas manzanas (x = 250..262) queda asignada al mismo barrio.
    assert amarillo["geom"].contains(Point(256, 95))


def test_texto_e_icono_no_cortan_el_barrio():
    rgb, esperados = plano_sintetico()
    barrios, _ = segment.segmentar(rgb, (rgb.shape[1], rgb.shape[0]), config_prueba())

    celeste = _barrio_con(barrios, esperados["celeste"])
    assert celeste["n_bloques"] == 4
    assert celeste["geom"].contains(Point(330, 240)) or celeste["geom"].contains(Point(360, 240))


def test_seg_id_estable_por_centroide():
    rgb, _ = plano_sintetico()
    barrios, _ = segment.segmentar(rgb, (rgb.shape[1], rgb.shape[0]), config_prueba())

    claves = [(b["centroid_px"][1], b["centroid_px"][0]) for b in barrios]
    assert claves == sorted(claves)
    assert [b["seg_id"] for b in barrios] == list(range(1, len(barrios) + 1))


def test_poligonos_validos_y_color_medio():
    rgb, esperados = plano_sintetico()
    barrios, _ = segment.segmentar(rgb, (rgb.shape[1], rgb.shape[0]), config_prueba())

    for b in barrios:
        assert b["geom"].is_valid
        assert len(b["mean_lab"]) == 3
    amarillo = _barrio_con(barrios, esperados["amarillo_a"])
    rgb_medio = [int(amarillo["mean_rgb_hex"][i:i + 2], 16) for i in (1, 3, 5)]
    assert all(abs(v - r) <= 6 for v, r in zip(rgb_medio, (250, 240, 120)))


def test_mascara_exclusion_y_margen():
    import numpy as np

    m = segment.mascara_exclusion((50, 60), [(10, 10, 20, 20)], 5)
    assert m[12, 12] and m[0, 30] and m[49, 30] and m[30, 0] and m[30, 59]
    assert not m[30, 30]
    m0 = segment.mascara_exclusion((50, 60), [], 0)
    assert not m0.any()
    assert np.array_equal(segment.reducir_rectangulos([(100, 100, 201, 201)], 4, 4), [(25, 25, 51, 51)])


def test_delta_e_y_lab():
    import numpy as np

    rgb = np.zeros((2, 2, 3), np.uint8)
    rgb[...] = (255, 255, 255)
    lab = segment.a_lab(rgb)
    assert abs(lab[0, 0, 0] - 100) < 0.5
    assert segment.delta_e(lab, lab).max() < 1e-4
    assert segment.hex_desde_rgb((254.6, 0.2, 127.5)) == "#ff0080"
