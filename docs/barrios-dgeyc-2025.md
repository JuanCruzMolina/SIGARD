# Barrios DGEyC 2025: digitalización aproximada

Estado: **Iteración 0 de Situación actual** (SPEC `docs/specs/admin-situacion-actual.md`, §5).
Implementada en SQLite; la verificación en PostGIS queda pendiente. Los límites son aproximados
y no oficiales. La capa no contiene casos ni datos epidemiológicos.

## 1. Procedencia

| Elemento | Dato |
|---|---|
| Fuente | Plano «Ciudad de La Rioja – Distribución por barrios», Dirección General de Estadísticas y Censo (DGEyC), La Rioja, 2025 |
| Archivo original | JPG de 23424 × 17716 px |
| Copia de trabajo | `data/raw/barrios/dgeyc_barrios_2025.jpg`, inmutable, con `procedencia.json` (SHA-256 y fecha). Fuera de Git |
| Licencia | A confirmar con la DGEyC. La capa cita la fuente en su metadata |

## 2. Resultado

Capa pública: `frontend/public/data/barrios_la_rioja_2025.geojson` (EPSG:4326), con su hash en la
allowlist `frontend/security/public-assets.json`.

| Dato | Valor |
|---|---|
| Polígonos | 296: 247 `ok` y 49 `dudoso` |
| Georreferenciación | Afín de orden 1, de UTM 19S (EPSG:32719, por defecto de `georef.py`) a EPSG:4326 |
| Puntos de control | 8, con coordenadas de OpenStreetMap (`tools/barrios/control_points.json`) |
| RMSE | 18,99 m (meta del SPEC: ≤ 60 m). Medido sobre los mismos 8 puntos del ajuste; no hay puntos de control independientes |
| Superposición sobre OSM | Aprobada por el responsable el 30/11/2026, primero sobre la versión UTM 20S y luego sobre la versión vigente UTM 19S (centroides desplazados ≤ 0,81 m entre ambas) |
| Metadata | `source`, `derivation`, `tool_version` (0.1.0), `generated_at`, `georef_rmse_m`, `crs`, `notice` |

`review_status`: `ok` indica un rótulo revisado sin dudas. `dudoso` indica una división aproximada
o un fragmento asignado, pendiente de revisión fina.

## 3. Método

Semiautomático. Herramienta y parámetros en [tools/barrios/README.md](../tools/barrios/README.md).

1. **Segmentación por color** (`segment.py`): regiones de color homogéneo sobre el plano, con sus
   recortes para revisión.
2. **Rótulos** (`data/interim/barrios/labels.csv`): los nombres se leyeron visualmente y se
   revisaron. Cada fila asocia un rótulo con un segmento y su `review_status`.
3. **Ensamblado** (`assemble.py`):
   - un segmento con dos o más nombres se divide por Voronoi de sus rótulos; las piezas quedan
     `dudoso` con `split=true`;
   - los segmentos con el mismo nombre se disuelven en un único barrio;
   - limpieza: `make_valid`, resta de superposiciones en orden de área y descarte de islas menores
     a 2000 px².
4. **Georreferenciación** (`georef.py --order 1`): ajuste afín con los puntos de control.
5. **Exportación** (`export.py`): valida la capa y escribe `metadata`. La salida pública se
   escribe sólo tras la aprobación del responsable.
6. **Importación** a la tabla `neighborhoods` (ver §5).

## 4. Límites

- **Aproximados y no oficiales.** La DGEyC no validó los contornos.
- **Segmentación por color:** barrios vecinos de color muy parecido pueden fusionarse, y manzanas
  de un mismo barrio separadas por una avenida ancha pueden quedar partidas.
- **Divisiones Voronoi:** la frontera real no es una mediatriz entre rótulos. Por eso esas piezas
  quedan `dudoso`.
- **Precisión:** el RMSE de 18,99 m se calcula sobre los mismos 8 puntos con los que se ajustó la
  transformación. No hay puntos de control independientes (pendiente), así que no acredita el error
  entre ellos.
- **Islas descartadas:** reducen el área de algunos barrios. El área descartada queda en
  `assemble_report.json`.
- **Microsolapes:** por redondeo quedan superposiciones de unos 0,3 m² por par de barrios. Se
  aceptan.
- **Leyenda:** no se hallaron en el mapa JULIO CESAR CORZO ni LA QUEBRADA. Los 296 polígonos no se
  cotejaron todavía con la leyenda; el SPEC estimaba unos 280 barrios.

## 5. Backend

- **Tabla `neighborhoods`:** migración `20261201_01` (head en la Iteración 0; desde la Iteración A el head es `20261201_02`). Columnas: `code`
  (único, slug), `name`, `source`, `source_version`, `geom`, `area_m2` (sólo informativa) y
  `review_status` (`ok` | `dudoso`). La columna `geom` es `geometry(GEOMETRY,4326)`: la base acepta
  cualquier geometría de ese tipo. El importador la normaliza a MultiPolygon antes de escribir.
- **Importador** (`backend/app/neighborhood_import.py`): valida todo el archivo antes de escribir,
  así que un error no deja filas a medio importar. Rechaza `code` que no sea slug, geometrías con
  área ≤ 0 (anillos degenerados, bowtie simétrico o huecos mayores que el contorno; un bowtie asimétrico no se detecta porque el backend no tiene Shapely, la validez completa la garantiza `export.py`) y anillos con menos de 4
  posiciones o sin cerrar. Es idempotente por `code`. Un error de validación sale con código 1 y
  mensaje propio; los errores de base se informan aparte.
- **Rutas:** `GET /api/v1/public/neighborhoods` (pública; 404 si no hay barrios cargados) y
  `GET /api/v1/admin/situation/neighborhoods` (admin). Ver [backend/README.md](../backend/README.md).
- **Utilidades** (`backend/app/geo_utils.py`): punto-en-polígono. Usa `ST_Contains` en PostgreSQL/PostGIS
  y Python puro en SQLite. En SQLite los polígonos se parsean una vez, con su bbox, y se reutilizan
  hasta que cambia la capa (cantidad de filas o `updated_at`, o al reimportar).
- **Punto sobre un borde:** un punto exactamente sobre el límite entre barrios puede resolverse de forma
  distinta según el motor. En SQLite (ray casting) puede quedar en un barrio vecino o en ninguno; en
  PostGIS, `ST_Contains` da falso sobre el borde y el resultado es `null` («sin barrio»). Las pruebas no
  fijan ese caso.
- **PostGIS:** la migración, el índice GiST y `ST_Contains` no están verificados en PostGIS real.
  Ver el informe de verificación para las pruebas ejecutadas.

## 6. Cómo regenerar

Desde la raíz del repositorio, con el venv de `tools/barrios/` (no versionado):

```powershell
tools/barrios/.venv/Scripts/python.exe -B tools/barrios/segment.py
# Revisar y completar data/interim/barrios/labels.csv a mano
tools/barrios/.venv/Scripts/python.exe -B tools/barrios/assemble.py
tools/barrios/.venv/Scripts/python.exe -B tools/barrios/georef.py --input data/interim/barrios/barrios_px.geojson --order 1 --epsg 32719
tools/barrios/.venv/Scripts/python.exe -B tools/barrios/export.py --out frontend/public/data/barrios_la_rioja_2025.geojson
```

`--epsg` es la proyección UTM intermedia (32719, UTM 19S, por defecto).

Para cargar la capa en la base de `DATABASE_URL` (con la migración aplicada):

```powershell
cd backend
.\.venv\Scripts\python.exe -B -m app.neighborhood_import ..\frontend\public\data\barrios_la_rioja_2025.geojson
```

Regenerar la capa pública requiere una nueva aprobación del responsable, actualizar el hash en
`frontend/security/public-assets.json` y pasar `npm.cmd --prefix frontend run test:security`.

## 7. Pendientes

- Revisión fina de los 49 `dudoso` contra el plano y la cartografía vigente.
- Hallar o justificar JULIO CESAR CORZO y LA QUEBRADA.
- Cotejar los 296 polígonos con la leyenda oficial del plano.
- Confirmar con la DGEyC la licencia y las condiciones de uso.
- Verificar la migración `20261201_01`, el índice y `ST_Contains` en PostGIS real. No iniciar Docker
  sin autorización.
- Sumar puntos de control independientes (hoy 8, usados también para medir el RMSE).
- Validez de geometrías y superposiciones: ver el informe de verificación.
