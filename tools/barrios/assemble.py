# -*- coding: utf-8 -*-
"""Ensambla barrios a partir de segmentos por color y rótulos revisados (píxeles originales).

Entradas (por defecto en data/interim/barrios/):
  segments_px.geojson  (de segment.py; properties seg_id)
  labels.csv           (seg_id,name,label_x_px,label_y_px,review_status,notes)
Salida:
  barrios_px.geojson   (properties: name, code, review_status, seg_ids, split)
  assemble_report.json

Reglas:
  - excluir: la fila se ignora; un segmento sin otras filas válidas se descarta.
  - sin_rotulo sin name: la fila se ignora; con name cuenta como rótulo de ese barrio (dudoso).
  - Segmento con 2+ nombres distintos: se divide por Voronoi de los puntos de rótulo. Cada
    parte queda dudosa y split=true (el límite de la división es aproximado).
  - Mismo nombre (normalizado) en varios segmentos: se disuelve en un único barrio.
  - Limpieza: make_valid; superposiciones restadas en orden de área descendente (el barrio
    mayor conserva la superposición); islas menores a --isla-min-px descartadas si el barrio
    tiene otra pieza mayor.

Uso:
  python -B tools/barrios/assemble.py [--segments ...] [--labels ...] [--out-dir ...] [--isla-min-px N]
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from shapely.geometry import MultiPoint, MultiPolygon, Point, box, mapping, shape
from shapely.ops import unary_union, voronoi_diagram
from shapely.strtree import STRtree
from shapely.validation import make_valid

from segment import RAIZ, VERSION_HERRAMIENTA, _solo_poligonos, quitar_superposiciones

INTERIM = RAIZ / "data" / "interim" / "barrios"
COLUMNAS = ["seg_id", "name", "label_x_px", "label_y_px", "review_status", "notes"]
ESTADOS = {"ok", "dudoso", "excluir", "sin_rotulo"}
ISLA_AREA_MIN_PX_DEFECTO = 2000.0
AREA_EPS = 1e-6
AVISO = ("Borrador en píxeles de la imagen original (no georreferenciado). "
         "Límites aproximados; no oficiales.")


# ---------------------------------------------------------------------------
# Lectura y normalización
# ---------------------------------------------------------------------------
def normalizar_nombre(nombre: str) -> str:
    """Clave de agrupación: mayúsculas y espacios simples."""
    return " ".join(nombre.split()).upper()


def slug(nombre: str) -> str:
    """Slug ASCII en minúsculas con guiones: «Ñu Ñandú» -> «nu-nandu»."""
    ascii_ = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", ascii_.lower()).strip("-") or "barrio"


def _punto(fila: dict, linea: int):
    x = (fila["label_x_px"] or "").strip()
    y = (fila["label_y_px"] or "").strip()
    if not x and not y:
        return None
    try:
        return (float(x), float(y))
    except ValueError:
        raise ValueError(f"labels.csv línea {linea}: label_x_px/label_y_px inválidos.") from None


def leer_etiquetas(ruta) -> list:
    """Lee labels.csv y devuelve una lista de filas normalizadas."""
    with open(ruta, encoding="utf-8", newline="") as f:
        lector = csv.DictReader(f)
        if lector.fieldnames is None or set(COLUMNAS) - set(lector.fieldnames):
            raise ValueError(f"labels.csv debe tener las columnas {', '.join(COLUMNAS)}.")
        filas = []
        for linea, fila in enumerate(lector, start=2):
            try:
                sid = int(fila["seg_id"])
            except ValueError:
                raise ValueError(f"labels.csv línea {linea}: seg_id no es entero.") from None
            estado = (fila["review_status"] or "").strip()
            if estado not in ESTADOS:
                raise ValueError(f"labels.csv línea {linea}: review_status «{estado}» no válido.")
            filas.append({
                "seg_id": sid,
                "name": " ".join((fila["name"] or "").split()),
                "xy": _punto(fila, linea),
                "review_status": estado,
                "linea": linea,
            })
    return filas


def clasificar_filas(filas: list):
    """Separa rótulos válidos de filas ignoradas. Devuelve (validas, ignoradas)."""
    validas = []
    ignoradas = {"excluir": 0, "sin_rotulo_sin_nombre": 0}
    for f in filas:
        if f["review_status"] == "excluir":
            ignoradas["excluir"] += 1
        elif not f["name"]:
            if f["review_status"] != "sin_rotulo":
                raise ValueError(f"labels.csv línea {f['linea']}: {f['review_status']} requiere name.")
            ignoradas["sin_rotulo_sin_nombre"] += 1
        else:
            validas.append(f)
    return validas, ignoradas


# ---------------------------------------------------------------------------
# División y piezas por segmento
# ---------------------------------------------------------------------------
def dividir_por_voronoi(geom, sitios: list) -> dict:
    """Parte geom en celdas de Voronoi de los rótulos. sitios: [((x, y), clave)].

    Devuelve {clave: geometría} recortada a geom. Rótulos de la misma clave se agrupan.
    """
    mapa = {}
    for xy, clave in sitios:
        if mapa.setdefault(xy, clave) != clave:
            raise ValueError(f"dos rótulos de nombres distintos en el mismo punto {xy}.")
    minx, miny, maxx, maxy = geom.bounds
    margen = max(maxx - minx, maxy - miny) + 1.0
    envolvente = box(minx - margen, miny - margen, maxx + margen, maxy + margen)
    celdas = list(voronoi_diagram(MultiPoint(list(mapa)), envelope=envolvente).geoms)
    celdas_por_clave = {}
    for xy, clave in mapa.items():
        pto = Point(xy)
        celda = next((c for c in celdas if c.covers(pto)), None)
        if celda is None:
            raise ValueError(f"no se pudo asignar la celda de Voronoi para el punto {xy}.")
        celdas_por_clave.setdefault(clave, []).append(celda)
    partes = {}
    for clave, lista in celdas_por_clave.items():
        recorte = _solo_poligonos(make_valid(geom.intersection(unary_union(lista))))
        if recorte is not None:
            partes[clave] = recorte
    return partes


def piezas_de_segmento(sid: int, geom, validas: list):
    """Piezas de un segmento. Devuelve (piezas, dividido)."""
    nombres = {}
    for f in validas:
        nombres.setdefault(normalizar_nombre(f["name"]), f["name"])
    if len(nombres) == 1:
        clave, nombre = next(iter(nombres.items()))
        estado = "ok" if all(f["review_status"] == "ok" for f in validas) else "dudoso"
        return [{"key": clave, "name": nombre, "geom": geom, "review_status": estado,
                 "split": False, "seg_id": sid}], False
    sin_xy = [f for f in validas if f["xy"] is None]
    if sin_xy:
        raise ValueError(f"segmento {sid}: los rótulos de nombres distintos requieren "
                         f"label_x_px/label_y_px (línea {sin_xy[0]['linea']}).")
    sitios = [(f["xy"], normalizar_nombre(f["name"])) for f in validas]
    partes = dividir_por_voronoi(geom, sitios)
    piezas = [{"key": clave, "name": nombres[clave], "geom": g, "review_status": "dudoso",
               "split": True, "seg_id": sid} for clave, g in partes.items()]
    return piezas, True


# ---------------------------------------------------------------------------
# Limpieza
# ---------------------------------------------------------------------------
def quitar_islas(geom, area_min: float):
    """Descarta partes menores a area_min salvo la mayor. Devuelve (geom, n, area_descartada)."""
    if geom.geom_type != "MultiPolygon":
        return geom, 0, 0.0
    partes = sorted(geom.geoms, key=lambda p: -p.area)
    descartadas = [p for p in partes[1:] if p.area < area_min]
    if not descartadas:
        return geom, 0, 0.0
    conservadas = [partes[0]] + [p for p in partes[1:] if p.area >= area_min]
    nuevo = _solo_poligonos(MultiPolygon(conservadas))
    return nuevo, len(descartadas), sum(p.area for p in descartadas)


def asignar_codigos(barrios: list) -> list:
    """Codes slug únicos; colisiones reciben sufijo -2, -3, ... Devuelve los codes con sufijo."""
    usados = set()
    con_sufijo = []
    for b in sorted(barrios, key=lambda b: b["key"]):
        base = slug(b["name"])
        code, n = base, 2
        while code in usados:
            code = f"{base}-{n}"
            n += 1
        if code != base:
            con_sufijo.append(code)
        usados.add(code)
        b["code"] = code
    return con_sufijo


# ---------------------------------------------------------------------------
# Ensamblado
# ---------------------------------------------------------------------------
def ensamblar(features: list, filas: list, isla_area_min: float = ISLA_AREA_MIN_PX_DEFECTO):
    """Devuelve (features_salida, reporte). features: segments_px.geojson; filas: leer_etiquetas()."""
    segs = {}
    for ft in features:
        sid = int(ft["properties"]["seg_id"])
        if sid in segs:
            raise ValueError(f"seg_id {sid} duplicado en segments_px.geojson.")
        segs[sid] = make_valid(shape(ft["geometry"]))

    por_seg = {}
    for f in filas:
        if f["seg_id"] not in segs:
            raise ValueError(f"labels.csv línea {f['linea']}: seg_id {f['seg_id']} "
                             "no existe en segments_px.geojson.")
        por_seg.setdefault(f["seg_id"], []).append(f)

    ignoradas = {"excluir": 0, "sin_rotulo_sin_nombre": 0}
    piezas, divididos = [], []
    sin_nombre, sin_etiqueta, fuera = 0, 0, 0
    variantes = {}
    for sid in sorted(segs):
        if sid not in por_seg:
            sin_etiqueta += 1
            continue
        validas, ign = clasificar_filas(por_seg[sid])
        for k, n in ign.items():
            ignoradas[k] += n
        if not validas:
            sin_nombre += 1
            continue
        for f in validas:
            variantes.setdefault(normalizar_nombre(f["name"]), set()).add(f["name"])
            if f["xy"] is not None and not segs[sid].covers(Point(f["xy"])):
                fuera += 1
        ps, dividido = piezas_de_segmento(sid, segs[sid], validas)
        piezas.extend(ps)
        if dividido:
            divididos.append(sid)

    grupos = {}
    for p in piezas:
        grupos.setdefault(p["key"], []).append(p)
    barrios, grupos_vacios = [], 0
    for clave, ps in grupos.items():
        geom = _solo_poligonos(make_valid(unary_union([p["geom"] for p in ps])))
        if geom is None:
            grupos_vacios += 1
            continue
        ps = sorted(ps, key=lambda p: p["seg_id"])
        barrios.append({
            "key": clave,
            "name": ps[0]["name"],
            "geom": geom,
            "review_status": "dudoso" if any(p["review_status"] == "dudoso" for p in ps) else "ok",
            "seg_ids": sorted({p["seg_id"] for p in ps}),
            "split": any(p["split"] for p in ps),
        })

    # Superposiciones: el barrio de mayor área conserva la parte compartida.
    barrios.sort(key=lambda b: -b["geom"].area)
    geoms = [b["geom"] for b in barrios]
    arbol = STRtree(geoms)
    pares, area_sup = 0, 0.0
    for i, g in enumerate(geoms):
        for j in arbol.query(g):
            if j > i:
                inter = g.intersection(geoms[j]).area
                if inter > AREA_EPS:
                    pares += 1
                    area_sup += inter
    quitar_superposiciones(barrios)

    islas_n, islas_area = 0, 0.0
    finales = []
    for b in barrios:
        geom = _solo_poligonos(b["geom"])
        if geom is None:
            grupos_vacios += 1
            continue
        geom, n, area = quitar_islas(geom, isla_area_min)
        islas_n += n
        islas_area += area
        b["geom"] = geom
        finales.append(b)

    codigos_sufijo = asignar_codigos(finales)
    finales.sort(key=lambda b: b["code"])
    features_salida = []
    for b in finales:
        features_salida.append({
            "type": "Feature",
            "properties": {
                "name": b["name"],
                "code": b["code"],
                "review_status": b["review_status"],
                "seg_ids": b["seg_ids"],
                "split": b["split"],
            },
            "geometry": mapping(b["geom"]),
        })

    reporte = {
        "herramienta": "tools/barrios/assemble.py",
        "version_herramienta": VERSION_HERRAMIENTA,
        "generado_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "parametros": {"isla_area_min_px": isla_area_min},
        "segmentos": len(segs),
        "segmentos_divididos": len(divididos),
        "segmentos_divididos_ids": divididos,
        "segmentos_descartados": {"sin_nombre": sin_nombre, "sin_etiqueta": sin_etiqueta},
        "piezas": len(piezas),
        "barrios": len(finales),
        "barrios_con_division": sum(1 for b in finales if b["split"]),
        "barrios_disueltos": sum(1 for b in finales if len(b["seg_ids"]) > 1),
        "barrios_dudosos": sum(1 for b in finales if b["review_status"] == "dudoso"),
        "filas_ignoradas": ignoradas,
        "rotulos_fuera_de_segmento": fuera,
        "nombres_con_variantes": {k: sorted(v) for k, v in variantes.items() if len(v) > 1},
        "codigos_con_sufijo": codigos_sufijo,
        "superposiciones_corregidas": {"pares": pares, "area_px": round(area_sup, 1)},
        "islas_descartadas": {"piezas": islas_n, "area_px": round(islas_area, 1)},
        "grupos_vacios": grupos_vacios,
    }
    return features_salida, reporte


def ensamblar_archivos(segments_path, labels_path, out_dir,
                       isla_area_min: float = ISLA_AREA_MIN_PX_DEFECTO) -> dict:
    with open(segments_path, encoding="utf-8") as f:
        datos = json.load(f)
    filas = leer_etiquetas(labels_path)
    features, reporte = ensamblar(datos["features"], filas, isla_area_min)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    metadatos = {
        "unidades": "px_original",
        "fuente_segmentos": str(segments_path),
        "fuente_etiquetas": str(labels_path),
        "tool_version": VERSION_HERRAMIENTA,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "notice": AVISO,
    }
    with open(out_dir / "barrios_px.geojson", "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "metadata": metadatos, "features": features},
                  f, ensure_ascii=False)
    reporte = {"salida": str(out_dir / "barrios_px.geojson"), **reporte}
    with open(out_dir / "assemble_report.json", "w", encoding="utf-8") as f:
        json.dump(reporte, f, ensure_ascii=False, indent=2)
    return reporte


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Ensambla barrios desde segmentos y rótulos.")
    ap.add_argument("--segments", default=str(INTERIM / "segments_px.geojson"))
    ap.add_argument("--labels", default=str(INTERIM / "labels.csv"))
    ap.add_argument("--out-dir", default=str(INTERIM))
    ap.add_argument("--isla-min-px", type=float, default=ISLA_AREA_MIN_PX_DEFECTO,
                    help="Área mínima (px originales) de una isla que se conserva.")
    args = ap.parse_args(argv)
    r = ensamblar_archivos(args.segments, args.labels, args.out_dir, args.isla_min_px)
    print(f"Barrios: {r['barrios']} (divididos {r['barrios_con_division']}, "
          f"disueltos {r['barrios_disueltos']}, dudosos {r['barrios_dudosos']})")
    print(f"Segmentos divididos: {r['segmentos_divididos']}; descartados: {r['segmentos_descartados']}")
    print(f"Filas ignoradas: {r['filas_ignoradas']}; salida: {r['salida']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
