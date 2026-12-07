# -*- coding: utf-8 -*-
"""Exporta la capa pública de barrios con validaciones.

Entrada:
  data/interim/barrios/barrios_georef.geojson  (de georef.py; properties name/code/review_status)
  names.csv opcional (seg_id,name,code,review_status,notes). Si se pasa, se une por seg_id
  y reemplaza las properties; sin names.csv se usan las properties del GeoJSON.
Salida (obligatoria con --out; no hay ruta por defecto):
  p. ej. frontend/public/data/barrios_la_rioja_2025.geojson, sólo tras aprobación del responsable.

Validaciones: nombres completos, code en slug ASCII único, review_status válido y geometrías
válidas. Las superposiciones mayores al 1 % del área del menor se reportan (no bloquean).

Uso:
  python -B tools/barrios/export.py --out ruta.geojson [--georef ...] [--names names.csv]
"""
from __future__ import annotations

import argparse
import csv
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from shapely import get_coordinates
from shapely.geometry import mapping, shape
from shapely.strtree import STRtree
from shapely.validation import make_valid

from segment import RAIZ, VERSION_HERRAMIENTA, _solo_poligonos

INTERIM = RAIZ / "data" / "interim" / "barrios"
EPS_AREA = 1e-12  # grados² (solapes numéricos despreciables)
MAX_PASADAS = 8  # el redondeo a 6 decimales deja microsolapes que la resta reduce sólo en parte
CODIGO_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
ESTADOS = {"ok", "dudoso"}
COLUMNAS = ["seg_id", "name", "code", "review_status", "notes"]
DECIMALES = 6
UMBRAL_SUPERPOSICION = 0.01
FUENTE = ("Dirección General de Estadísticas y Censo (DGEyC), La Rioja · "
          "Ciudad de La Rioja, distribución por barrios 2025")
DERIVACION = "Digitalización semiautomática aproximada (SIGARD tools/barrios)"
AVISO = "Límites aproximados; no oficiales."


def leer_nombres(ruta) -> dict:
    """Lee names.csv y devuelve {seg_id: fila}. Valida encabezados."""
    with open(ruta, encoding="utf-8", newline="") as f:
        lector = csv.DictReader(f)
        if lector.fieldnames is None or set(COLUMNAS) - set(lector.fieldnames):
            raise ValueError(f"names.csv debe tener las columnas {', '.join(COLUMNAS)}.")
        filas = {}
        for fila in lector:
            sid = int(fila["seg_id"])
            if sid in filas:
                raise ValueError(f"seg_id {sid} aparece más de una vez en names.csv.")
            filas[sid] = {k: (fila[k] or "").strip() for k in COLUMNAS}
    return filas


def _redondear(v):
    if isinstance(v, (list, tuple)):
        return [_redondear(x) for x in v]
    return round(float(v), DECIMALES)


def _redondear_geom(geom):
    """Redondea las coordenadas a DECIMALES. El número de vértices no cambia, así que no falla."""
    if geom.is_empty:
        return geom
    geo = mapping(geom)
    geo["coordinates"] = _redondear(geo["coordinates"])
    return shape(geo)


def reparar_geometria(geom):
    """Devuelve (geometría_válida, reparada). None si queda vacía o inválida.

    Usa make_valid y conserva sólo partes poligonales; si sigue inválida aplica buffer(0).
    """
    if geom.is_empty:
        return None, True
    if geom.is_valid:
        return geom, False
    reparada = _solo_poligonos(make_valid(geom))
    if reparada is None or not reparada.is_valid:
        reparada = _solo_poligonos(make_valid(geom.buffer(0)))
    if reparada is None or not reparada.is_valid:
        return None, True
    return reparada, True


def _redondeada(geom) -> bool:
    """True si todas las coordenadas tienen como máximo DECIMALES decimales."""
    return all(round(float(v), DECIMALES) == float(v) for v in get_coordinates(geom).ravel())


def _estabilizar(geom, code: str):
    """Redondea y repara hasta obtener una geometría válida y redondeada. Devuelve (geom, reparada).

    make_valid puede introducir vértices de intersección sin redondear, por eso se repite.
    """
    reparada = False
    g = geom
    for _ in range(MAX_PASADAS + 1):
        g, rep = reparar_geometria(_redondear_geom(g))
        reparada = reparada or rep
        if g is None:
            raise ValueError(f"code «{code}»: geometría inválida e irreparable.")
        if g.is_valid and _redondeada(g):
            return g, reparada
    raise ValueError(f"code «{code}»: no se logra una geometría válida y redondeada.")


def _es_residual(inter: float, a, b) -> bool:
    """Solape de redondeo: mayor que EPS_AREA y hasta UMBRAL_SUPERPOSICION del área del menor.

    Los solapes mayores no se tocan: los reporta superposiciones() como antes.
    """
    menor = min(a.area, b.area)
    return inter > EPS_AREA and menor > 0 and inter / menor <= UMBRAL_SUPERPOSICION


def _superposiciones_residuales(geoms: list):
    """Cantidad de pares con solape residual y su área total."""
    arbol = STRtree(geoms)
    pares, area = 0, 0.0
    for i, g in enumerate(geoms):
        for j in arbol.query(g):
            if j > i:
                inter = g.intersection(geoms[j]).area
                if _es_residual(inter, g, geoms[j]):
                    pares += 1
                    area += inter
    return pares, area


def _restar_residuales(items: list):
    """Resta los solapes residuales en orden de área descendente: el barrio mayor conserva la parte."""
    orden = sorted(items, key=lambda it: -it["geom"].area)
    originales = [it["geom"] for it in orden]
    arbol = STRtree(originales)
    pares, area = 0, 0.0
    for i, it in enumerate(orden):
        g = it["geom"]
        for j in arbol.query(originales[i]):
            if j < i:
                otro = orden[j]["geom"]
                inter = g.intersection(otro).area
                if _es_residual(inter, g, otro):
                    g = g.difference(otro)
                    pares += 1
                    area += inter
        it["geom"] = g
    return pares, area


def limpiar_geometrias(items: list) -> dict:
    """Redondea, repara las inválidas y resta superposiciones residuales (sobre items[*]['geom']).

    Sólo se restan solapes residuales (<= 1 % del menor, ver _es_residual), en orden de área
    descendente: el barrio mayor conserva la parte compartida. Se repite hasta MAX_PASADAS veces,
    redondeando y reparando tras cada resta. Los solapes > 1 % quedan para superposiciones().
    """
    reparadas = set()
    for it in items:
        geom, rep = _estabilizar(it["geom"], it["code"])
        if rep:
            reparadas.add(it["code"])
        it["geom"] = geom

    corregidas_pares, corregidas_area = 0, 0.0
    for _ in range(MAX_PASADAS):
        pares, _ = _superposiciones_residuales([it["geom"] for it in items])
        if pares == 0:
            break
        restados, area = _restar_residuales(items)
        corregidas_pares += restados
        corregidas_area += area
        for it in items:
            geom, rep = _estabilizar(it["geom"], it["code"])
            if rep:
                reparadas.add(it["code"])
            it["geom"] = geom

    restantes, _ = _superposiciones_residuales([it["geom"] for it in items])
    return {
        "geometrias_reparadas": sorted(reparadas),
        "superposiciones_residuales_corregidas": {"pares": corregidas_pares,
                                                  "area_grados2": corregidas_area},
        "superposiciones_residuales_restantes": restantes,
    }


def superposiciones(geoms: list, names: list, umbral: float = UMBRAL_SUPERPOSICION) -> list:
    """Pares cuya intersección supera umbral x área del menor."""
    arbol = STRtree(geoms)
    reportes = []
    for i, g in enumerate(geoms):
        for j in arbol.query(g):
            if j <= i:
                continue
            inter = g.intersection(geoms[j]).area
            menor = min(g.area, geoms[j].area)
            if menor > 0 and inter / menor > umbral:
                reportes.append({"a": names[i], "b": names[j],
                                 "pct_del_menor": round(100 * inter / menor, 3)})
    return reportes


def _unir_por_seg_id(features: list, nombres: dict) -> list:
    """Empareja cada feature con su fila de names.csv. Devuelve [(fila, feature)]."""
    por_id = {}
    for ft in features:
        sid = int(ft["properties"]["seg_id"])
        if sid in por_id:
            raise ValueError(f"seg_id {sid} duplicado en la capa georreferenciada.")
        por_id[sid] = ft
    faltan = sorted(set(por_id) - set(nombres))
    sobran = sorted(set(nombres) - set(por_id))
    if faltan or sobran:
        raise ValueError(f"names.csv no coincide con los segmentos: sin nombre {faltan[:10]}, "
                         f"sin segmento {sobran[:10]}.")
    return [(nombres[sid], ft) for sid, ft in por_id.items()]


def _desde_properties(features: list) -> list:
    """Toma name/code/review_status de las properties de cada feature."""
    pares = []
    for i, ft in enumerate(features):
        props = ft.get("properties") or {}
        fila = {k: str(props.get(k) or "").strip() for k in ("name", "code", "review_status")}
        if not fila["name"] or not fila["code"] or not fila["review_status"]:
            etiqueta = f"seg_id {props['seg_id']}" if "seg_id" in props else f"feature {i + 1}"
            raise ValueError(f"{etiqueta}: faltan name, code o review_status en properties.")
        pares.append((fila, ft))
    return pares


def construir_coleccion(features: list, nombres: dict | None, metadatos: dict):
    """Arma la colección validada. Devuelve (coleccion, reporte).

    Si nombres es None, usa name/code/review_status de las properties; si no, une por seg_id.
    """
    pares = _desde_properties(features) if nombres is None else _unir_por_seg_id(features, nombres)

    codigos = set()
    pendientes = []
    salida = []
    for fila, ft in pares:
        etiqueta = f"code «{fila['code']}»" if fila["code"] else "feature sin code"
        if not fila["name"]:
            raise ValueError(f"{etiqueta} no tiene name.")
        if not CODIGO_RE.match(fila["code"]):
            raise ValueError(f"{etiqueta} no es un slug ASCII válido.")
        if fila["code"] in codigos:
            raise ValueError(f"code «{fila['code']}» está repetido.")
        if fila["review_status"] not in ESTADOS:
            raise ValueError(f"{etiqueta}: review_status debe ser ok o dudoso.")
        codigos.add(fila["code"])
        if fila["review_status"] == "dudoso":
            pendientes.append(fila["code"])
        geom = shape(ft["geometry"])
        salida.append({
            "code": fila["code"],
            "geom": geom,
            "feature": {
                "type": "Feature",
                "properties": {"code": fila["code"], "name": fila["name"],
                               "review_status": fila["review_status"]},
                "geometry": None,
            },
        })

    salida.sort(key=lambda s: s["code"])
    limpieza = limpiar_geometrias(salida)
    sup = superposiciones([s["geom"] for s in salida], [s["code"] for s in salida])
    features_salida = []
    for s in salida:
        s["feature"]["geometry"] = mapping(s["geom"])
        features_salida.append(s["feature"])

    coleccion = {
        "type": "FeatureCollection",
        "metadata": {
            "source": FUENTE,
            "derivation": DERIVACION,
            "tool_version": VERSION_HERRAMIENTA,
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            **metadatos,
            "crs": "EPSG:4326",
            "notice": AVISO,
        },
        "features": features_salida,
    }
    reporte = {"barrios": len(features_salida), "superposiciones_mayores_1pct": sup,
               "revision_pendiente": pendientes, **limpieza}
    return coleccion, reporte


def exportar(georef_path, names_path, salida, reporte_path=None) -> dict:
    """names_path puede ser None: en ese caso se usan las properties del GeoJSON georreferenciado."""
    with open(georef_path, encoding="utf-8") as f:
        datos = json.load(f)
    nombres = leer_nombres(names_path) if names_path else None
    rmse = None
    georef_report = Path(georef_path).with_name("georef_report.json")
    if georef_report.exists():
        with open(georef_report, encoding="utf-8") as f:
            rmse = json.load(f).get("rmse_m")
    metadatos = {"georef_rmse_m": rmse}
    coleccion, reporte = construir_coleccion(datos["features"], nombres, metadatos)
    salida = Path(salida)
    salida.parent.mkdir(parents=True, exist_ok=True)
    with open(salida, "w", encoding="utf-8") as f:
        json.dump(coleccion, f, ensure_ascii=False, separators=(",", ":"))
    reporte = {"salida": str(salida), **reporte,
               "generado_utc": coleccion["metadata"]["generated_at"]}
    if reporte_path:
        with open(reporte_path, "w", encoding="utf-8") as f:
            json.dump(reporte, f, ensure_ascii=False, indent=2)
    return reporte


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Exporta la capa pública de barrios.")
    ap.add_argument("--georef", default=str(INTERIM / "barrios_georef.geojson"))
    ap.add_argument("--names", default=None,
                    help="names.csv opcional; si se omite, se usan las properties del GeoJSON.")
    ap.add_argument("--out", required=True,
                    help="Ruta de salida explícita (no hay valor por defecto).")
    ap.add_argument("--report", default=str(INTERIM / "export_report.json"))
    args = ap.parse_args(argv)
    reporte = exportar(args.georef, args.names, args.out, args.report)
    print(f"Exportados {reporte['barrios']} barrios a {reporte['salida']}")
    print(f"Superposiciones > 1 %: {len(reporte['superposiciones_mayores_1pct'])}")
    print(f"Pendientes de revisión (dudoso): {len(reporte['revision_pendiente'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
