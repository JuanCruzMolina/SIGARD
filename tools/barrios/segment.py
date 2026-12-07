# -*- coding: utf-8 -*-
"""Segmentación semiautomática de barrios a partir del plano DGEyC 2025.

Pasos principales (ver tools/barrios/README.md):
  1. Carga reducida de la imagen (JPEG con escala DCT + LANCZOS) y paso a CIE Lab.
  2. Máscaras: calle/fondo blanco, marca de agua celeste, exclusiones y tinta
     (texto negro e íconos de color). La tinta se rellena con el entorno.
  3. Núcleos de color homogéneo (manzanas): bordes por ΔE sobre imagen suavizada
     y componentes conexas.
  4. Fusión de núcleos en barrios: mismo color (ΔE) y separados por una calle
     no más ancha que el máximo configurado (adyacencia de Voronoi).
  5. Partición sin huecos ni superposiciones: cada píxel de calle recibe el
     barrio del núcleo más cercano, hasta el ancho máximo de calle.
  6. Vectorización (contornos OpenCV -> shapely), simplificación y filtros.

Todas las coordenadas de salida están en píxeles de la imagen ORIGINAL.
Uso:
  python -B tools/barrios/segment.py [--config ...] [--out data/interim/barrios]
"""
from __future__ import annotations

import argparse
import csv
import gc
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from shapely import affinity
from shapely.geometry import MultiPolygon, Polygon, mapping
from shapely.strtree import STRtree
from shapely.validation import make_valid

Image.MAX_IMAGE_PIXELS = None  # el plano supera el límite de PIL (~415 MP)

VERSION_HERRAMIENTA = "0.1.0"
RAIZ = Path(__file__).resolve().parents[2]
CONFIG_DEFECTO = Path(__file__).resolve().parent / "config.json"
# #00ffff (cian de plaza) en CIE Lab, iluminante D65.
CIAN_LAB = np.array([91.11, -48.09, -14.13], np.float32)


# ---------------------------------------------------------------------------
# Carga y utilidades de color
# ---------------------------------------------------------------------------
def cargar_config(ruta) -> dict:
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)


def cargar_reducida(ruta_imagen, escala: float):
    """Devuelve (rgb uint8 reducido, (W, H) originales, (w, h) reducidos).

    Usa la decodificación reducida de JPEG (draft) y completa con LANCZOS hasta
    el tamaño exacto, para no cargar los ~1,25 GB de la imagen completa.
    """
    with Image.open(ruta_imagen) as im:
        W, H = im.size
        w, h = round(W / escala), round(H / escala)
        im.draft("RGB", (w, h))
        im = im.convert("RGB")
        if im.size != (w, h):
            im = im.resize((w, h), Image.LANCZOS)
        rgb = np.ascontiguousarray(np.asarray(im, dtype=np.uint8))
    return rgb, (W, H), (w, h)


def a_lab(rgb: np.ndarray) -> np.ndarray:
    """RGB uint8 -> Lab float32 (L en 0..100, a y b con signo)."""
    return cv2.cvtColor(rgb.astype(np.float32) / 255.0, cv2.COLOR_RGB2LAB)


def delta_e(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Diferencia de color ΔE76 entre dos arreglos Lab (última dimensión = 3)."""
    out = np.zeros(a.shape[:-1], np.float32)
    for c in range(3):
        d = a[..., c] - b[..., c]
        out += d * d
    return np.sqrt(out, out=out)


def hex_desde_rgb(rgb_medio) -> str:
    r, g, b = (int(round(float(v))) for v in rgb_medio)
    return "#%02x%02x%02x" % (r, g, b)


# ---------------------------------------------------------------------------
# Máscaras
# ---------------------------------------------------------------------------
def reducir_rectangulos(rects, sx: float, sy: float) -> list:
    """Pasa rectángulos (x0, y0, x1, y1) en píxeles originales a la escala reducida."""
    out = []
    for x0, y0, x1, y1 in rects:
        out.append((int(np.floor(x0 / sx)), int(np.floor(y0 / sy)),
                    int(np.ceil(x1 / sx)), int(np.ceil(y1 / sy))))
    return out


def mascara_exclusion(shape, rects_red, margen_red: int) -> np.ndarray:
    """Marca como excluido cada rectángulo y el margen de borde (marco del plano)."""
    h, w = shape
    m = np.zeros(shape, bool)
    for x0, y0, x1, y1 in rects_red:
        m[max(y0, 0):min(y1, h), max(x0, 0):min(x1, w)] = True
    if margen_red > 0:
        m[:margen_red, :] = True
        m[h - margen_red:, :] = True
        m[:, :margen_red] = True
        m[:, w - margen_red:] = True
    return m


def clasificar_colores(lab: np.ndarray, u: dict) -> dict:
    """Clasifica píxeles por color. Devuelve máscaras booleanas."""
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    croma = np.hypot(a, b)
    return {
        "negra": (L <= u["tinta_negra_L_max"]) & (croma <= u["tinta_negra_croma_max"]),
        "cian": delta_e(lab, CIAN_LAB) <= u["plaza_cian_dE"],
        # Colores saturados oscuros o rojos: candidatos a íconos (se filtran por tamaño).
        "color": ((L <= u["tinta_color_L_max"]) & (croma >= u["tinta_color_croma_min"]))
                 | (a >= u["tinta_rojo_a_min"]),
    }


def filtrar_iconos(mascara: np.ndarray, area_max_red: float) -> np.ndarray:
    """Conserva sólo componentes pequeñas: los barrios de color saturado son grandes."""
    n, etiq, stats, _ = cv2.connectedComponentsWithStats(mascara.astype(np.uint8), connectivity=8)
    pequena = np.zeros(n, bool)
    pequena[1:] = stats[1:, cv2.CC_STAT_AREA] <= area_max_red
    return pequena[etiq]


def mascara_tinta(clases: dict, u: dict, area_max_red: float, dilatacion: int) -> np.ndarray:
    """Texto negro, plazas cian e íconos de color pequeños (con margen de antialias)."""
    tinta = clases["negra"] | clases["cian"] | filtrar_iconos(clases["color"], area_max_red)
    if dilatacion > 0:
        tinta = cv2.dilate(tinta.astype(np.uint8), np.ones((3, 3), np.uint8),
                           iterations=dilatacion) > 0
    return tinta


def mascara_fondo(lab: np.ndarray, u: dict):
    """Calle blanca y marca de agua celeste (ambas son fondo, no barrio)."""
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    croma = np.hypot(a, b)
    calle = (L >= u["calle_L_min"]) & (croma <= u["calle_croma_max"])
    marca = ((L >= u["marca_agua_L_min"]) & (b <= u["marca_agua_b_max"])
             & (croma <= u["marca_agua_croma_max"]))
    return calle, marca


def mascara_bordes(lab: np.ndarray, tau: float) -> np.ndarray:
    """Píxeles próximos a un salto de color mayor que tau (ΔE) con un vecino 4-conexo."""
    E = np.zeros(lab.shape[:2], bool)
    dh = delta_e(lab[:, 1:], lab[:, :-1]) > tau
    E[:, :-1] |= dh
    E[:, 1:] |= dh
    dv = delta_e(lab[1:], lab[:-1]) > tau
    E[:-1, :] |= dv
    E[1:, :] |= dv
    return E


# ---------------------------------------------------------------------------
# Segmentación
# ---------------------------------------------------------------------------
def _raiz(padre: np.ndarray, x: int) -> int:
    while padre[x] != x:
        padre[x] = padre[padre[x]]
        x = padre[x]
    return int(x)


def segmentar(rgb: np.ndarray, dims_orig, cfg: dict):
    """Segmenta barrios en una imagen reducida.

    rgb: arreglo uint8 (H, W, 3) ya reducido.
    dims_orig: (W, H) de la imagen original.
    cfg: 'escala', 'exclusiones_px', 'margen_borde_px' y 'umbrales'.
    Devuelve (barrios, estadisticas). Cada barrio: dict con geom (px originales),
    n_bloques, mean_lab, mean_rgb_hex y area_px, ordenados por centroide (y, x).
    """
    u = cfg["umbrales"]
    H, W = rgb.shape[:2]
    sx, sy = dims_orig[0] / W, dims_orig[1] / H
    area_red = sx * sy
    ancho_calle_red = u["calle_ancho_max_px_orig"] / ((sx + sy) / 2.0)
    tiempos = {}
    t0 = time.time()

    excl = mascara_exclusion((H, W), reducir_rectangulos(cfg["exclusiones_px"], sx, sy),
                             int(round(cfg["margen_borde_px"] / sx)))

    # 1-2. Tinta: se detecta en la imagen original reducida y se rellena con el entorno.
    lab = a_lab(rgb)
    clases = clasificar_colores(lab, u)
    tinta = mascara_tinta(clases, u, u["icono_area_max_px_orig"] / area_red,
                          int(u["tinta_dilatacion_px"]))
    del clases, lab
    if tinta.any():
        rgb_lim = cv2.inpaint(rgb, tinta.astype(np.uint8) * 255, 3, cv2.INPAINT_TELEA)
    else:
        rgb_lim = rgb.copy()
    del tinta
    tiempos["tinta_relleno_s"] = round(time.time() - t0, 2)

    lab = a_lab(rgb_lim)
    calle, marca = mascara_fondo(lab, u)
    bloque = ~(calle | marca | excl)
    fondo_px = {"calle": int(calle.sum()), "marca_agua": int((marca & ~calle).sum()),
                "exclusion": int(excl.sum())}
    del calle, marca

    # 3. Núcleos: píxeles de bloque lejos de cualquier salto de color.
    t1 = time.time()
    rgb_suave = cv2.medianBlur(rgb_lim, int(u["suavizado_mediana_px"]))
    E = mascara_bordes(a_lab(rgb_suave), u["borde_dE"])
    del rgb_suave
    nucleo = bloque & ~E
    del E
    n, etiq, stats, _ = cv2.connectedComponentsWithStats(nucleo.astype(np.uint8), connectivity=4)
    area_min_red = u["nucleo_area_min_px_orig"] / area_red
    es_nucleo = np.zeros(n, np.int32)
    keep = stats[1:, cv2.CC_STAT_AREA] >= area_min_red
    K = int(keep.sum())
    if K == 0:
        raise RuntimeError("No se detectaron núcleos de color; revisar umbrales.")
    es_nucleo[1:][keep] = np.arange(1, K + 1, dtype=np.int32)
    core = es_nucleo[etiq]  # id de núcleo por píxel (0 = no núcleo)
    del etiq, nucleo
    core_bool = core > 0

    # Color medio de cada núcleo (Lab y RGB), ponderado por píxeles.
    idx = np.flatnonzero(core)
    lab_nucleo = lab.reshape(-1, 3)[idx]
    rgb_nucleo = rgb_lim.reshape(-1, 3)[idx]
    labels = core.reshape(-1)[idx]
    cnt = np.bincount(labels, minlength=K + 1).astype(np.float64)
    media_lab = np.zeros((K + 1, 3))
    media_rgb = np.zeros((K + 1, 3))
    for c in range(3):
        media_lab[:, c] = np.bincount(labels, weights=lab_nucleo[:, c], minlength=K + 1)
        media_rgb[:, c] = np.bincount(labels, weights=rgb_nucleo[:, c], minlength=K + 1)
    with np.errstate(invalid="ignore", divide="ignore"):
        media_lab /= np.maximum(cnt, 1)[:, None]
        media_rgb /= np.maximum(cnt, 1)[:, None]
    del idx, lab_nucleo, rgb_nucleo, labels, lab
    tiempos["nucleos_s"] = round(time.time() - t1, 2)

    # 4. Vecino más cercano (Voronoi) de cada píxel entre los núcleos.
    t2 = time.time()
    src = np.where(core_bool, 0, 255).astype(np.uint8)  # núcleos = ceros = semillas
    dist, etiq_vor = cv2.distanceTransformWithLabels(src, cv2.DIST_L2, 5,
                                                     labelType=cv2.DIST_LABEL_PIXEL)
    del src
    mapa = np.zeros(int(etiq_vor.max()) + 1, np.int32)
    mapa[etiq_vor[core_bool]] = core[core_bool]
    cerca = mapa[etiq_vor]
    del etiq_vor, mapa

    # Pares de núcleos vecinos a través de una calle no más ancha que el máximo.
    mitad = ancho_calle_red / 2.0 + 1.0
    pares = []
    for a1, b1, da, db in ((cerca[:, :-1], cerca[:, 1:], dist[:, :-1], dist[:, 1:]),
                           (cerca[:-1], cerca[1:], dist[:-1], dist[1:])):
        m = (a1 != b1) & (np.maximum(da, db) <= mitad)
        pares.append(a1[m].astype(np.int64) * (K + 1) + b1[m].astype(np.int64))
    codigos = np.unique(np.concatenate(pares)) if pares else np.array([], np.int64)
    del pares

    # 5. Fusión por color: union-find sobre pares con ΔE bajo.
    padre = np.arange(K + 1)
    fusiones = 0
    for codigo in codigos:
        i, j = divmod(int(codigo), K + 1)
        if i == 0 or j == 0:
            continue
        if float(np.sqrt(np.sum((media_lab[i] - media_lab[j]) ** 2))) < u["fusion_dE"]:
            ri, rj = _raiz(padre, i), _raiz(padre, j)
            if ri != rj:
                padre[rj] = ri
                fusiones += 1
    raices = np.array([_raiz(padre, k) for k in range(1, K + 1)])
    unicos, inv = np.unique(raices, return_inverse=True)
    M = len(unicos)
    barrio_de_nucleo = np.zeros(K + 1, np.int32)
    barrio_de_nucleo[1:] = inv + 1

    # 6. Partición: píxeles de calle y resto -> barrio del núcleo más cercano.
    barrio_px = barrio_de_nucleo[cerca]
    barrio_px[dist > ancho_calle_red] = 0
    barrio_px[excl] = 0
    del cerca, dist
    tiempos["fusion_particion_s"] = round(time.time() - t2, 2)

    # 7. Vectorización por barrio (contornos con huecos -> shapely).
    t3 = time.time()
    flat = barrio_px.reshape(-1)
    conteos = np.bincount(flat, minlength=M + 1)
    inicio = np.cumsum(conteos) - conteos
    orden = np.argsort(flat, kind="stable")
    del flat
    salida = []
    for m in range(1, M + 1):
        if conteos[m] == 0:
            continue
        ids = orden[inicio[m]:inicio[m] + conteos[m]]
        y, x = np.divmod(ids, W)
        geom = contornos_a_geometria(x, y)
        if geom is None:
            continue
        geom = affinity.affine_transform(geom.buffer(0.5), [sx, 0, 0, sy, 0.5 * sx, 0.5 * sy])
        geom = geom.simplify(u["simplificacion_px_orig"], preserve_topology=True)
        geom = filtrar_huecos(make_valid(geom), u["hueco_area_min_px_orig"])
        if geom is None:
            continue
        mascara_nucleos = barrio_de_nucleo[1:] == m
        pesos = cnt[1:][mascara_nucleos]
        nb = int(mascara_nucleos.sum())
        lab_med = (media_lab[1:][mascara_nucleos] * pesos[:, None]).sum(0) / pesos.sum()
        rgb_med = (media_rgb[1:][mascara_nucleos] * pesos[:, None]).sum(0) / pesos.sum()
        salida.append({
            "geom": geom,
            "n_bloques": nb,
            "mean_lab": [round(float(v), 2) for v in lab_med],
            "mean_rgb_hex": hex_desde_rgb(rgb_med),
            "area_px": round(geom.area, 1),
        })
    del orden, barrio_px
    gc.collect()
    tiempos["vectorizacion_s"] = round(time.time() - t3, 2)

    # Sin superposiciones: cada barrio se recorta con los ya procesados (orden de salida).
    salida = quitar_superposiciones(salida)
    salida, descartados_area, descartados_forma = filtrar_barrios(
        salida, u["barrio_area_min_px_orig"], u["compacidad_min"])

    # Orden estable: centroide y, luego x (seg_id se asigna después).
    for b in salida:
        c = b["geom"].centroid
        b["centroid_px"] = [round(c.x, 1), round(c.y, 1)]
    salida.sort(key=lambda b: (b["centroid_px"][1], b["centroid_px"][0]))
    for i, b in enumerate(salida, start=1):
        b["seg_id"] = i
        b["bbox_px"] = [round(v, 1) for v in b["geom"].bounds]

    estadisticas = {
        "dimensiones_original": list(dims_orig),
        "dimensiones_reducida": [W, H],
        "pixeles_por_fondo": fondo_px,
        "nucleos_brutos": int(n - 1),
        "nucleos_validos": K,
        "pares_adyacentes": int(len(codigos)),
        "fusiones": fusiones,
        "barrios_brutos": int(M),
        "descartados_por_area": descartados_area,
        "descartados_por_forma": descartados_forma,
        "superposicion_pct": calcular_superposicion(salida),
        "tiempos_s": {**tiempos, "total": round(time.time() - t0, 2)},
    }
    return salida, estadisticas


def contornos_a_geometria(x: np.ndarray, y: np.ndarray):
    """Polígono (con huecos) en coordenadas reducidas (centros de píxel) a partir de píxeles."""
    x0, y0 = int(x.min()), int(y.min())
    hh, ww = int(y.max()) - y0 + 3, int(x.max()) - x0 + 3
    mascara = np.zeros((hh, ww), np.uint8)
    mascara[y - y0 + 1, x - x0 + 1] = 1
    contornos, jerarquia = cv2.findContours(mascara, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if jerarquia is None:
        return None
    jerarquia = jerarquia[0]

    def anillo(c):
        pts = c[:, 0, :].astype(np.float64)
        pts[:, 0] += x0 - 1
        pts[:, 1] += y0 - 1
        return pts

    poligonos = []
    for i, c in enumerate(contornos):
        if jerarquia[i][3] != -1 or len(c) < 3:
            continue
        huecos = [anillo(contornos[j]) for j in range(len(contornos))
                  if jerarquia[j][3] == i and len(contornos[j]) >= 3]
        poligonos.append(Polygon(anillo(c), holes=huecos))
    if not poligonos:
        return None
    return make_valid(MultiPolygon(poligonos) if len(poligonos) > 1 else poligonos[0])


def filtrar_huecos(geom, area_min: float):
    """Elimina huecos pequeños (no son calles reales) y devuelve la geometría válida."""
    if geom is None or geom.is_empty:
        return None
    partes = geom.geoms if hasattr(geom, "geoms") else [geom]
    salida = []
    for p in partes:
        if not isinstance(p, Polygon) or p.is_empty:
            continue
        huecos = [r for r in p.interiors if Polygon(r).area >= area_min]
        salida.append(Polygon(p.exterior, huecos))
    if not salida:
        return None
    return make_valid(MultiPolygon(salida) if len(salida) > 1 else salida[0])


def compacidad(geom) -> float:
    """4*pi*area / perimetro^2: 1 para un círculo, cercano a 0 para tiras finas."""
    p = geom.length
    return 0.0 if p <= 0 else 4.0 * np.pi * geom.area / (p * p)


def quitar_superposiciones(barrios: list) -> list:
    """Quita de cada geometría la parte ya ocupada por barrios anteriores de la lista.

    La simplificación por polígono mueve bordes compartidos unos píxeles; este recorte
    deja la partición sin superposiciones (los huecos quedan del orden del simplificado).
    """
    geoms = [b["geom"] for b in barrios]
    arbol = STRtree(geoms)
    for i, b in enumerate(barrios):
        g = geoms[i]
        for j in arbol.query(g):
            if j < i:
                g = g.difference(barrios[j]["geom"])
        b["geom"] = make_valid(g)
    return barrios


def filtrar_barrios(barrios: list, area_min: float, compacidad_min: float):
    """Descarta barrios chicos o en tira. Devuelve (lista, descartados_por_area, descartados_por_forma)."""
    conservados, por_area, por_forma = [], 0, 0
    for b in barrios:
        g = _solo_poligonos(b["geom"])
        if g is None or g.area < area_min:
            por_area += 1
            continue
        if compacidad(g) < compacidad_min:
            # Tiras finas (bordes de marca de agua, trazos de calle): no son barrios.
            por_forma += 1
            continue
        b["geom"] = g
        b["area_px"] = round(g.area, 1)
        conservados.append(b)
    return conservados, por_area, por_forma


def _solo_poligonos(geom):
    """Conserva sólo las partes poligonales de una geometría válida."""
    partes = geom.geoms if hasattr(geom, "geoms") else [geom]
    poligonos = [p for p in partes if isinstance(p, Polygon) and not p.is_empty]
    if not poligonos:
        return None
    return MultiPolygon(poligonos) if len(poligonos) > 1 else poligonos[0]


def calcular_superposicion(barrios: list) -> float:
    """Mayor intersección entre dos barrios, en % del área del menor."""
    geoms = [b["geom"] for b in barrios]
    if len(geoms) < 2:
        return 0.0
    arbol = STRtree(geoms)
    peor = 0.0
    for i, g in enumerate(geoms):
        for j in arbol.query(g):
            if j <= i:
                continue
            inter = g.intersection(geoms[j]).area
            if inter > 0:
                peor = max(peor, 100.0 * inter / min(g.area, geoms[j].area))
    return round(peor, 4)


# ---------------------------------------------------------------------------
# Salidas
# ---------------------------------------------------------------------------
def _coords(geom):
    partes = geom.geoms if hasattr(geom, "geoms") else [geom]
    for p in partes:
        yield list(p.exterior.coords), [list(r.coords) for r in p.interiors]


def escribir_geojson(barrios: list, ruta: Path, metadatos: dict) -> None:
    features = []
    for b in barrios:
        features.append({
            "type": "Feature",
            "properties": {
                "seg_id": b["seg_id"],
                "area_px": b["area_px"],
                "mean_lab": b["mean_lab"],
                "mean_rgb_hex": b["mean_rgb_hex"],
                "n_blocks": b["n_bloques"],
                "bbox_px": b["bbox_px"],
                "centroid_px": b["centroid_px"],
            },
            "geometry": mapping(b["geom"]),
        })
    with open(ruta, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "metadata": metadatos, "features": features},
                  f, ensure_ascii=False)


def escribir_preview(barrios: list, dims_orig, ruta: Path, ancho: int) -> None:
    """Vista reducida: contornos negros y seg_id sobre fondo blanco."""
    W, H = dims_orig
    esc = ancho / W
    img = np.full((int(round(H * esc)), ancho, 3), 255, np.uint8)
    for b in barrios:
        for ext, huecos in _coords(b["geom"]):
            for anillo in [ext] + huecos:
                pts = np.round(np.array(anillo) * esc).astype(np.int32)
                cv2.polylines(img, [pts], True, (0, 0, 0), 1, cv2.LINE_AA)
        p = b["geom"].representative_point()
        cv2.putText(img, str(b["seg_id"]), (int(p.x * esc) - 6, int(p.y * esc) + 3),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.28, (0, 0, 0), 1, cv2.LINE_AA)
    cv2.imwrite(str(ruta), img)


def escribir_crops(barrios: list, ruta_imagen, carpeta: Path, lado_max: int, margen: int) -> None:
    """Recortes de la imagen ORIGINAL con el contorno del barrio para leer el rótulo."""
    carpeta.mkdir(parents=True, exist_ok=True)
    with Image.open(ruta_imagen) as im:
        im.load()  # decodifica la imagen completa una sola vez
        W, H = im.size
        for b in barrios:
            x0, y0, x1, y1 = b["geom"].bounds
            caja = (max(int(x0) - margen, 0), max(int(y0) - margen, 0),
                    min(int(x1) + margen, W), min(int(y1) + margen, H))
            recorte = np.ascontiguousarray(np.asarray(im.crop(caja).convert("RGB"))[:, :, ::-1])
            escala = min(1.0, lado_max / max(recorte.shape[:2]))
            if escala < 1.0:
                recorte = cv2.resize(recorte, None, fx=escala, fy=escala, interpolation=cv2.INTER_AREA)
            for ext, _ in _coords(b["geom"]):
                pts = (np.array(ext) - [caja[0], caja[1]]) * escala
                cv2.polylines(recorte, [np.round(pts).astype(np.int32)], True, (255, 0, 255), 2)
            cv2.imwrite(str(carpeta / f"{b['seg_id']}.png"), recorte)


def escribir_plantilla_nombres(barrios: list, ruta: Path) -> None:
    """Crea names.csv vacío (una fila por segmento) sólo si todavía no existe."""
    if ruta.exists():
        return
    with open(ruta, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["seg_id", "name", "code", "review_status", "notes"])
        for b in barrios:
            w.writerow([b["seg_id"], "", "", "dudoso", ""])


def resumen_areas(barrios: list) -> dict:
    areas = np.array([b["area_px"] for b in barrios], float)
    if areas.size == 0:
        return {}
    return {
        "min": round(float(areas.min()), 1),
        "p10": round(float(np.percentile(areas, 10)), 1),
        "mediana": round(float(np.median(areas)), 1),
        "p90": round(float(np.percentile(areas, 90)), 1),
        "max": round(float(areas.max()), 1),
        "total": round(float(areas.sum()), 1),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Segmenta barrios del plano DGEyC 2025.")
    ap.add_argument("--config", default=str(CONFIG_DEFECTO))
    ap.add_argument("--out", default=str(RAIZ / "data" / "interim" / "barrios"))
    ap.add_argument("--imagen", default=None, help="Ruta de la imagen (por defecto, la del config)")
    ap.add_argument("--escala", type=float, default=None, help="Sobrescribe el factor del config")
    ap.add_argument("--sin-crops", action="store_true", help="No generar recortes (iteración rápida)")
    args = ap.parse_args(argv)

    cfg = cargar_config(args.config)
    if args.escala:
        cfg["escala"] = args.escala
    imagen = Path(args.imagen) if args.imagen else RAIZ / cfg["imagen"]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    t_total = time.time()
    rgb, dims, dims_red = cargar_reducida(imagen, cfg["escala"])
    print(f"Imagen {dims} reducida a {dims_red} (escala 1/{cfg['escala']:g})")
    barrios, est = segmentar(rgb, dims, cfg)
    del rgb
    gc.collect()
    print(f"Segmentos: {len(barrios)} | áreas: {resumen_areas(barrios)}")

    metadatos = {
        "herramienta": "tools/barrios/segment.py",
        "version_herramienta": VERSION_HERRAMIENTA,
        "imagen": imagen.name,
        "escala_reduccion": cfg["escala"],
        "generado_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "unidades": "px de la imagen original",
    }
    escribir_geojson(barrios, out / "segments_px.geojson", metadatos)
    escribir_preview(barrios, dims, out / "segments_preview.png", int(cfg["preview_ancho_px"]))
    escribir_plantilla_nombres(barrios, out / "names.csv")
    if not args.sin_crops:
        t = time.time()
        escribir_crops(barrios, imagen, out / "crops", int(cfg["crop_lado_max_px"]),
                       int(cfg["crop_margen_px"]))
        est["tiempos_s"]["crops"] = round(time.time() - t, 2)

    partes = [
        {"seg_id": b["seg_id"], "n_partes": len(list(_coords(b["geom"]))), "n_bloques": b["n_bloques"]}
        for b in barrios if len(list(_coords(b["geom"]))) > 1 or b["n_bloques"] >= 25
    ]
    reporte = {
        **metadatos,
        "umbrales": cfg["umbrales"],
        "exclusiones_px": cfg["exclusiones_px"],
        "margen_borde_px": cfg["margen_borde_px"],
        "conteos": {"segmentos": len(barrios), "descartados_por_area": est["descartados_por_area"],
                    "descartados_por_forma": est["descartados_por_forma"]},
        "estadisticas": est,
        "areas_px": resumen_areas(barrios),
        "barrios_con_muchas_partes": partes,
        "tiempo_total_s": round(time.time() - t_total, 2),
    }
    with open(out / "segment_report.json", "w", encoding="utf-8") as f:
        json.dump(reporte, f, ensure_ascii=False, indent=2)
    print(f"Salidas en {out}")
    print(json.dumps(est["tiempos_s"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
