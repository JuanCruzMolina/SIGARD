"""Imágenes y datos FICTICIOS generados en memoria para las pruebas de tools/barrios."""
import cv2
import numpy as np

COLORES = {
    "amarillo": (250, 240, 120),
    "celeste": (150, 200, 240),
    "verde": (150, 220, 150),
    "lila": (200, 170, 220),
}


def config_prueba(**umbrales) -> dict:
    """Configuración a escala 1:1 con áreas pequeñas, sin exclusiones ni marco."""
    u = {
        "calle_L_min": 97.0, "calle_croma_max": 4.0,
        "marca_agua_L_min": 93.0, "marca_agua_b_max": -2.5, "marca_agua_croma_max": 9.0,
        "tinta_negra_L_max": 35.0, "tinta_negra_croma_max": 20.0,
        "tinta_color_L_max": 45.0, "tinta_color_croma_min": 25.0, "tinta_rojo_a_min": 50.0,
        "icono_area_max_px_orig": 400, "plaza_cian_dE": 18.0, "tinta_dilatacion_px": 2,
        "suavizado_mediana_px": 5, "borde_dE": 6.0, "nucleo_area_min_px_orig": 150,
        "fusion_dE": 5.0, "calle_ancho_max_px_orig": 20, "barrio_area_min_px_orig": 800,
        "hueco_area_min_px_orig": 50, "simplificacion_px_orig": 0.5, "compacidad_min": 0.05,
    }
    u.update(umbrales)
    return {"escala": 1, "exclusiones_px": [], "margen_borde_px": 0, "umbrales": u}


def plano_sintetico(ruido: float = 1.5, seed: int = 7):
    """Plano 600x420 con 4 barrios de colores distintos.

    - amarillo: dos manzanas separadas por una calle de 12 px (un solo barrio).
    - celeste: 2x2 manzanas con calles de 12 px, con texto negro y un ícono rojo encima.
    - verde y lila: una manzana cada uno, en contacto directo (sin calle).
    Se agrega ruido gaussiano leve para simular JPEG.
    Devuelve (rgb, esperados) donde esperados[nombre] es un punto dentro de cada barrio.
    """
    img = np.full((420, 600, 3), 255, np.uint8)
    esperados = {}
    # amarillo: dos manzanas separadas por calle
    img[40:150, 40:250] = COLORES["amarillo"]
    img[40:150, 262:480] = COLORES["amarillo"]
    esperados["amarillo_a"] = (145, 95)
    esperados["amarillo_b"] = (370, 95)
    # celeste: 2x2 manzanas con calles
    for y in (200, 300):
        for x in (40, 220):
            img[y:y + 85, x:x + 160] = COLORES["celeste"]
    cv2.putText(img, "BARRIO", (60, 255), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 0, 0), 2, cv2.LINE_AA)
    cv2.circle(img, (330, 240), 9, (255, 0, 0), -1)
    esperados["celeste"] = (120, 240)
    # verde y lila en contacto directo
    img[200:385, 400:520] = COLORES["verde"]
    img[200:385, 520:580] = COLORES["lila"]
    esperados["verde"] = (460, 290)
    esperados["lila"] = (550, 290)
    rng = np.random.default_rng(seed)
    ruidosa = img.astype(np.float32) + rng.normal(0, ruido, img.shape)
    return np.clip(ruidosa, 0, 255).astype(np.uint8), esperados



def puntos_control_ficticios(n: int = 8, seed: int = 3) -> list:
    """Puntos de control FICTICIOS px -> lon/lat (misma transformación conocida que test_georef)."""
    from pyproj import Transformer

    rng = np.random.default_rng(seed)
    px = rng.uniform(0, 6000, size=(n, 2))
    este = 700000 + 0.5 * px[:, 0] + 0.02 * px[:, 1]
    norte = 6745000 - 0.03 * px[:, 0] + 0.5 * px[:, 1]
    lon, lat = Transformer.from_crs("EPSG:32719", "EPSG:4326", always_xy=True).transform(este, norte)
    return [{"name": f"P{i}", "px": [float(x), float(y)], "lonlat": [float(a), float(b)]}
            for i, ((x, y), a, b) in enumerate(zip(px, lon, lat))]
