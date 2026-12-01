# tools/barrios · digitalización de barrios (Iteración 0)

Herramienta offline que convierte el plano DGEyC 2025 de la Ciudad de La Rioja en polígonos de barrios
para la capa `neighborhoods` del SPEC `docs/specs/admin-situacion-actual.md` (§5).

## Procedencia

- Fuente: `data/raw/barrios/dgeyc_barrios_2025.jpg` (23424×17716 px). Imagen inmutable; no se edita.
- Fuente institucional: Dirección General de Estadísticas y Censo (DGEyC), La Rioja.
- Los límites resultantes son **aproximados y no oficiales**.

## Entorno

Venv propio (`tools/barrios/.venv`, sin versionar) con las dependencias de `requirements.txt`.
Ejecutar siempre con `tools/barrios/.venv/Scripts/python.exe -B`.

## Pasos

1. `segment.py` — segmenta por color y produce `data/interim/barrios/segments_px.geojson`
   (coordenadas en px de la imagen original), `segments_preview.png`, `crops/<seg_id>.png`,
   `names.csv` (plantilla heredada; `assemble.py` no la usa) y `segment_report.json`.
2. `data/interim/barrios/labels.csv` — un rótulo por fila con columnas
   `seg_id,name,label_x_px,label_y_px,review_status,notes` (coordenadas en px originales).
   `review_status`: `ok` | `dudoso` | `excluir` (fila ignorada) | `sin_rotulo` (con `name` cuenta
   como rótulo de ese barrio; sin `name` se ignora). Un segmento puede tener varios rótulos
   (barrios fusionados) y un barrio puede tener varios segmentos (barrio partido).
3. `assemble.py` — genera `barrios_px.geojson` (properties `name`, `code`, `review_status`,
   `seg_ids`, `split`) y `assemble_report.json`. Reglas:
   - segmento con 2+ nombres distintos: se divide por Voronoi de los rótulos; cada parte queda
     `dudoso` con `split=true`;
   - mismo nombre (mayúsculas y espacios normalizados) en varios segmentos: se disuelve en un barrio;
   - limpieza: `make_valid`, superposiciones restadas en orden de área descendente e islas menores a
     `--isla-min-px` (por defecto 2000 px²) descartadas si el barrio tiene otra pieza mayor.
   Opciones: `--segments`, `--labels`, `--out-dir`, `--isla-min-px`.
4. `control_points.json` — contiene 8 puntos REALES (plazas, intersecciones y parques, con coordenadas
   de OpenStreetMap; `name`, `px` en píxeles originales, `lonlat`). El mínimo es 6 (orden 1) y 10
   (orden 2); lo recomendado son 10 a 15, pendiente de sumar puntos independientes. Los ejemplos
   ficticios con `"ejemplo": true` sólo se usan en las pruebas, y `georef.py` se niega a usarlos.
5. `georef.py --input <barrios_px.geojson> --order 1|2 [--epsg 32719]` — ajusta afín (≥ 6 puntos) o
   polinómica de orden 2 (≥ 10) a UTM 19S (EPSG:32719, por defecto; La Rioja está a unos -66,85°) y
   escribe `barrios_georef.geojson` (EPSG:4326, conserva las properties) y `georef_report.json` con
   RMSE. El RMSE se mide sobre los mismos puntos del ajuste, sin puntos de control independientes.
   `--input` admite también `segments_px.geojson`
   (alias `--segmentos`). Por defecto usa `segments_px.geojson`; para el flujo de barrios pasar
   `--input data/interim/barrios/barrios_px.geojson`. Sobrescribe `barrios_georef.geojson`.
6. `export.py --out <ruta>` — valida y escribe la capa pública con `metadata`. `--out` es
   obligatorio y no tiene valor por defecto: la salida final (p. ej.
   `frontend/public/data/barrios_la_rioja_2025.geojson`) se indica explícitamente y sólo tras la
   aprobación del responsable por la superposición sobre OSM. Toma `name`, `code` y
   `review_status` de las properties; `--names <names.csv>` es opcional y, si se pasa, une por
   `seg_id` y reemplaza esas properties. Las superposiciones > 1 % se reportan, no bloquean.

Flujo completo: `segment` → `labels.csv` → `assemble` → `control_points` → `georef --input
barrios_px.geojson` → `export --out ...`.

## Pruebas

```
tools/barrios/.venv/Scripts/python.exe -B -m pytest tools/barrios/tests -p no:cacheprovider -q
```

Las pruebas usan planos, puntos y nombres ficticios generados en memoria o en directorios temporales.

## Límites

- Segmentación por color: barrios vecinos de color muy parecido pueden fusionarse, y manzanas de
  un mismo barrio separadas por una avenida ancha pueden quedar partidas.
- Los parámetros de `config.json` se calibraron con pocas corridas sobre el plano real; el recuento
  final es un punto de partida para revisión visual, no un dato validado.
- La georreferenciación depende de los puntos de control. El RMSE (18,99 m) se calcula sobre los 8
  puntos del ajuste, sin puntos independientes: no acredita el error entre ellos.
- Las divisiones de segmentos fusionados por Voronoi son aproximadas (la frontera real no es una
  mediatriz entre rótulos); por eso esas piezas quedan `dudoso` con `split=true`.
- Descartar islas pequeñas reduce el área del barrio; el área descartada queda en
  `assemble_report.json`.
