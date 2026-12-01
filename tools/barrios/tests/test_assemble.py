"""Pruebas de assemble.py (y del pipeline assemble -> georef -> export) con datos FICTICIOS en tmp_path."""
import csv
import json

import pytest
from shapely.geometry import MultiPolygon, Polygon, mapping, shape

import assemble
import export
import georef
from fixtures import puntos_control_ficticios


def _rect(x0, y0, x1, y1):
    return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])


def _seg(sid, poligono):
    return {"type": "Feature", "properties": {"seg_id": sid, "area_px": poligono.area},
            "geometry": mapping(poligono)}


def _fila(sid, nombre, x, y, estado):
    return {"seg_id": sid, "name": nombre, "x": x, "y": y, "estado": estado}


def _escribir_todo(tmp_path, segs, filas):
    ruta_seg = tmp_path / "segments_px.geojson"
    ruta_seg.write_text(json.dumps({"type": "FeatureCollection", "metadata": {}, "features": segs}),
                        encoding="utf-8")
    ruta_lab = tmp_path / "labels.csv"
    with open(ruta_lab, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["seg_id", "name", "label_x_px", "label_y_px", "review_status", "notes"])
        for r in filas:
            w.writerow([r["seg_id"], r["name"], r["x"], r["y"], r["estado"], ""])
    return ruta_seg, ruta_lab


def _ensamblar(tmp_path, segs, filas, isla=0.0):
    ruta_seg, ruta_lab = _escribir_todo(tmp_path, segs, filas)
    salida = tmp_path / "interim"
    reporte = assemble.ensamblar_archivos(ruta_seg, ruta_lab, salida, isla)
    datos = json.loads((salida / "barrios_px.geojson").read_text(encoding="utf-8"))
    return datos["features"], reporte


def _por_nombre(features):
    return {f["properties"]["name"]: f for f in features}


def test_segmento_con_dos_rotulos_se_divide_sin_superposicion(tmp_path):
    segs = [_seg(1, _rect(0, 0, 200, 100))]
    filas = [_fila(1, "Barrio Ficticio A", 50, 50, "ok"),
             _fila(1, "Barrio Ficticio B", 150, 50, "ok")]
    features, reporte = _ensamblar(tmp_path, segs, filas)

    assert len(features) == 2
    geoms = [shape(f["geometry"]) for f in features]
    for f in features:
        assert f["properties"]["split"] is True
        assert f["properties"]["review_status"] == "dudoso"
    assert geoms[0].intersection(geoms[1]).area < 1e-6
    assert abs(sum(g.area for g in geoms) - 20000) / 20000 < 0.01
    assert reporte["segmentos_divididos"] == 1
    assert reporte["barrios_con_division"] == 2


def test_barrio_partido_en_dos_segmentos_se_disuelve(tmp_path):
    segs = [_seg(1, _rect(0, 0, 100, 100)), _seg(2, _rect(100, 0, 200, 100))]
    filas = [_fila(1, "Barrio Uno", 50, 50, "ok"),
             _fila(2, "barrio  uno", 150, 50, "ok")]
    features, reporte = _ensamblar(tmp_path, segs, filas)

    assert len(features) == 1
    ft = features[0]
    assert ft["properties"]["name"] == "Barrio Uno"
    assert ft["properties"]["seg_ids"] == [1, 2]
    assert ft["properties"]["split"] is False
    assert ft["properties"]["review_status"] == "ok"
    assert ft["geometry"]["type"] == "Polygon"
    assert abs(shape(ft["geometry"]).area - 20000) < 1e-6
    assert reporte["barrios_disueltos"] == 1


def test_excluir_se_descarta_y_sin_rotulo_sin_nombre_se_ignora(tmp_path):
    segs = [_seg(1, _rect(0, 0, 100, 100)),
            _seg(2, _rect(100, 0, 200, 100)),
            _seg(3, _rect(200, 0, 300, 100)),
            _seg(4, _rect(300, 0, 400, 100))]
    filas = [_fila(1, "Barrio Uno", 50, 50, "ok"),
             _fila(2, "Zona Excluida", 150, 50, "excluir"),
             _fila(3, "", 250, 50, "sin_rotulo"),
             _fila(4, "Barrio Dos", 350, 50, "ok"),
             _fila(4, "", 320, 50, "sin_rotulo")]
    features, reporte = _ensamblar(tmp_path, segs, filas)

    assert sorted(f["properties"]["name"] for f in features) == ["Barrio Dos", "Barrio Uno"]
    assert reporte["filas_ignoradas"] == {"excluir": 1, "sin_rotulo_sin_nombre": 2}
    assert reporte["segmentos_descartados"]["sin_nombre"] == 2


def test_sin_rotulo_con_nombre_se_une_a_su_barrio_y_queda_dudoso(tmp_path):
    segs = [_seg(1, _rect(0, 0, 100, 100)), _seg(2, _rect(100, 0, 200, 100))]
    filas = [_fila(1, "Barrio Uno", 50, 50, "ok"),
             _fila(2, "Barrio Uno", 150, 50, "sin_rotulo")]
    features, _ = _ensamblar(tmp_path, segs, filas)

    assert len(features) == 1
    assert features[0]["properties"]["seg_ids"] == [1, 2]
    assert features[0]["properties"]["review_status"] == "dudoso"


def test_codes_unicos_ante_colision(tmp_path):
    segs = [_seg(1, _rect(0, 0, 100, 100)), _seg(2, _rect(200, 0, 300, 100))]
    filas = [_fila(1, "Villa Ñu", 50, 50, "ok"),
             _fila(2, "Villa Nu", 250, 50, "ok")]
    features, reporte = _ensamblar(tmp_path, segs, filas)

    codes = sorted(f["properties"]["code"] for f in features)
    assert codes == ["villa-nu", "villa-nu-2"]
    assert reporte["codigos_con_sufijo"] == ["villa-nu-2"]


def test_slug_ascii_sin_tildes():
    assert assemble.slug("Ñandú Ñ") == "nandu-n"
    assert assemble.slug("  Barrio  Sur (norte) ") == "barrio-sur-norte"


def test_superposicion_la_conserva_el_barrio_de_mayor_area(tmp_path):
    segs = [_seg(1, _rect(0, 0, 100, 100)), _seg(2, _rect(50, 0, 150, 100))]
    filas = [_fila(1, "Barrio Uno", 25, 50, "ok"), _fila(2, "Barrio Dos", 125, 50, "ok")]
    features, reporte = _ensamblar(tmp_path, segs, filas)

    assert reporte["superposiciones_corregidas"]["pares"] == 1
    geoms = [shape(f["geometry"]) for f in features]
    assert geoms[0].intersection(geoms[1]).area < 1e-6
    assert abs(sum(g.area for g in geoms) - 15000) / 15000 < 0.01


def test_quitar_islas_respeta_la_pieza_mayor():
    grande = _rect(0, 0, 100, 100)
    chica = _rect(200, 0, 210, 10)
    multi = MultiPolygon([grande, chica])
    geom, n, area = assemble.quitar_islas(multi, 500)
    assert n == 1 and abs(area - 100) < 1e-6
    assert geom.geom_type == "Polygon"
    assert assemble.quitar_islas(multi, 0)[1] == 0
    solo_chica = _rect(0, 0, 10, 10)
    assert assemble.quitar_islas(solo_chica, 500)[0].equals(solo_chica)


def test_rotulo_de_segmento_inexistente_falla(tmp_path):
    with pytest.raises(ValueError, match="no existe"):
        _ensamblar(tmp_path, [_seg(1, _rect(0, 0, 100, 100))],
                   [_fila(9, "Barrio Uno", 50, 50, "ok")])


def test_division_sin_coordenadas_falla(tmp_path):
    segs = [_seg(1, _rect(0, 0, 200, 100))]
    filas = [_fila(1, "Barrio Uno", 50, 50, "ok"), _fila(1, "Barrio Dos", "", "", "ok")]
    with pytest.raises(ValueError, match="requieren"):
        _ensamblar(tmp_path, segs, filas)


def test_pipeline_assemble_georef_export(tmp_path):
    segs = [_seg(1, _rect(100, 100, 300, 250)),
            _seg(2, _rect(300, 100, 500, 250)),
            _seg(3, _rect(100, 300, 300, 450))]
    filas = [_fila(1, "Barrio Uno", 150, 150, "ok"),
             _fila(2, "Barrio Dos", 350, 150, "ok"),
             _fila(2, "Barrio Tres", 450, 150, "ok"),
             _fila(3, "Barrio Uno", 150, 350, "ok")]
    _ensamblar(tmp_path, segs, filas)
    barrios_px = tmp_path / "interim" / "barrios_px.geojson"

    ruta_puntos = tmp_path / "puntos.json"
    ruta_puntos.write_text(json.dumps(puntos_control_ficticios(8)), encoding="utf-8")
    georef_dir = tmp_path / "georef"
    reporte_g = georef.georreferenciar(ruta_puntos, barrios_px, georef_dir, orden=1)
    assert reporte_g["cumple_umbral"] is True
    georef_json = json.loads((georef_dir / "barrios_georef.geojson").read_text(encoding="utf-8"))
    assert {f["properties"]["name"] for f in georef_json["features"]} == \
        {"Barrio Uno", "Barrio Dos", "Barrio Tres"}

    salida = tmp_path / "publica" / "barrios.geojson"
    reporte = export.exportar(georef_dir / "barrios_georef.geojson", None, salida,
                              tmp_path / "export_report.json")
    datos = json.loads(salida.read_text(encoding="utf-8"))
    assert reporte["barrios"] == 3
    codes = [f["properties"]["code"] for f in datos["features"]]
    assert len(codes) == len(set(codes))
    for f in datos["features"]:
        assert set(f["properties"]) == {"code", "name", "review_status"}
    uno = _por_nombre(datos["features"])["Barrio Uno"]
    assert uno["properties"]["review_status"] == "ok"
    assert uno["geometry"]["type"] == "MultiPolygon"
    assert datos["metadata"]["crs"] == "EPSG:4326"
    assert "georef_rmse_m" in datos["metadata"]
    assert reporte["revision_pendiente"] == [
        f["properties"]["code"] for f in datos["features"]
        if f["properties"]["review_status"] == "dudoso"]
