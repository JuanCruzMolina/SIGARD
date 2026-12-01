# -*- coding: utf-8 -*-
"""Georreferenciación de los segmentos (píxeles -> lon/lat WGS84).

Lee tools/barrios/control_points.json (lista de {name, px:[x,y], lonlat:[lon,lat]}),
proyecta lon/lat a UTM (EPSG:32719, zona 19S, por defecto; configurable con --epsg, ya que
La Rioja está a unos -66,85° de longitud), ajusta una transformación afín (orden 1)
o polinómica de segundo orden (orden 2) por mínimos cuadrados e informa el RMSE
en metros y el residuo por punto. Después transforma el GeoJSON de entrada
(segments_px.geojson o barrios_px.geojson) a EPSG:4326 conservando properties y
escribe barrios_georef.geojson y georef_report.json.

El RMSE se calcula sobre los mismos puntos que el ajuste (no hay puntos de control independientes).

Uso:
  python -B tools/barrios/georef.py [--puntos ...] [--input ...] [--order 1|2] [--epsg 32719]
"""
from __future__ import annotations

import argparse
import functools
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import mapping, shape

from segment import RAIZ, VERSION_HERRAMIENTA

PUNTOS_DEFECTO = Path(__file__).resolve().parent / "control_points.json"
SALIDA_DEFECTO = RAIZ / "data" / "interim" / "barrios"
EPSG_UTM_DEFECTO = 32719  # UTM 19S
CRS_GEO = "EPSG:4326"
MIN_PUNTOS = {1: 6, 2: 10}
UMBRAL_RMSE_M = 60.0


def cargar_puntos(ruta) -> list:
    """Carga puntos de control y rechaza los de ejemplo (ficticios)."""
    with open(ruta, encoding="utf-8") as f:
        puntos = json.load(f)
    if not isinstance(puntos, list):
        raise ValueError("control_points.json debe ser una lista de puntos.")
    if any(p.get("ejemplo") is True for p in puntos):
        raise ValueError(
            "control_points.json contiene puntos de ejemplo (ficticios). "
            "Reemplazarlos por puntos reales de OpenStreetMap antes de georreferenciar.")
    return puntos


def _base(px: np.ndarray, orden: int, ref: dict) -> np.ndarray:
    """Matriz de diseño con coordenadas normalizadas (mejor condición numérica)."""
    x = (px[:, 0] - ref["cx"]) / ref["s"]
    y = (px[:, 1] - ref["cy"]) / ref["s"]
    columnas = [np.ones_like(x), x, y]
    if orden == 2:
        columnas += [x * x, x * y, y * y]
    return np.column_stack(columnas)


def ajustar(puntos: list, orden: int = 1, epsg: int = EPSG_UTM_DEFECTO) -> dict:
    """Ajusta px -> UTM (EPSG:epsg) por mínimos cuadrados. Devuelve el modelo y los residuos."""
    if orden not in MIN_PUNTOS:
        raise ValueError("El orden debe ser 1 (afín) o 2 (polinómico).")
    if len(puntos) < MIN_PUNTOS[orden]:
        raise ValueError(f"Se requieren al menos {MIN_PUNTOS[orden]} puntos para orden {orden}; "
                         f"hay {len(puntos)}.")
    px = np.array([p["px"] for p in puntos], dtype=float)
    lonlat = np.array([p["lonlat"] for p in puntos], dtype=float)
    este, norte = Transformer.from_crs(CRS_GEO, f"EPSG:{epsg}", always_xy=True).transform(
        lonlat[:, 0], lonlat[:, 1])

    ref = {"cx": float(px[:, 0].mean()), "cy": float(px[:, 1].mean())}
    ref["s"] = float(max(px.std(), 1.0))
    A = _base(px, orden, ref)
    coef_e, *_ = np.linalg.lstsq(A, este, rcond=None)
    coef_n, *_ = np.linalg.lstsq(A, norte, rcond=None)
    error_e = A @ coef_e - este
    error_n = A @ coef_n - norte
    residuos = np.sqrt(error_e ** 2 + error_n ** 2)
    rmse = float(np.sqrt(np.mean(residuos ** 2)))
    return {
        "orden": orden,
        "epsg": epsg,
        "ref": ref,
        "coef_e": coef_e.tolist(),
        "coef_n": coef_n.tolist(),
        "rmse_m": round(rmse, 3),
        "residuos": [{"name": p.get("name", f"punto {i + 1}"), "error_m": round(float(r), 3)}
                     for i, (p, r) in enumerate(zip(puntos, residuos))],
        "n_puntos": len(puntos),
    }


@functools.lru_cache(maxsize=None)
def _transformador_inverso(epsg: int) -> Transformer:
    return Transformer.from_crs(f"EPSG:{epsg}", CRS_GEO, always_xy=True)


def _a_lonlat(modelo: dict, coords: np.ndarray) -> np.ndarray:
    A = _base(coords, modelo["orden"], modelo["ref"])
    este = A @ np.array(modelo["coef_e"])
    norte = A @ np.array(modelo["coef_n"])
    lon, lat = _transformador_inverso(modelo["epsg"]).transform(este, norte)
    return np.column_stack([lon, lat])


def transformar_geometria(modelo: dict, geom):
    """Aplica el modelo a una geometría shapely en píxeles."""
    return shapely.transform(geom, lambda c: _a_lonlat(modelo, np.asarray(c, dtype=float)))


def georreferenciar(puntos_path, segmentos_path, salida: Path, orden: int = 1,
                    epsg: int = EPSG_UTM_DEFECTO) -> dict:
    puntos = cargar_puntos(puntos_path)
    modelo = ajustar(puntos, orden, epsg)
    with open(segmentos_path, encoding="utf-8") as f:
        datos = json.load(f)
    features = []
    for ft in datos["features"]:
        geom = shape(ft["geometry"])
        geo = transformar_geometria(modelo, geom)
        features.append({
            "type": "Feature",
            "properties": ft["properties"],
            "geometry": mapping(geo),
        })
    metadatos = {
        **datos.get("metadata", {}),
        "crs": CRS_GEO,
        "georef_orden": orden,
        "georef_rmse_m": modelo["rmse_m"],
    }
    salida.mkdir(parents=True, exist_ok=True)
    with open(salida / "barrios_georef.geojson", "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "metadata": metadatos, "features": features},
                  f, ensure_ascii=False)
    reporte = {
        "herramienta": "tools/barrios/georef.py",
        "version_herramienta": VERSION_HERRAMIENTA,
        "generado_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "crs_origen": CRS_GEO,
        "crs_proyeccion_intermedia": f"EPSG:{epsg}",
        "orden": orden,
        "n_puntos": modelo["n_puntos"],
        "rmse_m": modelo["rmse_m"],
        "umbral_rmse_m": UMBRAL_RMSE_M,
        "cumple_umbral": modelo["rmse_m"] <= UMBRAL_RMSE_M,
        "residuos": modelo["residuos"],
        "modelo": {"ref": modelo["ref"], "coef_e": modelo["coef_e"], "coef_n": modelo["coef_n"]},
    }
    with open(salida / "georef_report.json", "w", encoding="utf-8") as f:
        json.dump(reporte, f, ensure_ascii=False, indent=2)
    return reporte


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Georreferencia los segmentos de barrios.")
    ap.add_argument("--puntos", default=str(PUNTOS_DEFECTO))
    ap.add_argument("--input", "--segmentos", dest="input",
                    default=str(SALIDA_DEFECTO / "segments_px.geojson"),
                    help="GeoJSON en píxeles: segments_px.geojson o barrios_px.geojson (assemble.py).")
    ap.add_argument("--out-dir", default=str(SALIDA_DEFECTO))
    ap.add_argument("--order", type=int, default=1, choices=[1, 2])
    ap.add_argument("--epsg", type=int, default=EPSG_UTM_DEFECTO,
                    help="EPSG de la proyección UTM intermedia (por defecto 32719, UTM 19S).")
    args = ap.parse_args(argv)
    reporte = georreferenciar(args.puntos, args.input, Path(args.out_dir), args.order, args.epsg)
    print(f"Orden {reporte['orden']} con {reporte['n_puntos']} puntos: RMSE {reporte['rmse_m']} m "
          f"(umbral {UMBRAL_RMSE_M} m, cumple={reporte['cumple_umbral']})")
    for r in reporte["residuos"]:
        print(f"  {r['name']}: {r['error_m']} m")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
