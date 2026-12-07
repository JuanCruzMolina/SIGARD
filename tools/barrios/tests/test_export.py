"""Pruebas de export.py con nombres y geometrías FICTICIAS en un directorio temporal."""
import json

import pytest
from shapely.geometry import Polygon, box, mapping, shape

import export


def _cuadrado(sid, x0, y0, lado=0.01):
    p = Polygon([(x0, y0), (x0 + lado, y0), (x0 + lado, y0 + lado), (x0, y0 + lado)])
    return {"type": "Feature", "properties": {"seg_id": sid, "area_px": 1.0},
            "geometry": mapping(p)}


def _escribir(tmp_path, features, filas):
    georef = tmp_path / "barrios_georef.geojson"
    georef.write_text(json.dumps({"type": "FeatureCollection", "metadata": {},
                                  "features": features}), encoding="utf-8")
    names = tmp_path / "names.csv"
    names.write_text("\n".join(["seg_id,name,code,review_status,notes"] + filas) + "\n",
                     encoding="utf-8")
    return georef, names


def test_exporta_con_codes_unicos_y_metadata(tmp_path):
    features = [_cuadrado(1, -66.9, -29.4), _cuadrado(2, -66.8, -29.4), _cuadrado(3, -66.7, -29.4)]
    georef, names = _escribir(tmp_path, features, [
        "1,Barrio Ficticio A,barrio-ficticio-a,ok,",
        "2,Barrio Ficticio B,barrio-ficticio-b,dudoso,revisar",
        "3,Barrio Ficticio C,barrio-ficticio-c,ok,",
    ])
    salida = tmp_path / "public" / "barrios.geojson"
    reporte = export.exportar(georef, names, salida, tmp_path / "rep.json")

    data = json.loads(salida.read_text(encoding="utf-8"))
    codes = [f["properties"]["code"] for f in data["features"]]
    assert len(codes) == len(set(codes)) == 3
    for f in data["features"]:
        assert set(f["properties"]) == {"code", "name", "review_status"}
    meta = data["metadata"]
    for clave in ("source", "derivation", "tool_version", "generated_at", "crs", "notice"):
        assert clave in meta
    assert meta["crs"] == "EPSG:4326"
    assert reporte["revision_pendiente"] == ["barrio-ficticio-b"]


def test_redondea_coordenadas_a_seis_decimales(tmp_path):
    p = Polygon([(-66.123456789, -29.123456789), (-66.1, -29.1), (-66.11, -29.2)])
    ft = {"type": "Feature", "properties": {"seg_id": 1}, "geometry": mapping(p)}
    georef, names = _escribir(tmp_path, [ft], ["1,Ficticio,ficticio-uno,ok,"])
    salida = tmp_path / "out.geojson"
    export.exportar(georef, names, salida)
    coords = json.loads(salida.read_text(encoding="utf-8"))["features"][0]["geometry"]["coordinates"]
    for x, y in coords[0]:
        assert round(x, 6) == x and round(y, 6) == y


def test_code_duplicado_falla(tmp_path):
    georef, names = _escribir(tmp_path, [_cuadrado(1, -66.9, -29.4), _cuadrado(2, -66.8, -29.4)], [
        "1,Uno,mismo-code,ok,", "2,Dos,mismo-code,ok,"])
    with pytest.raises(ValueError, match="repetido"):
        export.exportar(georef, names, tmp_path / "o.geojson")


def test_code_con_formato_invalido_falla(tmp_path):
    georef, names = _escribir(tmp_path, [_cuadrado(1, -66.9, -29.4)], ["1,Uno,Con Espacios,ok,"])
    with pytest.raises(ValueError, match="slug"):
        export.exportar(georef, names, tmp_path / "o.geojson")


def test_nombres_incompletos_fallan(tmp_path):
    georef, names = _escribir(tmp_path, [_cuadrado(1, -66.9, -29.4), _cuadrado(2, -66.8, -29.4)], [
        "1,Uno,uno,ok,"])
    with pytest.raises(ValueError, match="no coincide"):
        export.exportar(georef, names, tmp_path / "o.geojson")


def test_reporta_superposiciones_mayores_al_uno_por_ciento(tmp_path):
    p = Polygon([(-66.9, -29.4), (-66.89, -29.4), (-66.89, -29.39), (-66.9, -29.39)])
    q = Polygon([(-66.8952, -29.4), (-66.8852, -29.4), (-66.8852, -29.39), (-66.8952, -29.39)])
    features = [
        {"type": "Feature", "properties": {"seg_id": 1}, "geometry": mapping(p)},
        {"type": "Feature", "properties": {"seg_id": 2}, "geometry": mapping(q)},
    ]
    georef, names = _escribir(tmp_path, features, ["1,Uno,uno,ok,", "2,Dos,dos,ok,"])
    reporte = export.exportar(georef, names, tmp_path / "o.geojson")
    assert len(reporte["superposiciones_mayores_1pct"]) == 1


# Moño casi degenerado (FICTICIO): válido sin redondear; al redondear a 6 decimales se autointerseca.
MONO_ORIGINAL = [(-66.9, -29.4)] + [(-66.9 + dx * 1e-7, -29.4 + dy * 1e-7)
                                    for dx, dy in [(49, 6), (25, 6), (54, 18)]]


def _georef_con_properties(tmp_path, features):
    georef = tmp_path / "barrios_georef.geojson"
    georef.write_text(json.dumps({"type": "FeatureCollection", "metadata": {},
                                  "features": features}), encoding="utf-8")
    return georef


def test_moño_que_se_invalida_al_redondear_se_repara(tmp_path):
    original = Polygon(MONO_ORIGINAL)
    assert original.is_valid
    assert not Polygon([(round(x, 6), round(y, 6)) for x, y in MONO_ORIGINAL]).is_valid

    ft = {"type": "Feature", "properties": {"name": "Moño Ficticio", "code": "mono-ficticio",
                                           "review_status": "ok"},
          "geometry": mapping(original)}
    georef = _georef_con_properties(tmp_path, [ft])
    salida = tmp_path / "out.geojson"
    reporte = export.exportar(georef, None, salida, None)

    assert reporte["geometrias_reparadas"] == ["mono-ficticio"]
    assert reporte["superposiciones_residuales_restantes"] == 0
    datos = json.loads(salida.read_text(encoding="utf-8"))
    geom = shape(datos["features"][0]["geometry"])
    assert geom.is_valid and geom.area > 0
    assert geom.geom_type in ("Polygon", "MultiPolygon")
    for x, y in geom.exterior.coords if geom.geom_type == "Polygon" else \
            [c for p in geom.geoms for c in p.exterior.coords]:
        assert round(x, 6) == x and round(y, 6) == y


def test_reparar_bowtie_devuelve_partes_poligonales():
    bowtie = Polygon([(0, 0), (1, 1), (1, 0), (0, 1), (0, 0)])
    assert not bowtie.is_valid
    geom, reparada = export.reparar_geometria(bowtie)
    assert reparada is True
    assert geom.is_valid and geom.geom_type in ("Polygon", "MultiPolygon")
    assert geom.area > 0


def test_superposicion_residual_la_conserva_el_de_mayor_area():
    grande = box(-66.9, -29.4, -66.88, -29.39)
    chico = box(-66.8801, -29.4, -66.8691, -29.39)   # solape 0,9 % del menor: residual
    items = [{"code": "chico", "geom": chico}, {"code": "grande", "geom": grande}]
    reporte = export.limpiar_geometrias(items)

    assert reporte["superposiciones_residuales_corregidas"]["pares"] == 1
    assert reporte["superposiciones_residuales_restantes"] == 0
    por_code = {it["code"]: it["geom"] for it in items}
    assert abs(por_code["grande"].area - grande.area) < 1e-12
    assert abs(por_code["chico"].area - (chico.area - 0.0001 * 0.01)) < 1e-9
    assert por_code["chico"].intersection(por_code["grande"]).area < 1e-12


def test_superposicion_mayor_al_uno_por_ciento_no_se_resta():
    grande = box(-66.9, -29.4, -66.88, -29.39)
    chico = box(-66.885, -29.4, -66.875, -29.39)     # solape ~50 %: queda para superposiciones()
    items = [{"code": "chico", "geom": chico}, {"code": "grande", "geom": grande}]
    reporte = export.limpiar_geometrias(items)

    assert reporte["superposiciones_residuales_corregidas"]["pares"] == 0
    assert abs(items[0]["geom"].area - chico.area) < 1e-12
